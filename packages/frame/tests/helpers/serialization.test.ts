import { describe, expect, it, mock } from "bun:test";
import { deserializeValue, isTransferable, serializeValue } from "../../src/helpers/serialization";

describe("serialization", () => {
  describe("serializeValue", () => {
    it("should serialize primitive values", () => {
      const functionRegistry = new Map();
      const trackedFunctions = new Set<string>();
      const { serialized } = serializeValue("hello", functionRegistry, trackedFunctions);
      expect(serialized).toBe("hello");
    });

    it("should serialize numbers", () => {
      const functionRegistry = new Map();
      const trackedFunctions = new Set<string>();
      const { serialized } = serializeValue(42, functionRegistry, trackedFunctions);
      expect(serialized).toBe(42);
    });

    it("should serialize booleans", () => {
      const functionRegistry = new Map();
      const trackedFunctions = new Set<string>();
      const { serialized } = serializeValue(true, functionRegistry, trackedFunctions);
      expect(serialized).toBe(true);
    });

    it("should serialize null and undefined", () => {
      const functionRegistry = new Map();
      const trackedFunctions = new Set<string>();
      expect(serializeValue(null, functionRegistry, trackedFunctions).serialized).toBe(null);
      expect(serializeValue(undefined, functionRegistry, trackedFunctions).serialized).toBe(
        undefined,
      );
    });

    it("should serialize plain objects", () => {
      const functionRegistry = new Map();
      const trackedFunctions = new Set<string>();
      const obj = { name: "test", count: 42 };
      const { serialized } = serializeValue(obj, functionRegistry, trackedFunctions);
      expect(serialized).toEqual(obj);
    });

    it("should serialize arrays", () => {
      const functionRegistry = new Map();
      const trackedFunctions = new Set<string>();
      const arr = [1, 2, "three", { four: 4 }];
      const { serialized } = serializeValue(arr, functionRegistry, trackedFunctions);
      expect(serialized).toEqual(arr);
    });

    it("should serialize functions to SerializedFunction", () => {
      const functionRegistry = new Map();
      const trackedFunctions = new Set<string>();
      const fn = () => "test";
      const { serialized } = serializeValue(fn, functionRegistry, trackedFunctions);

      expect(serialized).toHaveProperty("__fn");
      expect(typeof (serialized as any).__fn).toBe("string");
      expect((serialized as any).__fn).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      );
    });

    it("should store serialized function in registry", () => {
      const functionRegistry = new Map();
      const trackedFunctions = new Set<string>();
      const fn = () => "test";
      const { serialized } = serializeValue(fn, functionRegistry, trackedFunctions);

      const fnId = (serialized as any).__fn;
      expect(functionRegistry.has(fnId)).toBe(true);
      expect(functionRegistry.get(fnId)).toBe(fn);
    });

    it("should track serialized functions", () => {
      const functionRegistry = new Map();
      const trackedFunctions = new Set<string>();
      const fn = () => "test";
      const { serialized } = serializeValue(fn, functionRegistry, trackedFunctions);

      const fnId = (serialized as any).__fn;
      expect(trackedFunctions.has(fnId)).toBe(true);
    });

    it("should serialize nested functions", () => {
      const functionRegistry = new Map();
      const trackedFunctions = new Set<string>();
      const obj = {
        name: "test",
        callback: () => "inner",
      };
      const { serialized } = serializeValue(obj, functionRegistry, trackedFunctions);

      expect((serialized as any).name).toBe("test");
      expect((serialized as any).callback).toHaveProperty("__fn");
      expect(functionRegistry.size).toBe(1);
    });

    it("should detect and collect transferable objects", () => {
      const functionRegistry = new Map();
      const trackedFunctions = new Set<string>();
      const buffer = new ArrayBuffer(8);
      const { serialized, transferables } = serializeValue(
        buffer,
        functionRegistry,
        trackedFunctions,
      );

      expect(transferables.length).toBe(1);
      expect(transferables[0]).toBe(buffer);
      expect(serialized).toBe(buffer);
    });

    it("should handle circular references", () => {
      const functionRegistry = new Map();
      const trackedFunctions = new Set<string>();
      const obj: any = { name: "test" };
      obj.self = obj;

      const { serialized } = serializeValue(obj, functionRegistry, trackedFunctions);

      expect(serialized).toBeDefined();
      expect((serialized as any).name).toBe("test");
      expect((serialized as any).self).toBe(serialized);
    });

    it("should handle deeply nested circular references", () => {
      const functionRegistry = new Map();
      const trackedFunctions = new Set<string>();
      const parent: any = { name: "parent" };
      const child: any = { name: "child", parent: parent };
      parent.child = child;

      const { serialized } = serializeValue(parent, functionRegistry, trackedFunctions);

      expect(serialized).toBeDefined();
      expect((serialized as any).name).toBe("parent");
      expect((serialized as any).child.name).toBe("child");
      expect((serialized as any).child.parent).toBe(serialized);
    });

    it("should handle deeply nested objects", () => {
      const functionRegistry = new Map();
      const trackedFunctions = new Set<string>();

      // Create deeply nested object (non-circular)
      const obj: any = { value: "deep" };
      let current = obj;
      for (let i = 0; i < 50; i++) {
        current.nested = { value: i };
        current = current.nested;
      }

      const { serialized } = serializeValue(obj, functionRegistry, trackedFunctions);

      expect(serialized).toBeDefined();
      expect((serialized as any).value).toBe("deep");
    });

    it("should warn once and keep serializing past the registry limit", () => {
      const functionRegistry = new Map();
      const trackedFunctions = new Set<string>();

      // Fill registry to max size (1000)
      for (let i = 0; i < 1000; i++) {
        const id = `fn-${i}`;
        functionRegistry.set(id, () => i);
      }

      const warn = mock(() => {});
      const originalWarn = console.warn;
      console.warn = warn;
      try {
        const { serialized } = serializeValue(
          { first: () => "a", second: () => "b" },
          functionRegistry,
          trackedFunctions,
        );
        expect((serialized as any).first).toHaveProperty("__fn");
        expect((serialized as any).second).toHaveProperty("__fn");
        expect(functionRegistry.size).toBe(1002);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0]?.[1])).toContain("Function registry limit");
      } finally {
        console.warn = originalWarn;
      }
    });
  });

  describe("deserializeValue", () => {
    it("should deserialize primitive values", () => {
      const createProxy = (fnId: string) => () => `proxy-${fnId}`;
      expect(deserializeValue("hello", createProxy)).toBe("hello");
      expect(deserializeValue(42, createProxy)).toBe(42);
      expect(deserializeValue(true, createProxy)).toBe(true);
      expect(deserializeValue(null, createProxy)).toBe(null);
      expect(deserializeValue(undefined, createProxy)).toBe(undefined);
    });

    it("should deserialize plain objects", () => {
      const createProxy = (fnId: string) => () => `proxy-${fnId}`;
      const obj = { name: "test", count: 42 };
      expect(deserializeValue(obj, createProxy)).toEqual(obj);
    });

    it("should deserialize arrays", () => {
      const createProxy = (fnId: string) => () => `proxy-${fnId}`;
      const arr = [1, 2, "three", { four: 4 }];
      expect(deserializeValue(arr, createProxy)).toEqual(arr);
    });

    it("should deserialize SerializedFunction to proxy function", () => {
      const createProxy = (fnId: string) => () => `proxy-${fnId}`;
      const serialized = {
        __fn: "test-uuid",
        __meta: { name: "testFn" },
      };

      const result = deserializeValue(serialized, createProxy);

      expect(typeof result).toBe("function");
      expect((result as any)()).toBe("proxy-test-uuid");
    });

    it("should deserialize nested functions", () => {
      const createProxy = (fnId: string) => () => `proxy-${fnId}`;
      const obj = {
        name: "test",
        callback: {
          __fn: "callback-uuid",
          __meta: { name: "callback" },
        },
      };

      const result = deserializeValue(obj, createProxy) as any;

      expect(result.name).toBe("test");
      expect(typeof result.callback).toBe("function");
      expect(result.callback()).toBe("proxy-callback-uuid");
    });
  });

  describe("round trip (serializeValue then deserializeValue)", () => {
    const roundTrip = (
      value: unknown,
      options?: { transferBuffers?: boolean },
    ): {
      back: unknown;
      transferables: Transferable[];
      registry: Map<string, CallableFunction>;
    } => {
      const registry = new Map<string, CallableFunction>();
      const tracked = new Set<string>();
      const { serialized, transferables } = serializeValue(value, registry, tracked, [], options);
      const back = deserializeValue(serialized, (fnId) => {
        const fn = registry.get(fnId);
        if (!fn) throw new Error(`unknown fnId ${fnId}`);
        return (...args: unknown[]) => fn(...args);
      });
      return { back, transferables, registry };
    };

    it("keeps Date, Map, Set, RegExp, Error, Blob and typed arrays at any depth", () => {
      const error = new Error("boom") as Error & { detail?: string };
      error.detail = "deep";
      const value = {
        when: new Date("2027-01-02T03:04:05.000Z"),
        lookup: new Map([
          ["k", 1],
          ["nested", { when: new Date("2027-01-03T00:00:00.000Z") }],
        ]),
        tags: new Set(["a", "b"]),
        pattern: /ab+c/gi,
        failure: error,
        blob: new Blob(["hi"], { type: "text/plain" }),
        bytes: new Uint8Array([1, 2, 3]),
        signed: new Int16Array([-1, 2]),
        view: new DataView(new Uint8Array([9, 8]).buffer),
      };
      const { back } = roundTrip(value) as { back: any };
      expect(back.when).toBeInstanceOf(Date);
      expect(back.when.toISOString()).toBe("2027-01-02T03:04:05.000Z");
      expect(back.lookup).toBeInstanceOf(Map);
      expect(back.lookup.get("nested").when).toBeInstanceOf(Date);
      expect(back.tags).toBeInstanceOf(Set);
      expect([...back.tags]).toEqual(["a", "b"]);
      expect(back.pattern).toBeInstanceOf(RegExp);
      expect(back.pattern.source).toBe("ab+c");
      expect(back.pattern.flags).toBe("gi");
      expect(back.failure).toBeInstanceOf(Error);
      expect(back.failure.message).toBe("boom");
      expect(back.failure.detail).toBe("deep");
      expect(back.blob).toBeInstanceOf(Blob);
      expect(back.blob.size).toBe(2);
      expect([...back.bytes]).toEqual([1, 2, 3]);
      expect(back.signed).toBeInstanceOf(Int16Array);
      expect([...back.signed]).toEqual([-1, 2]);
      expect(back.view).toBeInstanceOf(DataView);
      expect(new Uint8Array(back.view.buffer)).toEqual(new Uint8Array([9, 8]));
    });

    it("keeps undefined in objects and arrays, and identity of repeated objects", () => {
      const shared = { text: "shared" };
      const { back } = roundTrip({
        first: shared,
        second: shared,
        dropped: undefined,
        list: [1, undefined, 3],
      }) as { back: any };
      expect(back.first).toBe(back.second);
      expect(Object.hasOwn(back, "dropped")).toBe(true);
      expect(back.dropped).toBe(undefined);
      expect(back.list).toEqual([1, undefined, 3]);
      expect(back.list.length).toBe(3);
    });

    it("keeps a cycle a cycle", () => {
      const obj: Record<string, unknown> = { name: "cycle" };
      obj.self = obj;
      const { back } = roundTrip(obj) as { back: any };
      expect(back.name).toBe("cycle");
      expect(back.self).toBe(back);
    });

    it("carries functions in Map values, Set elements and cycles", () => {
      const fn = () => "called";
      const holder: Record<string, unknown> = { cb: fn };
      holder.self = holder;
      const { back } = roundTrip({
        inMap: new Map([["cb", fn]]),
        inSet: new Set([fn]),
        cyclic: holder,
      }) as { back: any };
      expect(typeof back.inMap.get("cb")).toBe("function");
      expect((back.inMap.get("cb") as () => unknown)()).toBe("called");
      const only = [...back.inSet][0];
      expect(typeof only).toBe("function");
      expect((only as () => unknown)()).toBe("called");
      expect(typeof back.cyclic.cb).toBe("function");
      expect(back.cyclic.self).toBe(back.cyclic);
    });

    it("gives each send of the same function its own id", () => {
      const fn = () => "x";
      const registry = new Map<string, CallableFunction>();
      const { serialized } = serializeValue({ a: fn, b: fn }, registry, new Set<string>());
      expect((serialized as any).a.__fn).not.toBe((serialized as any).b.__fn);
      expect(registry.size).toBe(2);
    });

    it("copies what a proxy shows, class fields, toJSON results and frozen objects", () => {
      const target = { hidden: 1 };
      const shown = new Proxy(target, {
        ownKeys: () => ["shown"],
        get: (_t, key) => (key === "shown" ? 42 : Reflect.get(target, key)),
        getOwnPropertyDescriptor: (_t, key) =>
          key === "shown"
            ? { configurable: true, enumerable: true, value: 42, writable: true }
            : Reflect.getOwnPropertyDescriptor(target, key),
      });
      class Point {
        x = 3;
        y = 4;
        toJSON() {
          return { point: `${this.x},${this.y}` };
        }
      }
      class Plain {
        label = "plain";
        n = 7;
      }
      const { back } = roundTrip({
        proxied: shown,
        withToJSON: new Point(),
        plain: new Plain(),
        frozen: Object.freeze({ locked: true }),
      }) as { back: any };
      expect(back.proxied).toEqual({ shown: 42 });
      expect(back.withToJSON).toEqual({ point: "3,4" });
      expect(back.plain).toEqual({ label: "plain", n: 7 });
      expect(back.frozen).toEqual({ locked: true });
      expect(Object.isFrozen(back.frozen)).toBe(false);
    });

    it("drops unclonable values without losing the rest", () => {
      const { back } = roundTrip({
        kept: 1,
        weak: new WeakMap(),
        promised: Promise.resolve(1),
        symbol: Symbol("s"),
        list: [1, Symbol("x"), 3],
        mapWithSymbolKey: new Map([
          [Symbol("k"), "dropped"],
          ["kept", "yes"],
        ]),
      }) as { back: any };
      expect(back.kept).toBe(1);
      expect(Object.hasOwn(back, "weak")).toBe(false);
      expect(Object.hasOwn(back, "promised")).toBe(false);
      expect(Object.hasOwn(back, "symbol")).toBe(false);
      expect(back.list).toEqual([1, undefined, 3]);
      expect([...back.mapWithSymbolKey.keys()]).toEqual(["kept"]);
    });

    it("keeps user __fn, __proto__, constructor and prototype keys as data", () => {
      const data = JSON.parse(
        '{"__proto__": {"polluted": true}, "constructor": 1, "prototype": 2}',
      );
      const { back } = roundTrip({ ...data, __fn: "not-a-function" }) as { back: any };
      expect(back.__fn).toBe("not-a-function");
      expect(typeof back.__fn).not.toBe("function");
      expect(Object.hasOwn(back, "__proto__")).toBe(true);
      expect(back["__proto__"]).toEqual({ polluted: true });
      expect(({} as Record<string, unknown>).polluted).toBe(undefined);
      expect(back.constructor).toBe(1);
      expect(back.prototype).toBe(2);
    });

    it("deserializes only exactly { __fn, __meta } as a function", () => {
      const proxy = (fnId: string) => () => `proxy-${fnId}`;
      expect(deserializeValue({ __fn: "x" }, proxy)).toEqual({ __fn: "x" });
      expect(deserializeValue({ __fn: "x", __meta: {}, extra: 1 }, proxy)).toEqual({
        __fn: "x",
        __meta: {},
        extra: 1,
      });
      expect(typeof deserializeValue({ __fn: "x", __meta: {} }, proxy)).toBe("function");
    });

    it("clones buffers in copy mode and transfers them in transfer mode", async () => {
      // Copy mode: no transfer list, so the structured clone copies and
      // the sender keeps its buffer.
      const buffer = new Uint8Array([8, 9]).buffer;
      const { serialized, transferables } = serializeValue(
        { blob: buffer },
        new Map(),
        new Set<string>(),
        [],
        { transferBuffers: false },
      );
      expect(transferables).toEqual([]);
      const channel = new MessageChannel();
      const received = new Promise<unknown>((resolve) => {
        channel.port2.onmessage = (event) => resolve(event.data);
      });
      channel.port1.postMessage(serialized);
      const back = (await received) as { blob: ArrayBuffer };
      expect(back.blob).not.toBe(buffer);
      expect([...new Uint8Array(back.blob)]).toEqual([8, 9]);
      expect(buffer.byteLength).toBe(2);

      // Transfer mode: the buffer is in the list, so the sender loses it.
      const sentBuffer = new Uint8Array([8, 9]).buffer;
      const sent = serializeValue({ blob: sentBuffer }, new Map(), new Set<string>());
      expect(sent.transferables).toContain(sentBuffer);
      const secondChannel = new MessageChannel();
      const receivedSent = new Promise<unknown>((resolve) => {
        secondChannel.port2.onmessage = (event) => resolve(event.data);
      });
      secondChannel.port1.postMessage(sent.serialized, sent.transferables);
      const backSent = (await receivedSent) as { blob: ArrayBuffer };
      expect([...new Uint8Array(backSent.blob)]).toEqual([8, 9]);
      expect(sentBuffer.byteLength).toBe(0);
    });

    it("still transfers a port in copy mode", () => {
      const channel = new MessageChannel();
      const { transferables } = roundTrip({ port: channel.port1 }, { transferBuffers: false });
      expect(transferables).toContain(channel.port1);
    });

    it("survives a value 50,000 levels deep", () => {
      const obj: Record<string, unknown> = { value: "leaf" };
      let current = obj;
      for (let i = 0; i < 50_000; i++) {
        current.next = { value: i };
        current = current.next;
      }
      const { back } = roundTrip(obj) as { back: any };
      let depth = 0;
      let node = back;
      while (node.next) {
        depth++;
        node = node.next;
      }
      expect(depth).toBe(50_000);
      expect(back.value).toBe("leaf");
      expect(node.value).toBe(49_999);
    });

    it("round-trips through a real MessagePort structured clone", async () => {
      const channel = new MessageChannel();
      const registry = new Map<string, CallableFunction>();
      const fn = () => "via-port";
      const value = {
        when: new Date("2027-01-02T00:00:00.000Z"),
        nested: { buffer: new Uint8Array([1, 2]).buffer, cb: fn },
      };
      const { serialized, transferables } = serializeValue(value, registry, new Set<string>());
      const received = new Promise<unknown>((resolve) => {
        channel.port2.onmessage = (event) => resolve(event.data);
      });
      channel.port1.postMessage(serialized, transferables);
      const wire = await received;
      const back = deserializeValue(wire, (fnId) => {
        const remote = registry.get(fnId);
        if (!remote) throw new Error(`unknown fnId ${fnId}`);
        return (...args: unknown[]) => remote(...args);
      }) as any;
      expect(back.when).toBeInstanceOf(Date);
      expect([...new Uint8Array(back.nested.buffer)]).toEqual([1, 2]);
      expect(back.nested.cb()).toBe("via-port");
    });
  });

  describe("isTransferable", () => {
    it("should detect ArrayBuffer", () => {
      const buffer = new ArrayBuffer(8);
      expect(isTransferable(buffer)).toBe(true);
    });

    it("should detect MessagePort", () => {
      const channel = new MessageChannel();
      expect(isTransferable(channel.port1)).toBe(true);
      expect(isTransferable(channel.port2)).toBe(true);
    });

    it("should not detect plain objects", () => {
      expect(isTransferable({})).toBe(false);
      expect(isTransferable({ data: "test" })).toBe(false);
    });

    it("should not detect arrays", () => {
      expect(isTransferable([])).toBe(false);
      expect(isTransferable([1, 2, 3])).toBe(false);
    });

    it("should not detect primitives", () => {
      expect(isTransferable("string")).toBe(false);
      expect(isTransferable(42)).toBe(false);
      expect(isTransferable(true)).toBe(false);
      expect(isTransferable(null)).toBe(false);
      expect(isTransferable(undefined)).toBe(false);
    });
  });
});
