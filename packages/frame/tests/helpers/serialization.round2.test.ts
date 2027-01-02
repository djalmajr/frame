import { describe, expect, it, mock } from "bun:test";
import { deserializeValue, serializeValue } from "../../src/helpers/serialization";

const roundTrip = (value: unknown, options?: { transferBuffers?: boolean }): unknown => {
  const { serialized } = serializeValue(value, new Map(), new Set<string>(), [], options);
  return deserializeValue(serialized, () => () => undefined);
};

describe("views are never transferred (R2)", () => {
  it("keeps a typed array's bytes and leaves the sender's array alone", async () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const { serialized, transferables } = serializeValue({ bytes }, new Map(), new Set<string>());
    expect(transferables).toEqual([]);
    const channel = new MessageChannel();
    const received = new Promise<unknown>((resolve) => {
      channel.port2.onmessage = (event) => resolve(event.data);
    });
    channel.port1.postMessage(serialized, transferables);
    const back = (await received) as { bytes: Uint8Array };
    expect([...back.bytes]).toEqual([1, 2, 3, 4]);
    expect([...bytes]).toEqual([1, 2, 3, 4]);
    expect(bytes.byteLength).toBe(4);
  });

  it("keeps a DataView's bytes without transferring its buffer", async () => {
    const buffer = new Uint8Array([9, 8, 7]).buffer;
    const view = new DataView(buffer, 1, 2);
    const { serialized, transferables } = serializeValue({ view }, new Map(), new Set<string>());
    expect(transferables).toEqual([]);
    const channel = new MessageChannel();
    const received = new Promise<unknown>((resolve) => {
      channel.port2.onmessage = (event) => resolve(event.data);
    });
    channel.port1.postMessage(serialized, transferables);
    const back = (await received) as { view: DataView };
    expect(new Uint8Array(back.view.buffer).length).toBeGreaterThanOrEqual(2);
    expect(back.view.getUint8(0)).toBe(8);
    expect(buffer.byteLength).toBe(3);
  });

  it("arrives a buffer and a view of it over one buffer", async () => {
    const buffer = new Uint8Array([5, 6, 7, 8]).buffer;
    const view = new Uint8Array(buffer, 1, 2);
    const { serialized, transferables } = serializeValue(
      { buffer, view },
      new Map(),
      new Set<string>(),
    );
    expect(transferables).toContain(buffer);
    const channel = new MessageChannel();
    const received = new Promise<unknown>((resolve) => {
      channel.port2.onmessage = (event) => resolve(event.data);
    });
    channel.port1.postMessage(serialized, transferables);
    const back = (await received) as { buffer: ArrayBuffer; view: Uint8Array };
    expect(back.view.buffer).toBe(back.buffer);
    expect([...back.view]).toEqual([6, 7]);
  });
});

describe("ImageBitmap (R4)", () => {
  it("is cloned in copy mode and transferred in transfer mode", () => {
    const FakeImageBitmap = class {};
    const previous = (globalThis as Record<string, unknown>).ImageBitmap;
    (globalThis as Record<string, unknown>).ImageBitmap = FakeImageBitmap;
    try {
      const bitmap = new FakeImageBitmap();
      const copy = serializeValue({ bitmap }, new Map(), new Set<string>(), [], {
        transferBuffers: false,
      });
      expect(copy.transferables).toEqual([]);
      expect((copy.serialized as any).bitmap).toBe(bitmap);

      const sent = serializeValue({ bitmap }, new Map(), new Set<string>());
      expect(sent.transferables).toContain(bitmap);
    } finally {
      if (previous === undefined) delete (globalThis as Record<string, unknown>).ImageBitmap;
      else (globalThis as Record<string, unknown>).ImageBitmap = previous;
    }
  });
});

describe("toJSON and throwing accessors (R5)", () => {
  it("ends a toJSON whose result contains itself", () => {
    class Self {
      label = "self";
      toJSON() {
        return { label: this.label, inner: this };
      }
    }
    const back = roundTrip({ item: new Self(), kept: 1 }) as any;
    expect(back.kept).toBe(1);
    expect(back.item.label).toBe("self");
    expect(back.item.inner).toBe(back.item);
  });

  it("sends the same instance twice as what toJSON gives, both times", () => {
    class Money {
      cents = 1050;
      toJSON() {
        return { text: "10.50" };
      }
    }
    class Code {
      raw = [1, 2];
      toJSON() {
        return "A-12";
      }
    }
    const money = new Money();
    const code = new Code();
    const back = roundTrip({ codes: [code, code], first: money, second: money }) as any;
    expect(back.first).toEqual({ text: "10.50" });
    expect(back.second).toBe(back.first);
    expect(back.codes).toEqual(["A-12", "A-12"]);
  });

  it("survives a throwing getTime on a Proxy over a Date", () => {
    const proxyDate = new Proxy(new Date("2027-01-02T00:00:00.000Z"), {
      get(target, key) {
        if (key === "getTime") throw new Error("no getTime");
        return Reflect.get(target, key);
      },
    });
    const back = roundTrip({ when: proxyDate, kept: 42 }) as any;
    expect(back.kept).toBe(42);
    expect(back.when).toBeTypeOf("object");
  });

  it("survives a throwing getter", () => {
    const obj = Object.defineProperties(
      {},
      {
        bad: {
          enumerable: true,
          get() {
            throw new Error("no");
          },
        },
        kept: { enumerable: true, value: "yes" },
      },
    );
    const back = roundTrip(obj) as any;
    expect(back.kept).toBe("yes");
    expect(Object.hasOwn(back, "bad")).toBe(false);
  });

  it("drops a Window and globalThis, keeping the rest", () => {
    const back = roundTrip({ view: globalThis, kept: 7 }) as any;
    expect(back.kept).toBe(7);
    expect(Object.hasOwn(back, "view")).toBe(false);
  });
});

describe("registry-limit warning once per side (R7)", () => {
  it("warns once across several serializeValue calls when the flag is shared", () => {
    const warn = mock(() => {});
    const originalWarn = console.warn;
    console.warn = warn;
    try {
      const registry = new Map<string, CallableFunction>();
      for (let i = 0; i < 1000; i++) registry.set(`fn-${i}`, () => i);
      let warned = false;
      const options = {
        limitWarn: !warned,
        onRegistryLimit: () => {
          warned = true;
        },
      };
      serializeValue({ a: () => 1 }, registry, new Set<string>(), [], options);
      serializeValue({ b: () => 2 }, registry, new Set<string>(), [], {
        limitWarn: !warned,
        onRegistryLimit: () => {
          warned = true;
        },
      });
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      console.warn = originalWarn;
    }
  });
});
