import { afterEach, beforeEach, describe, expect, it, setSystemTime } from "bun:test";
import { contentOfScene, type Shape } from "../src/scene";
import { type Author, type Canvas, createSync } from "../src/sync";

const shape = (id: string, over: Record<string, unknown> = {}): Shape => ({
  id,
  version: 1,
  x: 0,
  ...over,
});
const nothing = new Set<string>();
/** Lets the promises of now go on: the clock of the test does not move them. */
const answers = async () => {
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
};
const [WHITE, RED, BLUE] = ["#ffffff", "#ffc9c9", "#a5d8ff"];

const GRID = { gridSize: 20, gridStep: 5, gridModeEnabled: false } as const;

/** A page with its canvas in memory. `saves` is what the host received.
 *  By default the host takes each report at once. With `hold`, the answer
 *  waits for `answer` or `reject`, in the order the reports went. */
function page(start: Partial<Canvas> = {}) {
  let canvas: Canvas = { background: WHITE, ...GRID, shapes: [], ...start };
  const saves: Canvas[] = [];
  const bys: Author[] = [];
  let hold = false;
  let isEditorSilent = false;
  const waiting: { take: (answer: unknown) => void; fail: (error: unknown) => void }[] = [];
  const sync = createSync({
    canvas: () => canvas,
    save: async (by) => {
      saves.push(canvas);
      bys.push(by);
      if (!hold) return { ok: true };
      return new Promise((take, fail) => waiting.push({ take, fail }));
    },
  });
  return {
    saves,
    bys,
    setHold(value: boolean) {
      hold = value;
    },
    /** Answers the report at `at` (0 = oldest): taken, or `dropped`. */
    async answer(at = 0, dropped = false) {
      waiting.splice(at, 1)[0]!.take({ ok: true, ...(dropped ? { dropped: true } : {}) });
      await answers();
    },
    async reject(at = 0) {
      waiting.splice(at, 1)[0]!.fail(new Error("host went away"));
      await answers();
    },
    send: sync.send,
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
      if (!isEditorSilent) sync.changed(canvas, false);
    },
    /** The editor says nothing of a scene that changes nothing on the canvas. */
    silenceEditor() {
      isEditorSilent = true;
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
  const pass = async (ms: number) => {
    const end = now + ms;
    await answers();
    for (;;) {
      const next = timers.filter(({ at }) => at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      timers = timers.filter((timer) => timer !== next);
      now = next.at;
      setSystemTime(now);
      next.run();
      await answers();
    }
    now = end;
    setSystemTime(now);
  };

  for (const [what, background] of [
    ["a background", RED],
    ["no background", undefined],
  ] as const) {
    it(`a file with ${what} never comes back as a change`, async () => {
      const it = page();
      it.load([shape("a")], { background });
      await pass(2_000);
      it.load([shape("a"), shape("b")], { background });
      await pass(2_000);
      expect(it.saves).toEqual([]);
      expect(it.canvas().background).toBe(background ?? WHITE);
    });
  }

  it("the background alone goes to the host, once", async () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    await pass(2_000);
    it.change({ background: RED });
    // The editor tells the same canvas again: a pan, a zoom, a selection.
    it.change();
    expect(it.saves).toEqual([]);
    await pass(100);
    it.change();
    await pass(2_000);
    expect(it.saves).toEqual([{ background: RED, ...GRID, shapes: [shape("a")] }]);
  });

  it("a background that the person puts back before it goes is no change", async () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    await pass(2_000);
    it.change({ background: RED });
    await pass(40);
    it.change({ background: WHITE });
    await pass(2_000);
    expect(it.saves).toEqual([]);
  });

  it("a report the app drops goes once more after a short wait, until it takes it", async () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    it.setHold(true);
    it.change({ background: RED }, true);
    expect(it.saves).toHaveLength(1);
    // No answer yet: no retry, and no pile-up.
    await pass(2_000);
    expect(it.saves).toHaveLength(1);
    await it.answer(0, true);
    await pass(399);
    expect(it.saves).toHaveLength(1);
    await pass(1);
    expect(it.saves.map(({ background }) => background)).toEqual([RED, RED]);
    await it.answer(0, true);
    await pass(400);
    expect(it.saves).toHaveLength(3);
    await it.answer(0);
    await pass(2_000);
    expect(it.saves).toHaveLength(3);
    // Taken: once is enough.
    it.change({ background: BLUE }, true);
    await it.answer(0);
    await pass(2_000);
    expect(it.saves).toHaveLength(4);
  });

  it("a report that fails goes once more, as a dropped one", async () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    it.setHold(true);
    it.change({ background: RED }, true);
    expect(it.saves).toHaveLength(1);
    await it.reject(0);
    await pass(400);
    expect(it.saves.map(({ background }) => background)).toEqual([RED, RED]);
    await it.answer(0);
  });

  it("a report that was dropped goes again after the next scene, and an old answer does not bring it back", async () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    it.setHold(true);
    it.change({ background: RED }, true);
    expect(it.saves).toHaveLength(1);
    // The answer comes seconds later, after a scene that does not have it.
    await pass(2_000);
    it.load([shape("a")], { background: WHITE });
    expect(it.canvas().background).toBe(RED);
    await pass(100);
    expect(it.saves).toHaveLength(2);
    // The answer of the first report, now dropped, is for a report the scene superseded.
    await it.answer(0, true);
    await pass(2_000);
    expect(it.saves).toHaveLength(2);
    await it.answer(0);
    await pass(2_000);
    expect(it.saves).toHaveLength(2);
  });

  it("two answers in another order are each of their own report", async () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    it.setHold(true);
    it.change({ background: RED }, true);
    it.change({ background: BLUE }, true);
    expect(it.saves.map(({ background }) => background)).toEqual([RED, BLUE]);
    // The newer one is taken first; the older one, dropped after, does not go again.
    await it.answer(1);
    await it.answer(0, true);
    await pass(2_000);
    expect(it.saves).toHaveLength(2);
  });

  it("the older of two reports says nothing after the newer one was taken", async () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    it.setHold(true);
    it.change({ background: RED }, true);
    it.change({ background: BLUE }, true);
    await it.answer(1);
    await it.answer(0);
    // Another program changes the background that the host had from here.
    it.load([shape("a")], { background: WHITE });
    expect(it.canvas().background).toBe(WHITE);
  });

  it("a stroke that was dropped goes after a scene, also when the editor says nothing of it", async () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    it.silenceEditor();
    it.setHold(true);
    it.change({ shapes: [shape("a"), shape("b")] }, true);
    it.load([shape("a")], { background: WHITE });
    await pass(80);
    expect(it.saves.map(({ shapes }) => shapes.length)).toEqual([2, 2]);
  });

  it("when the newer of two reports is dropped, only it goes again", async () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    it.setHold(true);
    it.change({ background: RED }, true);
    it.change({ background: BLUE }, true);
    await it.answer(0);
    await it.answer(0, true);
    await pass(400);
    expect(it.saves.map(({ background }) => background)).toEqual([RED, BLUE, BLUE]);
    await it.answer(0);
  });

  it("a dropped answer just before a scene still keeps what the host does not have", async () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    it.setHold(true);
    it.change({ shapes: [shape("a"), shape("b")] }, true);
    await it.answer(0, true);
    it.load([shape("a", { version: 4, x: 4 })], { background: WHITE });
    expect(it.canvas().shapes.map(({ id }) => id)).toEqual(["a", "b"]);
    await pass(100);
    expect(it.saves.at(-1)?.shapes.map(({ id }) => id)).toEqual(["a", "b"]);
  });

  // The host takes a report, or drops it while it is busy, the moment that it gets it. Its
  // answer comes later, in any order, also after another scene.
  it("no change is lost and none comes back, in any order of changes, scenes and answers", async () => {
    for (let seed = 1; seed <= 400; seed += 1) {
      let state = seed;
      const pick = (count: number) => {
        state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
        return (state >>> 16) % count;
      };
      let canvas: Canvas = { background: WHITE, ...GRID, shapes: [] };
      let file: Canvas = { ...canvas, shapes: [shape("a"), shape("b")] };
      let [isBusy, version] = [false, 1];
      const owed: (() => void)[] = [];
      const sync = createSync({
        canvas: () => canvas,
        save: () => {
          const dropped = isBusy;
          if (!dropped) file = canvas;
          return new Promise((take) => owed.push(() => take({ ok: true, dropped })));
        },
      });
      const load = () => {
        canvas = sync.load(file.shapes, { background: file.background }, nothing);
        sync.changed(canvas, false);
      };
      const valueIn = ({ shapes }: Canvas, id: string) =>
        shapes.find((one) => one.id === id)?.version ?? null;
      const write = (on: Canvas, id: string, value: number | null): Canvas => {
        const rest = on.shapes.filter((one) => one.id !== id);
        return {
          ...on,
          shapes: value === null ? rest : [...rest, shape(id, { version: value, x: value })],
        };
      };
      load();
      await answers();
      /** What each shape must be at the end. Two values: each of them can stay. */
      const last = new Map<string, (number | null)[]>([
        ["a", [1]],
        ["b", [1]],
        ["c", [null]],
      ]);
      const log: string[] = [];
      for (let step = 0; step < 30; step += 1) {
        const id = ["a", "b", "c"][pick(3)] as string;
        const value = pick(4) === 0 ? null : ++version;
        const act = pick(8);
        log.push(`${act}${id}${value}`);
        if (act < 3) {
          canvas = write(canvas, id, value);
          last.set(id, [value]);
          sync.changed(canvas, act === 0);
        } else if (act === 3) {
          const [onFile, mine] = [valueIn(file, id), valueIn(canvas, id)];
          const isOwed = owed.length > 0;
          file = write(file, id, value);
          // What the person did and the file does not have stays. A deletion does not win
          // over a newer shape. With no answer yet, the page cannot tell.
          const isMine = onFile !== mine;
          if (onFile !== value) {
            const wins = isMine && mine !== null ? [mine] : [value];
            last.set(id, isOwed ? [mine, value] : isMine && value === null ? [mine] : wins);
          }
          load();
        } else if (act === 4) isBusy = !isBusy;
        else if (act === 5 && owed.length > 0) owed.splice(pick(owed.length), 1)[0]?.();
        else await pass([10, 90, 500, 2_000][pick(4)] as number);
        await answers();
      }
      isBusy = false;
      for (let round = 0; round < 8; round += 1) {
        while (owed.length > 0) owed.splice(pick(owed.length), 1)[0]?.();
        await pass(1_000);
      }
      const order = `seed ${seed}: ${log.join(" ")}`;
      expect([order, contentOfScene(file.shapes)]).toEqual([order, contentOfScene(canvas.shapes)]);
      for (const [id, values] of last)
        expect([order, id, values.includes(valueIn(file, id)), valueIn(file, id), values]).toEqual([
          order,
          id,
          true,
          valueIn(file, id),
          values,
        ]);
    }
  });

  it("a dropped report of the assistant goes again as one of the assistant", async () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    it.setHold(true);
    // The person flush goes first, of its own, then the diagram.
    it.change({ background: RED }, true);
    it.change({ shapes: [shape("a"), shape("diagram")] });
    it.send("assistant");
    expect(it.bys).toEqual(["person", "assistant"]);
    await it.answer(0);
    await it.answer(0, true);
    await pass(400);
    expect(it.bys).toEqual(["person", "assistant", "assistant"]);
    await it.answer(0);
  });

  it("a scene with no background keeps the one of the canvas, and what was not told goes", async () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    await pass(2_000);
    it.change({ background: RED });
    it.load([shape("a"), shape("b")]);
    expect(it.canvas().background).toBe(RED);
    await pass(100);
    expect(it.saves.at(-1)?.background).toBe(RED);
  });

  it("a scene with no background, and the person goes back to the one before: it goes to the host", async () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    await pass(2_000);
    it.change({ background: RED });
    it.load([shape("a")]);
    it.change({ background: WHITE });
    await pass(100);
    expect(it.saves.at(-1)?.background).toBe(WHITE);
  });

  it("the background of another program goes on the canvas, unless the person chose one now", async () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    await pass(2_000);
    it.load([shape("a")], { background: BLUE });
    expect(it.canvas().background).toBe(BLUE);
    await pass(2_000);
    expect(it.saves).toEqual([]);
    it.change({ background: RED });
    it.load([shape("a")], { background: WHITE });
    expect(it.canvas().background).toBe(RED);
    await pass(100);
    expect(it.saves).toEqual([{ background: RED, ...GRID, shapes: [shape("a")] }]);
  });

  it("a shape changed right before a scene without it stays, and goes to the host", async () => {
    const it = page();
    it.load([shape("a"), shape("b")], { background: WHITE });
    await pass(2_000);
    const mine = shape("b", { version: 2, x: 9 });
    it.change({ shapes: [shape("a"), mine] });
    it.load([shape("a"), shape("theirs")], { background: WHITE });
    expect(it.canvas().shapes.map(({ id }) => id)).toEqual(["a", "theirs", "b"]);
    await pass(100);
    expect(it.saves.at(-1)?.shapes).toContain(mine);
  });

  it("a shape drawn and deleted in the last moments does not come back with the file that has it", async () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    await pass(2_000);
    it.change({ shapes: [shape("a"), shape("b")] }, true);
    it.change({ shapes: [shape("a")] });
    it.load([shape("a"), shape("b"), shape("theirs")], { background: WHITE });
    expect(it.canvas().shapes.map(({ id }) => id)).toEqual(["a", "theirs"]);
    await pass(100);
    expect(it.saves.at(-1)?.shapes.map(({ id }) => id)).toEqual(["a", "theirs"]);
  });

  it("a background put back after it was sent stays, over the file that has the one before", async () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    await pass(2_000);
    it.change({ background: RED }, true);
    it.change({ background: WHITE });
    it.load([shape("a"), shape("theirs")], { background: RED });
    expect(it.canvas().background).toBe(WHITE);
    await pass(100);
    expect(it.saves.at(-1)?.background).toBe(WHITE);
    // Also when another program chose a third one at that moment.
    await pass(2_000);
    it.change({ background: RED }, true);
    it.change({ background: WHITE });
    it.load([shape("a")], { background: BLUE });
    expect(it.canvas().background).toBe(WHITE);
  });

  it("what was sent just before a scene can be missing there: it stays, and goes again", async () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    await pass(2_000);
    it.setHold(true);
    it.change({ background: RED, shapes: [shape("a", { version: 2, x: 9 })] }, true);
    await pass(200);
    // The answer has not come: the host may not have it, so the scene keeps it.
    it.load([shape("a")], { background: WHITE });
    await pass(100);
    expect(it.saves).toHaveLength(2);
    expect(it.saves[1]).toEqual({
      background: RED,
      ...GRID,
      shapes: [shape("a", { version: 2, x: 9 })],
    });
    // The host took the second one: a later scene is what the person gets.
    await it.answer(1);
    it.setHold(false);
    await it.answer(0);
    await pass(2_000);
    it.load([shape("a")], { background: WHITE });
    expect(it.canvas()).toEqual({ background: WHITE, ...GRID, shapes: [shape("a")] });
  });

  it("a shape drawn and deleted while its report waits does not come back with the scene", async () => {
    const it = page();
    it.load([shape("a")], { background: WHITE });
    await pass(2_000);
    it.setHold(true);
    it.change({ shapes: [shape("a"), shape("b")] }, true);
    it.change({ shapes: [shape("a")] });
    it.load([shape("a"), shape("b"), shape("theirs")], { background: WHITE });
    expect(it.canvas().shapes.map(({ id }) => id)).toEqual(["a", "theirs"]);
    await pass(100);
    expect(it.saves.at(-1)?.shapes.map(({ id }) => id)).toEqual(["a", "theirs"]);
  });

  for (const [what, change] of [
    ["the grid on", { gridModeEnabled: true }],
    ["the grid size", { gridSize: 40 }],
    ["the grid step", { gridStep: 8 }],
  ] as const) {
    it(`${what} alone goes to the host, once`, async () => {
      const it = page();
      it.load([shape("a")], { background: WHITE, ...GRID });
      await pass(2_000);
      it.change(change);
      // The editor tells the same canvas again: a pan, a zoom, a selection.
      it.change();
      expect(it.saves).toEqual([]);
      await pass(100);
      expect(it.saves).toEqual([{ background: WHITE, ...GRID, ...change, shapes: [shape("a")] }]);
    });
  }

  it("a file with only some of the grid never comes back as a change", async () => {
    const it = page();
    it.load([shape("a")], { background: WHITE, gridModeEnabled: true });
    await pass(2_000);
    expect(it.saves).toEqual([]);
    expect(it.canvas()).toEqual({
      background: WHITE,
      gridSize: 20,
      gridStep: 5,
      gridModeEnabled: true,
      shapes: [shape("a")],
    });
  });

  it("a null grid and a grid of another type say nothing, and never come back", async () => {
    for (const grid of [
      { gridSize: null },
      { gridSize: "40" },
      { gridStep: "5" },
      { gridModeEnabled: 1 },
    ] as const) {
      const it = page();
      it.load([shape("a")], { background: WHITE, ...grid });
      await pass(2_000);
      expect(it.saves).toEqual([]);
      expect(it.canvas()).toEqual({ background: WHITE, ...GRID, shapes: [shape("a")] });
    }
  });

  it("the grid of another program goes on the canvas, unless the person chose one now", async () => {
    const it = page();
    it.load([shape("a")], { background: WHITE, ...GRID });
    await pass(2_000);
    it.load([shape("a")], { gridSize: 10, gridStep: 2, gridModeEnabled: true });
    expect(it.canvas()).toEqual({
      background: WHITE,
      gridSize: 10,
      gridStep: 2,
      gridModeEnabled: true,
      shapes: [shape("a")],
    });
    await pass(2_000);
    expect(it.saves).toEqual([]);
    it.change({ gridSize: 40 });
    it.load([shape("a")], { gridSize: 10, gridStep: 2, gridModeEnabled: true });
    expect(it.canvas().gridSize).toBe(40);
    await pass(100);
    expect(it.saves.at(-1)?.gridSize).toBe(40);
  });

  it("a scene with no grid keeps the one of the canvas, and what was not told goes", async () => {
    const it = page();
    it.load([shape("a")], { background: WHITE, ...GRID });
    await pass(2_000);
    it.change({ gridModeEnabled: true });
    it.load([shape("a"), shape("b")], { background: WHITE });
    expect(it.canvas().gridModeEnabled).toBe(true);
    await pass(100);
    expect(it.saves.at(-1)?.gridModeEnabled).toBe(true);
  });
});
