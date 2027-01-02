import { afterEach, beforeEach, describe, expect, it, setSystemTime } from "bun:test";
import type { Shape } from "../src/scene";
import { type Canvas, createSync } from "../src/sync";

const shape = (id: string, over: Record<string, unknown> = {}): Shape => ({
  id,
  version: 1,
  x: 0,
  ...over,
});
const nothing = new Set<string>();
const [WHITE, RED, BLUE] = ["#ffffff", "#ffc9c9", "#a5d8ff"];

const GRID = { gridSize: 20, gridStep: 5, gridModeEnabled: false } as const;

/** A page with its canvas in memory. `saves` is what the host received. */
function page(start: Partial<Canvas> = {}) {
  let canvas: Canvas = { background: WHITE, ...GRID, shapes: [], ...start };
  const saves: Canvas[] = [];
  const sync = createSync({ canvas: () => canvas, save: () => void saves.push(canvas) });
  return {
    saves,
    canvas: () => canvas,
    /** The person changes the canvas, or the editor tells it again. */
    change(over: Partial<Canvas> = {}, hasReleased = false) {
      canvas = { ...canvas, ...over };
      sync.changed(canvas, hasReleased);
    },
    load(
      shapes: Shape[],
      settings: Partial<
        Record<"background" | "gridSize" | "gridStep" | "gridModeEnabled", unknown>
      > = {},
    ) {
      canvas = sync.load(shapes, settings, nothing);
      sync.changed(canvas, false);
    },
  };
}

