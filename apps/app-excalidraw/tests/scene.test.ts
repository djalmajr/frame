import { describe, expect, it } from "bun:test";
import {
  contentOfScene,
  departureFor,
  isSameContent,
  mergeScene,
  newDiagram,
  picturesToSave,
  type Shape,
  withGoneShapes,
  withUniqueIds,
} from "../src/scene";

const shape = (id: string, over: Record<string, unknown> = {}): Shape => ({
  id,
  type: "rectangle",
  x: 10,
  y: 20,
  index: "a0",
  version: 7,
  versionNonce: 70,
  updated: 1,
  isDeleted: false,
  ...over,
});
/** A shape as the generator of the app writes it. */
const generated = (n: number, over: Record<string, unknown> = {}): Shape =>
  shape(`el-${n}`, { index: undefined, version: 1, versionNonce: n, ...over });
const ids = (shapes: readonly Shape[]) => shapes.map(({ id }) => id);
const same = (a: Shape[], b: Shape[]) => isSameContent(contentOfScene(a), contentOfScene(b));

describe("is it another scene", () => {
  it("is the same after what the editor does by itself: counters, places, a picture that loaded", () => {
    const loaded = [shape("a", { status: "pending" }), shape("b")];
    const later = [
      shape("a", { index: "a5", status: "saved", updated: 9, version: 8, versionNonce: 80 }),
      shape("b"),
    ];
    expect(same(loaded, later)).toBe(true);
  });

  it("is the same after a stroke of the pen or a line of many clicks, which only the canvas has the last point of", () => {
    for (const type of ["freedraw", "line", "arrow"]) {
      const points = [
        [0, 0],
        [5, 3],
        [9, 4],
      ];
      expect(
        same(
          [shape("a", { type, points, lastCommittedPoint: [9, 4] })],
          [shape("a", { type, points, lastCommittedPoint: null })],
        ),
      ).toBe(true);
      expect(
        same([shape("a", { type, points })], [shape("a", { type, points: points.slice(0, 2) })]),
      ).toBe(false);
    }
  });

  it("is the same when an undo built the shape again with its fields in another order", () => {
    const { x, ...rest } = shape("a", { roundness: { type: 3, value: 1 } });
    expect(
      same([{ x, ...rest }], [{ ...rest, x, roundness: { value: 1, type: 3 } } as Shape]),
    ).toBe(true);
  });

  it("is the same when the file has an empty list where a new shape has nothing", () => {
    const drawn = shape("a", { boundElements: null, link: null });
    expect(same([drawn], [shape("a", { boundElements: [] })])).toBe(true);
    const bound = shape("a", { boundElements: [{ id: "b", type: "arrow" }] });
    expect(same([drawn], [bound])).toBe(false);
  });

  it("is another one with a shape more, less, moved, or in another place of the pile", () => {
    const loaded = [shape("a"), shape("b")];
    expect(same(loaded, [...loaded, shape("c")])).toBe(false);
    expect(same(loaded, [shape("a")])).toBe(false);
    expect(same(loaded, [shape("a"), shape("b", { isDeleted: true })])).toBe(false);
    expect(same(loaded, [shape("a"), shape("b", { x: 11, versionNonce: 71 })])).toBe(false);
    expect(same(loaded, [shape("b"), shape("a")])).toBe(false);
  });

  it("sees a shape that the editor changed in place", () => {
    const drawn = shape("a");
    const before = contentOfScene([drawn]);
    Object.assign(drawn, { x: 99, version: 8, versionNonce: 71 });
    expect(isSameContent(before, contentOfScene([drawn]))).toBe(false);
  });
});

