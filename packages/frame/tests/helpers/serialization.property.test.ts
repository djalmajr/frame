import { expect } from "bun:test";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { deserializeValue, serializeValue } from "../../src/helpers/serialization";

/**
 * Round-trip of serializeValue/deserializeValue over generated plain data,
 * with functions at any depth. A function leaf in the generated value is a
 * marker `{ $fn: "name" }`; the materialised value carries a real function
 * returning that name, and the deserialized leaf must be a proxy function
 * whose call returns the same name.
 *
 * The main property covers what the protocol promises: plain data,
 * functions, `undefined` and user keys named `__fn`. Special values
 * (cycles, Date, Map, nested ArrayBuffer, user keys named `__proto__`,
 * nested `undefined`) are covered by the properties below.
 */

type Generated =
  | string
  | number
  | boolean
  | null
  | undefined
  | { $fn: string }
  | Generated[]
  | Record<string, Generated>;

const fnLeaf = gen.record({ $fn: gen.string({ minLength: 1, maxLength: 6 }) });

const valueGen: import("@anomaly/tear/pbt").Gen<Generated> = gen.recursive(
  gen.oneOf([
    gen.string({ maxLength: 8 }),
    gen.int({ min: -10, max: 10 }),
    gen.bool(),
    gen.constant<null>(null),
    gen.constant<undefined>(undefined),
    fnLeaf,
  ]),
  (self) =>
    gen.oneOf([
      gen.array(self, { minLength: 0, maxLength: 3 }),
      gen.dictionary(gen.constantFrom("a", "b", "c", "x", "y", "__fn"), self, {
        minLength: 0,
        maxLength: 3,
      }),
    ]),
  { maxDepth: 4 },
);

function materialize(value: Generated): unknown {
  if (Array.isArray(value)) return value.map(materialize);
  if (typeof value === "object" && value !== null && "$fn" in value) {
    const name = (value as { $fn: string }).$fn;
    return () => name;
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value as Record<string, Generated>).map(([k, v]) => [k, materialize(v)]),
    );
  }
  return value;
}

function assertRoundTrip(generated: Generated, deserialized: unknown, path: string): void {
  if (Array.isArray(generated)) {
    expect(Array.isArray(deserialized), `${path} is array`).toBe(true);
    expect((deserialized as unknown[]).length, `${path} length`).toBe(generated.length);
    generated.forEach((item, i) => {
      assertRoundTrip(item, (deserialized as unknown[])[i], `${path}[${i}]`);
    });
    return;
  }
  if (typeof generated === "object" && generated !== null && "$fn" in generated) {
    expect(typeof deserialized, `${path} is function`).toBe("function");
    expect((deserialized as () => unknown)(), `${path} calls back`).toBe(
      (generated as { $fn: string }).$fn,
    );
    return;
  }
  if (typeof generated === "object" && generated !== null) {
    expect(deserialized, `${path} is object`).toBeTypeOf("object");
    expect(Object.keys(deserialized as object).sort(), `${path} keys`).toEqual(
      Object.keys(generated).sort(),
    );
    for (const [key, item] of Object.entries(generated)) {
      assertRoundTrip(item, (deserialized as Record<string, unknown>)[key], `${path}.${key}`);
    }
    return;
  }
  expect(deserialized, path).toEqual(generated);
}

function roundTrip(value: unknown): unknown {
  const registry = new Map<string, CallableFunction>();
  const tracked = new Set<string>();
  const { serialized } = serializeValue(value, registry, tracked);
  return deserializeValue(serialized, (fnId) => {
    const fn = registry.get(fnId);
    if (!fn) throw new Error(`unknown fnId ${fnId}`);
    return (...args: unknown[]) => fn(...args);
  });
}

propTest(
  "plain data with functions at any depth round-trips",
  property(valueGen, (generated) => {
    assertRoundTrip(generated, roundTrip(materialize(generated)), "$");
  }),
);

// The same object twice is one object again: the structured clone keeps
// identity, and so does the round-trip.
propTest(
  "the same object twice round-trips as one object",
  property(gen.record({ shared: gen.string({ maxLength: 6 }) }), (shared) => {
    const sharedObj = { text: shared.shared };
    const value = { first: sharedObj, second: sharedObj };
    const back = roundTrip(value) as { first: unknown; second: unknown };
    expect(back.first).toEqual(sharedObj);
    expect(back.second).toEqual(sharedObj);
    expect(back.first).toBe(back.second);
  }),
);

propTest(
  "undefined and empty arrays at the top level round-trip",
  property(gen.constantFrom<unknown>(undefined, [], [[]], { empty: [] }), (value) => {
    expect(roundTrip(value)).toEqual(value);
  }),
);

