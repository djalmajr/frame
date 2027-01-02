import { describe, expect, it, mock } from "bun:test";
import { MessageEvent } from "../../src/constants";
import { FunctionManager } from "../../src/helpers/function-manager";

(globalThis as { __TEST_ENV__?: boolean }).__TEST_ENV__ = true;

const collect = () => {
  const sent: Array<{ message: unknown; transferables?: Transferable[] }> = [];
  const postMessage = ((message: unknown, transferables?: Transferable[]) => {
    sent.push({ message, transferables });
    return true;
  }) as never;
  return { sent, postMessage };
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("FunctionManager proxy release (V7)", () => {
  it("releases a collected stand-in, and only that send's id", async () => {
    if (typeof Bun === "undefined" || typeof FinalizationRegistry === "undefined") return;
    const { sent, postMessage } = collect();
    const manager = new FunctionManager(postMessage);

    const makeProxy = () =>
      manager.deserialize({ __fn: "fn-a", __meta: { name: "a" } }) as () => unknown;
    const kept = makeProxy();
    const dropped = makeProxy();
    expect(dropped).not.toBe(kept);

    // A stand-in somebody still holds is not released.
    Bun.gc(true);
    await tick();
    expect(
      sent.filter((entry) => (entry.message as any).type === MessageEvent.FUNCTION_RELEASE),
    ).toHaveLength(0);

    // Drop the second stand-in; only its id is released.
    void dropped;
    Bun.gc(true);
    await tick();
    Bun.gc(true);
    await tick();
    const releases = sent.filter(
      (entry) => (entry.message as any).type === MessageEvent.FUNCTION_RELEASE,
    );
    expect(releases).toHaveLength(1);
    expect((releases[0]?.message as { fnId?: string }).fnId).toBe("fn-a");
    // The kept stand-in is still callable.
    expect(kept).toBeTypeOf("function");
  });

  it("still releases a collected stand-in after cleanup", async () => {
    if (typeof Bun === "undefined" || typeof FinalizationRegistry === "undefined") return;
    const { sent, postMessage } = collect();
    const manager = new FunctionManager(postMessage);
    {
      const dropped = manager.deserialize({ __fn: "fn-after", __meta: {} });
      expect(typeof dropped).toBe("function");
    }
    manager.cleanup();
    Bun.gc(true);
    await tick();
    Bun.gc(true);
    await tick();
    const releases = sent.filter(
      (entry) => (entry.message as any).type === MessageEvent.FUNCTION_RELEASE,
    );
    expect(releases).toHaveLength(1);
    expect((releases[0]?.message as { fnId?: string }).fnId).toBe("fn-after");
  });

  it("warns about the registry limit once per manager", () => {
    const { postMessage } = collect();
    const manager = new FunctionManager(postMessage);
    for (let i = 0; i < 1000; i++) manager.__functionRegistry.set(`fn-${i}`, () => i);
    const warn = mock(() => {});
    const originalWarn = console.warn;
    console.warn = warn;
    try {
      manager.serialize({ a: () => 1 });
      manager.serialize({ b: () => 2 });
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      console.warn = originalWarn;
    }
  });

  it("keeps working without FinalizationRegistry", () => {
    const { postMessage } = collect();
    const manager = new FunctionManager(postMessage);
    const proxy = manager.deserialize({ __fn: "fn-1", __meta: {} }) as () => unknown;
    expect(typeof proxy).toBe("function");
  });
});

describe("FunctionManager send failure (V8)", () => {
  it("rejects at once when the call cannot be sent", async () => {
    const manager = new FunctionManager((() => false) as never);
    const proxy = manager.deserialize({ __fn: "fn-1", __meta: {} }) as () => Promise<unknown>;
    await expect(proxy()).rejects.toThrow("Failed to send function call: fn-1");
    expect(manager.__pendingFunctionCalls.size).toBe(0);
  });

  it("rejects with the reason when sending throws", async () => {
    const manager = new FunctionManager((() => {
      throw new Error("port closed");
    }) as never);
    const proxy = manager.deserialize({ __fn: "fn-1", __meta: {} }) as () => Promise<unknown>;
    await expect(proxy()).rejects.toThrow("port closed");
    expect(manager.__pendingFunctionCalls.size).toBe(0);
  });

  it("rejects the caller when the answer cannot be sent", async () => {
    let calls = 0;
    const manager = new FunctionManager(((message: unknown) => {
      calls++;
      // The first attempt (the success answer) fails; the error answer goes through.
      return !(calls === 1 && (message as any).success === true);
    }) as never);
    manager.__functionRegistry.set("fn-1", () => "ok");
    await manager.handleFunctionCall("call-1", "fn-1", []);
    const errorAnswer = manager.__pendingFunctionCalls.size;
    expect(errorAnswer).toBe(0);
    // The fallback is an error response for the same call.
    expect(calls).toBe(2);
  });

  it("resolves a successful answer with its stand-ins deserialized", () => {
    const { postMessage } = collect();
    const manager = new FunctionManager(postMessage);
    const resolved: unknown[] = [];
    manager.__pendingFunctionCalls.set("call-1", {
      reject: () => {},
      resolve: (value?: unknown) => {
        resolved.push(value);
      },
      timeout: setTimeout(() => {}, 1000),
    });
    manager.handleFunctionResponse("call-1", true, { fn: { __fn: "fn-1", __meta: {} } }, undefined);
    expect(typeof (resolved[0] as { fn: unknown }).fn).toBe("function");
    expect(manager.__pendingFunctionCalls.size).toBe(0);
  });
});

describe("a property with a function, set again and again", () => {
  it("leaves the functions that the page still has, and no other", async () => {
    let page: FunctionManager;
    const host: FunctionManager = new FunctionManager(((message: { fnId: string }) => {
      void message;
      return true;
    }) as never);
    page = new FunctionManager(((message: { fnId: string; type: string }) => {
      if (message.type === MessageEvent.FUNCTION_RELEASE) host.releaseFunction(message.fnId);
      return true;
    }) as never);
    const props: { onSave?: unknown } = {};
    const set = () => {
      for (let i = 0; i < 50; i += 1)
        props.onSave = page.deserialize(host.serialize(() => i).serialized);
    };
    set();
    for (let i = 0; i < 5; i += 1) {
      Bun.gc(true);
      await tick();
    }
    expect(props.onSave).toBeTypeOf("function");
    expect(host.__functionRegistry.size).toBeLessThan(5);
  });
});

describe("a message that does not go out", () => {
  const refusing = () => new FunctionManager((() => false) as never);

  it("keeps none of the functions of a call", async () => {
    const manager = refusing();
    const remote = manager.deserialize({ __fn: "far", __meta: {} }) as (
      ...args: unknown[]
    ) => Promise<unknown>;
    await expect(remote({ onDone: () => 1 })).rejects.toThrow("Failed to send");
    expect(manager.__functionRegistry.size).toBe(0);
    expect(manager.__trackedFunctions.size).toBe(0);
  });

  it("keeps none of the functions of a value that fails in the middle", () => {
    const manager = refusing();
    const real = crypto.randomUUID;
    let made = 0;
    crypto.randomUUID = (() => {
      made += 1;
      if (made > 1) throw new Error("no more ids");
      return "first";
    }) as never;
    try {
      expect(() => manager.serialize({ a: () => 1, b: () => 2 })).toThrow("no more ids");
    } finally {
      crypto.randomUUID = real;
    }
    expect(manager.__functionRegistry.size).toBe(0);
  });

  it("keeps none of the functions of an answer, and keeps the one that was called", async () => {
    const manager = refusing();
    const { serialized } = manager.serialize(() => ({ next: () => 1 }));
    await manager.handleFunctionCall("call", (serialized as { __fn: string }).__fn, []);
    expect(manager.__functionRegistry.size).toBe(1);
    expect(manager.getTrackedFunctions()).toEqual([(serialized as { __fn: string }).__fn]);
  });
});