describe("a scene of the host on a canvas in use", () => {
  const nothing = new Set<string>();

  it("keeps a stroke that the host was not told about, over the new scene", () => {
    const told = contentOfScene([shape("a")]);
    const canvas = [shape("a"), shape("stroke")];
    const pushed = [shape("a", { x: 50, versionNonce: 5 }), shape("new")];
    const next = mergeScene(pushed, canvas, told, nothing);
    expect(ids(next)).toEqual(["a", "new", "stroke"]);
    expect(next[0].x).toBe(50);
  });

  it("takes away what the host took away, and not what the person changed since then", () => {
    const told = contentOfScene([shape("a"), shape("b")]);
    expect(ids(mergeScene([shape("a")], [shape("a"), shape("b")], told, nothing))).toEqual(["a"]);
    const mine = shape("b", { x: 1, versionNonce: 5 });
    expect(mergeScene([shape("a")], [shape("a"), mine], told, nothing)).toContain(mine);
    const gone = shape("b", { isDeleted: true });
    expect(mergeScene([shape("a"), gone], [shape("a"), mine], told, nothing)).toContain(mine);
  });

  it("keeps the shape that the person changed when the host has another one of it", () => {
    const mine = shape("a", { x: 1, versionNonce: 5 });
    const theirs = shape("a", { x: 50, versionNonce: 6 });
    const told = contentOfScene([shape("a")]);
    expect(mergeScene([theirs], [mine], told, nothing)).toEqual([mine]);
    expect(mergeScene([theirs], [shape("a")], told, nothing)).toEqual([theirs]);
  });

  it("a shape that the person deleted stays away, and what was tied to it does not go", () => {
    const [box, arrow] = [shape("box"), shape("arrow", { startBinding: { elementId: "box" } })];
    const told = contentOfScene([box, arrow]);
    expect(mergeScene([box, arrow, shape("new")], [box], told, nothing)).toEqual([
      box,
      shape("new"),
    ]);
  });

  it("keeps a move and a delete that the host was not told about", () => {
    const told = contentOfScene([shape("a"), shape("b")]);
    const moved = shape("a", { x: 1, versionNonce: 5 });
    expect(mergeScene([shape("a"), shape("b")], [moved], told, nothing)).toEqual([moved]);
  });

  it("never takes away the shape in the hand of the person", () => {
    const told = contentOfScene([shape("half")]);
    const canvas = [shape("half", { width: 80, versionNonce: 5 })];
    expect(mergeScene([shape("x")], canvas, told, new Set(["half"]))).toEqual([
      shape("x"),
      canvas[0],
    ]);
  });
});

describe("what the assistant drew", () => {
  const drawn = (file: Shape[], canvas: Shape[] = []) => {
    const { shapes, isWholeFile } = newDiagram(file, withUniqueIds(file), contentOfScene(canvas));
    return { shapes: [...shapes].sort(), isWholeFile };
  };
  const nothing = { shapes: [], isWholeFile: false };

  it("is the diagram at the end, in any order of its numbers", () => {
    const file = [shape("mine"), generated(3), generated(1), generated(2)];
    expect(drawn(file, [shape("mine")])).toEqual({
      shapes: ["el-1", "el-2", "el-3"],
      isWholeFile: false,
    });
  });

  it("is the whole file when the file has nothing else", () => {
    const file = [generated(1), generated(2)];
    expect(drawn(file, [shape("mine")])).toEqual({ shapes: ["el-1", "el-2"], isWholeFile: true });
  });

  it("is only the last diagram when the canvas shows others", () => {
    const before = [generated(1), generated(2), generated(3), generated(4)];
    const file = [...before, generated(1, { y: 500 }), generated(2, { y: 500 })];
    expect(drawn(file, before)).toEqual({ shapes: ["el-1~2", "el-2~2"], isWholeFile: false });
    expect(drawn(file, withUniqueIds(file))).toEqual(nothing);
  });

  it("is nothing when the shapes come from a canvas or from another program", () => {
    expect(drawn([])).toEqual(nothing);
    expect(drawn([shape("mine")])).toEqual(nothing);
    expect(drawn([generated(1), shape("mine")])).toEqual(nothing);
    expect(drawn([generated(1, { index: "a1" })])).toEqual(nothing);
    expect(drawn([generated(1, { version: 2 })])).toEqual(nothing);
    expect(drawn([generated(2), generated(3)])).toEqual(nothing);
  });
});

describe("two diagrams with the same ids", () => {
  it("get their own ids, the same ones each time, with their arrows and texts", () => {
    const diagram = () => [
      generated(1, { boundElements: [{ id: "el-3", type: "arrow" }] }),
      generated(2, { containerId: "el-1", frameId: "el-1" }),
      generated(3, {
        startBinding: { elementId: "el-1", gap: 4 },
        endBinding: { elementId: "mine", gap: 4 },
      }),
    ];
    const file = [shape("mine"), ...diagram(), ...diagram()];
    const result = withUniqueIds(file);
    expect(result.slice(0, 4)).toEqual(file.slice(0, 4));
    expect(ids(result.slice(4))).toEqual(["el-1~2", "el-2~2", "el-3~2"]);
    expect(result[4].boundElements).toEqual([{ id: "el-3~2", type: "arrow" }]);
    expect(result[5]).toMatchObject({ containerId: "el-1~2", frameId: "el-1~2" });
    expect(result[6].startBinding).toEqual({ elementId: "el-1~2", gap: 4 });
    expect(result[6].endBinding).toEqual({ elementId: "mine", gap: 4 });
    expect(withUniqueIds(file)).toEqual(result);
    expect(new Set(ids(withUniqueIds([...result, ...diagram()]))).size).toBe(10);
  });

  it("leaves shapes with no id alone", () => {
    const old = [{ type: "line" }, { type: "line" }] as unknown as Shape[];
    expect(withUniqueIds(old)).toEqual(old);
  });
});