// Special values, as the structured clone gives them. Functions inside
// are `() => name`, so the deserialized stand-in is checked by calling
// it, the same way the main property checks them.
function assertSpecial(original: unknown, back: unknown, path: string): void {
  if (typeof original === "function") {
    expect(typeof back, `${path} is function`).toBe("function");
    expect((back as () => unknown)(), `${path} calls back`).toBe((original as () => unknown)());
    return;
  }
  if (original instanceof Date) {
    expect(back, `${path} is Date`).toBeInstanceOf(Date);
    expect((back as Date).getTime(), path).toBe(original.getTime());
    return;
  }
  if (original instanceof RegExp) {
    expect(back, `${path} is RegExp`).toBeInstanceOf(RegExp);
    expect((back as RegExp).source, `${path} source`).toBe(original.source);
    expect((back as RegExp).flags, `${path} flags`).toBe(original.flags);
    return;
  }
  if (original instanceof Error) {
    expect(back, `${path} is Error`).toBeInstanceOf(Error);
    expect((back as Error).message, `${path} message`).toBe(original.message);
    for (const key of Object.keys(original)) {
      assertSpecial(
        (original as Record<string, unknown>)[key],
        (back as Record<string, unknown>)[key],
        `${path}.${key}`,
      );
    }
    return;
  }
  if (original instanceof ArrayBuffer) {
    expect(back, `${path} is ArrayBuffer`).toBeInstanceOf(ArrayBuffer);
    expect(new Uint8Array(back as ArrayBuffer), path).toEqual(new Uint8Array(original));
    return;
  }
  if (ArrayBuffer.isView(original)) {
    expect(back, `${path} is a view`).toBeInstanceOf((original as ArrayBufferView).constructor);
    expect(Array.from(back as ArrayLike<unknown>), path).toEqual(Array.from(original));
    return;
  }
  if (original instanceof Map) {
    expect(back, `${path} is Map`).toBeInstanceOf(Map);
    const entries = Array.from((original as Map<unknown, unknown>).entries());
    const backEntries = Array.from((back as Map<unknown, unknown>).entries());
    expect(backEntries.length, `${path} size`).toBe(entries.length);
    entries.forEach(([key, value], i) => {
      assertSpecial(key, backEntries[i]?.[0], `${path} key ${i}`);
      assertSpecial(value, backEntries[i]?.[1], `${path} value ${i}`);
    });
    return;
  }
  if (original instanceof Set) {
    expect(back, `${path} is Set`).toBeInstanceOf(Set);
    const items = Array.from(original as Set<unknown>);
    const backItems = Array.from(back as Set<unknown>);
    expect(backItems.length, `${path} size`).toBe(items.length);
    items.forEach((item, i) => {
      assertSpecial(item, backItems[i], `${path} item ${i}`);
    });
    return;
  }
  if (Array.isArray(original)) {
    expect(Array.isArray(back), `${path} is array`).toBe(true);
    expect((back as unknown[]).length, `${path} length`).toBe(original.length);
    original.forEach((item, i) => {
      assertSpecial(item, (back as unknown[])[i], `${path}[${i}]`);
    });
    return;
  }
  if (typeof original === "object" && original !== null) {
    expect(back, `${path} is object`).toBeTypeOf("object");
    expect(Object.keys(back as object).sort(), `${path} keys`).toEqual(
      Object.keys(original).sort(),
    );
    for (const key of Object.keys(original)) {
      assertSpecial(
        (original as Record<string, unknown>)[key],
        (back as Record<string, unknown>)[key],
        `${path}.${key}`,
      );
    }
    return;
  }
  expect(back, path).toEqual(original);
}

const fnNamed = (name: string) => () => name;
const withDetail = new Error("boom") as Error & { detail: string };
withDetail.detail = "deep";

propTest(
  "special values round-trip as the structured clone gives them",
  property(
    gen.constantFrom<unknown>(
      new Date("2027-01-02T00:00:00.000Z"),
      new Map<unknown, unknown>([
        ["k", 1],
        ["cb", fnNamed("map-cb")],
      ]),
      new Set<unknown>([fnNamed("set-cb"), "tag"]),
      /ab+c/gi,
      withDetail,
      new Uint8Array([1, 2, 3]),
      { buffer: new Uint8Array([4, 5]).buffer },
      { kept: 1, dropped: undefined },
      [1, undefined, 3],
      { __fn: "not-a-function" },
      JSON.parse('{"__proto__": {"polluted": true}}'),
      { when: new Date("2027-01-02T00:00:00.000Z"), cb: fnNamed("nested") },
    ),
    (value) => {
      assertSpecial(value, roundTrip(value), "$");
    },
  ),
);

propTest(
  "a cycle round-trips as a cycle",
  property(gen.constantFrom({}), () => {
    const obj: Record<string, unknown> = { name: "cycle" };
    obj.self = obj;
    const back = roundTrip(obj) as Record<string, unknown>;
    expect(back.name).toBe("cycle");
    expect(back.self).toBe(back);
  }),
);