describe("what the page tells the host", () => {
  // The timers of the page go with the clock of the test.
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  let now = 0;
  let timers: { at: number; id: number; run: () => void }[] = [];
  beforeEach(() => {
    now = 1_000_000;
    timers = [];
    let last = 0;
    setSystemTime(now);
    globalThis.setTimeout = ((run: () => void, ms = 0) => {
      timers.push({ at: now + ms, id: ++last, run });
      return last;
    }) as unknown as typeof setTimeout;
    globalThis.clearTimeout = ((id: number) => {
      timers = timers.filter((timer) => timer.id !== id);
    }) as unknown as typeof clearTimeout;
  });
  afterEach(() => {
    globalThis.setTimeout = realSet;
    globalThis.clearTimeout = realClear;
    setSystemTime();
  });
  const pass = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const next = timers.filter(({ at }) => at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      timers = timers.filter((timer) => timer !== next);
      now = next.at;
      setSystemTime(now);
      next.run();
    }
    now = end;
    setSystemTime(now);
  };

  for (const [what, background] of [
    ["a background", RED],
    ["no background", undefined],
  ] as const) {
    it(`a file with ${what} never comes back as a change`, () => {
      const it = page();
      it.load([shape("a")], { background });
      pass(2_000);
      it.load([shape("a"), shape("b")], { background });
      pass(2_000);
      expect(it.saves).toEqual([]);
      expect(it.canvas().background).toBe(background ?? WHITE);
    });
  }

  it("the background alone goes to the host, once", () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    pass(2_000);
    it.change({ background: RED });
    // The editor tells the same canvas again: a pan, a zoom, a selection.
    it.change();
    expect(it.saves).toEqual([]);
    pass(100);
    it.change();
    pass(2_000);
    expect(it.saves).toEqual([{ background: RED, ...GRID, shapes: [shape("a")] }]);
  });

  it("a background that the person puts back before it goes is no change", () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    pass(2_000);
    it.change({ background: RED });
    pass(40);
    it.change({ background: WHITE });
    pass(2_000);
    expect(it.saves).toEqual([]);
  });

  it("what goes in the first second after a scene goes once more: the host can drop it", () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    pass(400);
    it.change({ background: RED }, true);
    expect(it.saves).toHaveLength(1);
    pass(500);
    expect(it.saves).toHaveLength(1);
    pass(200);
    expect(it.saves.map(({ background }) => background)).toEqual([RED, RED]);
    // Later than that, once is enough.
    it.change({ background: BLUE }, true);
    pass(2_000);
    expect(it.saves).toHaveLength(3);
  });

  it("a scene with no background keeps the one of the canvas, and what was not told goes", () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    pass(2_000);
    it.change({ background: RED });
    it.load([shape("a"), shape("b")]);
    expect(it.canvas().background).toBe(RED);
    pass(100);
    expect(it.saves.at(-1)?.background).toBe(RED);
  });

  it("a scene with no background, and the person goes back to the one before: it goes to the host", () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    pass(2_000);
    it.change({ background: RED });
    it.load([shape("a")]);
    it.change({ background: WHITE });
    pass(100);
    expect(it.saves.at(-1)?.background).toBe(WHITE);
  });

  it("the background of another program goes on the canvas, unless the person chose one now", () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    pass(2_000);
    it.load([shape("a")], { background: BLUE });
    expect(it.canvas().background).toBe(BLUE);
    pass(2_000);
    expect(it.saves).toEqual([]);
    it.change({ background: RED });
    it.load([shape("a")], { background: WHITE });
    expect(it.canvas().background).toBe(RED);
    pass(100);
    expect(it.saves).toEqual([{ background: RED, ...GRID, shapes: [shape("a")] }]);
  });

  it("a shape changed right before a scene without it stays, and goes to the host", () => {
    const it = page();
    it.load([shape("a"), shape("b")], { background: WHITE });
    pass(2_000);
    const mine = shape("b", { version: 2, x: 9 });
    it.change({ shapes: [shape("a"), mine] });
    it.load([shape("a"), shape("theirs")], { background: WHITE });
    expect(it.canvas().shapes.map(({ id }) => id)).toEqual(["a", "theirs", "b"]);
    pass(100);
    expect(it.saves.at(-1)?.shapes).toContain(mine);
  });

  it("a shape drawn and deleted in the last moments does not come back with the file that has it", () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    pass(2_000);
    it.change({ shapes: [shape("a"), shape("b")] }, true);
    it.change({ shapes: [shape("a")] });
    it.load([shape("a"), shape("b"), shape("theirs")], { background: WHITE });
    expect(it.canvas().shapes.map(({ id }) => id)).toEqual(["a", "theirs"]);
    pass(100);
    expect(it.saves.at(-1)?.shapes.map(({ id }) => id)).toEqual(["a", "theirs"]);
  });

  it("a background put back after it was sent stays, over the file that has the one before", () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    pass(2_000);
    it.change({ background: RED }, true);
    it.change({ background: WHITE });
    it.load([shape("a"), shape("theirs")], { background: RED });
    expect(it.canvas().background).toBe(WHITE);
    pass(100);
    expect(it.saves.at(-1)?.background).toBe(WHITE);
    // Also when another program chose a third one at that moment.
    pass(2_000);
    it.change({ background: RED }, true);
    it.change({ background: WHITE });
    it.load([shape("a")], { background: BLUE });
    expect(it.canvas().background).toBe(WHITE);
  });

  it("what was sent just before a scene can be missing there: it stays, and goes again", () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    pass(2_000);
    it.change({ background: RED, shapes: [shape("a", { version: 2, x: 9 })] }, true);
    pass(200);
    it.load([shape("a")], { background: WHITE });
    pass(100);
    expect(it.saves).toHaveLength(2);
    expect(it.saves[1]).toEqual({
      background: RED,
      ...GRID,
      shapes: [shape("a", { version: 2, x: 9 })],
    });
    // Older than that, the host had it, and the scene is what the person gets.
    pass(2_000);
    it.load([shape("a")], { background: WHITE });
    expect(it.canvas()).toEqual({ background: WHITE, ...GRID, shapes: [shape("a")] });
  });

  for (const [what, change] of [
    ["the grid on", { gridModeEnabled: true }],
    ["the grid size", { gridSize: 40 }],
    ["the grid step", { gridStep: 8 }],
  ] as const) {
    it(`${what} alone goes to the host, once`, () => {
      const it = page();
      it.load([shape("a")], { background: WHITE, ...GRID });
      pass(2_000);
      it.change(change);
      // The editor tells the same canvas again: a pan, a zoom, a selection.
      it.change();
      expect(it.saves).toEqual([]);
      pass(100);
      expect(it.saves).toEqual([{ background: WHITE, ...GRID, ...change, shapes: [shape("a")] }]);
    });
  }

  it("a file with only some of the grid never comes back as a change", () => {
    const it = page();
    it.load([shape("a")], { background: WHITE, gridModeEnabled: true });
    pass(2_000);
    expect(it.saves).toEqual([]);
    expect(it.canvas()).toEqual({
      background: WHITE,
      gridSize: 20,
      gridStep: 5,
      gridModeEnabled: true,
      shapes: [shape("a")],
    });
  });

  it("a null grid and a grid of another type say nothing, and never come back", () => {
    for (const grid of [
      { gridSize: null },
      { gridSize: "40" },
      { gridStep: "5" },
      { gridModeEnabled: 1 },
    ] as const) {
      const it = page();
      it.load([shape("a")], { background: WHITE, ...grid });
      pass(2_000);
      expect(it.saves).toEqual([]);
      expect(it.canvas()).toEqual({ background: WHITE, ...GRID, shapes: [shape("a")] });
    }
  });

  it("the grid of another program goes on the canvas, unless the person chose one now", () => {
    const it = page();
    it.load([shape("a")], { background: WHITE, ...GRID });
    pass(2_000);
    it.load([shape("a")], { gridSize: 10, gridStep: 2, gridModeEnabled: true });
    expect(it.canvas()).toEqual({
      background: WHITE,
      gridSize: 10,
      gridStep: 2,
      gridModeEnabled: true,
      shapes: [shape("a")],
    });
    pass(2_000);
    expect(it.saves).toEqual([]);
    it.change({ gridSize: 40 });
    it.load([shape("a")], { gridSize: 10, gridStep: 2, gridModeEnabled: true });
    expect(it.canvas().gridSize).toBe(40);
    pass(100);
    expect(it.saves.at(-1)?.gridSize).toBe(40);
  });

  it("a scene with no grid keeps the one of the canvas, and what was not told goes", () => {
    const it = page();
    it.load([shape("a")], { background: WHITE, ...GRID });
    pass(2_000);
    it.change({ gridModeEnabled: true });
    it.load([shape("a"), shape("b")], { background: WHITE });
    expect(it.canvas().gridModeEnabled).toBe(true);
    pass(100);
    expect(it.saves.at(-1)?.gridModeEnabled).toBe(true);
  });
});