describe("the pictures that go to the file", () => {
  const pictures = { used: 1, unused: 2, left: 3, leftUnused: 4 };
  const departures = [{ pictures: new Set(["left", "leftUnused"]), shapes: new Set(["old"]) }];

  it("are not the ones that left, and are the others with no shape", () => {
    const shapes = [shape("a", { fileId: "used" })];
    expect(picturesToSave(pictures, shapes, departures)).toEqual({ used: 1, unused: 2 });
  });

  it("are all again when the person undoes what took them away", () => {
    expect(picturesToSave(pictures, [shape("old")], departures)).toEqual(pictures);
    const deleted = [shape("old", { isDeleted: true })];
    expect(picturesToSave(pictures, deleted, departures)).toEqual({ used: 1, unused: 2 });
  });

  it("are the ones that a shape uses again", () => {
    const pasted = [shape("b", { fileId: "left" })];
    expect(picturesToSave(pictures, pasted, departures)).toEqual({ used: 1, unused: 2, left: 3 });
  });

  it("a picture gone in the first departure is not counted again in the second", () => {
    const first = departureFor(["unused"], new Set(), [shape("old")], [shape("new")], []);
    expect(first).toEqual({ pictures: new Set(["unused"]), shapes: new Set(["old"]) });
    // The second replacement, with no undo between: the first departure still
    // keeps the picture away, so there is no new departure for it.
    expect(
      departureFor(["unused"], new Set(), [shape("new")], [shape("newer")], [first!]),
    ).toBeUndefined();
    // After an undo, the shapes of the first departure are back: it leaves again.
    expect(departureFor(["unused"], new Set(), [shape("old")], [shape("newer")], [first!])).toEqual(
      {
        pictures: new Set(["unused"]),
        shapes: new Set(["old"]),
      },
    );
  });

  it("a picture whose shapes came back leaves again; one still away does not", () => {
    const first = departureFor(["unused"], new Set(), [shape("old")], [shape("new")], []);
    const second = departureFor(
      ["unused", "other"],
      new Set(),
      [shape("new")],
      [shape("mid")],
      [first!],
    );
    expect(second).toEqual({ pictures: new Set(["other"]), shapes: new Set(["new"]) });
    // The shapes of the first departure are back, and the second one is not:
    // "unused" leaves again, "other" is still away.
    expect(
      departureFor(
        ["unused", "other"],
        new Set(),
        [shape("old")],
        [shape("newer")],
        [first!, second!],
      ),
    ).toEqual({
      pictures: new Set(["unused"]),
      shapes: new Set(["old"]),
    });
  });
});

describe("the shapes that a new scene takes away", () => {
  const names = (shapes: readonly { id: string; isDeleted?: boolean }[]) =>
    shapes.map(({ id, isDeleted }) => (isDeleted ? `(${id})` : id)).join(" ");
  const canvas = [shape("a"), shape("b", { isDeleted: true }), shape("c")];

  it("stay as deleted ones, each in its place, and what is shown is the new scene", () => {
    for (const [next, all] of [
      ["x y", "(a) (b) (c) x y"],
      ["a c x", "a (b) c x"],
      ["c x", "(a) (b) c x"],
      ["a x", "a (b) (c) x"],
      ["c a", "c a (b)"],
      ["", "(a) (b) (c)"],
    ]) {
      const scene = withGoneShapes(
        next
          .split(" ")
          .filter(Boolean)
          .map((id) => shape(id)),
        canvas,
      );
      expect(names(scene)).toBe(all);
      expect(
        scene
          .filter(({ isDeleted }) => !isDeleted)
          .map(({ id }) => id)
          .join(" "),
      ).toBe(next);
      expect(new Set(scene.map(({ id }) => id)).size).toBe(scene.length);
    }
  });

  it("have a new version, and one that was deleted before is the same object", () => {
    const [a, b] = withGoneShapes([], canvas);
    expect(a).toEqual({
      ...canvas[0],
      isDeleted: true,
      version: Number(canvas[0].version) + 1,
      versionNonce: expect.any(Number),
    });
    // The undo sees the change only by it.
    expect(a.versionNonce).not.toBe(canvas[0].versionNonce);
    expect(canvas[0].isDeleted).not.toBe(true);
    expect(b).toBe(canvas[1]);
  });
});
