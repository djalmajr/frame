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
 * The main property covers what the protocol promises: plain data and
 * functions. Special values the protocol does not round-trip today (cycles,
 * Date, Map, nested ArrayBuffer, user keys named `__fn` / `__proto__`,
 * nested `undefined`) are pinned as xfailExamples: they fail until the
 * round-trip is fixed, and an unexpected pass means the fix landed.
 */

type Generated =
  | string
  | number
  | boolean
  | null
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
    fnLeaf,
  ]),
  (self) =>
    gen.oneOf([
      gen.array(self, { minLength: 0, maxLength: 3 }),
      gen.dictionary(gen.constantFrom("a", "b", "c", "x", "y"), self, {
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

// The same object twice: flatted keeps both mentions, deserializeValue
// rebuilds each one separately, so the values come back equal but not
// identical. Equality (not identity) is what the property asserts.
propTest(
  "the same object twice round-trips by value",
  property(gen.record({ shared: gen.string({ maxLength: 6 }) }), (shared) => {
    const sharedObj = { text: shared.shared };
    const value = { first: sharedObj, second: sharedObj };
    const back = roundTrip(value) as { first: unknown; second: unknown };
    expect(back.first).toEqual(sharedObj);
    expect(back.second).toEqual(sharedObj);
    expect(back.first).not.toBe(back.second);
  }),
);

propTest(
  "undefined and empty arrays at the top level round-trip",
  property(gen.constantFrom<unknown>(undefined, [], [[]], { empty: [] }), (value) => {
    expect(roundTrip(value)).toEqual(value);
  }),
);

// --- Special values: pinned as expected failures -------------------------
// Each xfailExample asserts the round-trip the value would need. It fails
// today; fixing the round-trip turns it into an unexpected pass, which the
// runner flags, so the example can move into the main property.

const xfail = (name: string, values: unknown) => {
  // The generator draws only a passing plain value; the special value is a
  // pinned expected-failure example, so the property passes while it fails.
  propTest(
    name,
    property(gen.constantFrom({ plain: 1 }), (value: unknown) => {
      const back = roundTrip(value);
      // Strict on own keys: `toEqual` alone ignores a dropped `undefined`
      // property, which is exactly the loss under test.
      if (typeof value === "object" && value !== null && !Array.isArray(value)) {
        expect(Object.keys(back as object).sort(), "own keys").toEqual(Object.keys(value).sort());
      }
      expect(back).toEqual(value);
    }).xfailExample([values]),
  );
};

xfail(
  "a cycle round-trips",
  (() => {
    const obj: Record<string, unknown> = { name: "cycle" };
    obj.self = obj;
    return obj;
  })(),
);

xfail("a Date round-trips", new Date("2027-01-02T00:00:00.000Z"));

xfail("a Map round-trips", new Map([["k", 1]]));

xfail("a nested ArrayBuffer round-trips", { buffer: new ArrayBuffer(4) });

xfail("a user key __fn round-trips", { __fn: "not-a-function" });

xfail("a user key __proto__ round-trips", JSON.parse('{"__proto__": {"polluted": true}}'));

xfail("undefined inside an array round-trips", [1, undefined, 3]);

xfail("undefined inside an object round-trips", { kept: 1, dropped: undefined });
