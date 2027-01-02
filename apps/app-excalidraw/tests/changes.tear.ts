// The page of the drawing, the person and another program, in any order: every change of
// the person gets to the file, and nothing else does (MRK-302, MRK-360).
//
// `createSync` is the real one, with its timers on the clock of the test. The canvas is a
// value in memory. The host writes what the page gives it, and reads the file again when
// another program changed it. It can lose what it received in the last moments before that
// (`MAYBE_DROPPED_MS` in sync.ts says when).
//
// Invariants, once all is quiet:
// 1. change-lost: the last thing that the person did with a shape or with the background is
//    in the file, unless another program changed that same one after it had it.
// 2. not-the-file: the canvas shows the file.
// 3. theirs-lost: so is the last thing that another program did, unless the person did
//    something with that same one at that moment or after it.
// And always:
// 4. load-told-back: a scene of the host is not given back when the person did nothing.
import type { VirtualHostClock } from "@anomaly/tear/host";
import { assert, type Choice, choice, host, test } from "@anomaly/tear/mbt";
import type { Shape } from "../src/scene";
import { type Canvas, createSync } from "../src/sync";

const MAX_STEPS = 60;
const IDS = ["a", "b", "c"];
const COLORS = ["#ffffff", "#ffc9c9", "#a5d8ff"];
const BACKGROUND = "background";
/** What was sent in this time does not count as known by the host (`sync.ts`). */
const LAST_MOMENTS_MS = 300;
/** How long after the person did it a change can be sent. */
const SENT_AFTER_MS = 80;

type Change =
  | { kind: "put"; id: string }
  | { kind: "delete"; id: string }
  | { kind: "paint"; color: string };
type Act =
  | { op: "person"; change: Change; hasReleased: boolean }
  /** `isLossy`: the host lost what it received in the last moments. */
  | { op: "other"; change: Change; isLossy: boolean }
  | { op: "wait"; ms: number }
  | { op: "settle" };

/** One thing that somebody did, on a shape or on the background. */
interface Deed {
  at: number;
  /** The version of the shape, the color, or null when it was deleted. */
  value: number | string | null;
  /** The host showed a file that has it: from then on, it is not new. */
  isKnown?: boolean;
}

interface Page {
  clock: VirtualHostClock;
  canvas: Canvas;
  file: Canvas;
  /** The file before each write of the page, and whether the page knew its background. */
  before: { at: number; file: Canvas; isSilent: boolean }[];
  /** The last scene said nothing of the background: the next one is news to the page. */
  isSilent: boolean;
  version: number;
  person: Map<string, Deed>;
  other: Map<string, Deed>;
  /** The person did something that the host may not have. */
  hasNews: boolean;
  /** What the person sent at the limit of the time: it can still go, or not. */
  unsure: Set<string>;
  isSettled: boolean;
  problems: string[];
  sync: ReturnType<typeof createSync>;
}

const valueIn = ({ background, shapes }: Canvas, key: string) =>
  key === BACKGROUND
    ? background
    : ((shapes.find(({ id }) => id === key)?.version ?? null) as number | null);

const keyOf = (change: Change) => (change.kind === "paint" ? BACKGROUND : change.id);

function changed(canvas: Canvas, change: Change, version: number): Canvas {
  if (change.kind === "paint") return { ...canvas, background: change.color };
  const shapes = canvas.shapes.filter(({ id }) => id !== change.id);
  if (change.kind === "delete") return { ...canvas, shapes };
  const shape: Shape = { id: change.id, version, x: version };
  const at = canvas.shapes.findIndex(({ id }) => id === change.id);
  return { ...canvas, shapes: at < 0 ? [...shapes, shape] : canvas.shapes.with(at, shape) };
}

const page = host<Page, Act, void, ReturnType<typeof snapshot>>({
  clock: "virtual",
  open: async (ctx) => {
    const start: Canvas = {
      background: COLORS[0],
      gridSize: 20,
      gridStep: 5,
      gridModeEnabled: false,
      shapes: [{ id: "a", version: 1, x: 1 }],
    };
    const it = {
      clock: ctx.clock,
      canvas: {
        background: COLORS[0],
        gridSize: 20,
        gridStep: 5,
        gridModeEnabled: false,
        shapes: [],
      },
      file: start,
      before: [],
      isSilent: false,
      version: 1,
      person: new Map(),
      other: new Map(),
      hasNews: false,
      unsure: new Set(),
      isSettled: false,
      problems: [],
    } as unknown as Page;
    it.sync = createSync({
      canvas: () => it.canvas,
      save: () => {
        if (!it.hasNews) it.problems.push("load-told-back");
        it.before.push({ at: Date.now(), file: it.file, isSilent: it.isSilent });
        it.isSilent = false;
        it.file = it.canvas;
      },
    });
    show(it);
    return it;
  },
  act: async (it, act) => {
    it.isSettled = false;
    switch (act.op) {
      case "person": {
        const next = changed(it.canvas, act.change, ++it.version);
        const key = keyOf(act.change);
        if (valueIn(next, key) === valueIn(it.canvas, key)) break;
        it.canvas = next;
        const value = valueIn(next, key);
        const recent = it.before.filter(({ at }) => at > Date.now() - LAST_MOMENTS_MS);
        const isBackground = key === BACKGROUND;
        it.other.delete(key);
        it.unsure.delete(key);
        if (valueIn(it.file, key) !== value || (isBackground && it.isSilent))
          it.person.set(key, { at: Date.now(), value });
        // Back to what the host always had: nothing changed.
        else if (
          recent.every(
            ({ file, isSilent }) => valueIn(file, key) === value && !(isBackground && isSilent),
          )
        )
          it.person.delete(key);
        // The host has it already, from the last write.
        else it.person.set(key, { at: recent.at(-1)!.at, value });
        it.hasNews = true;
        it.sync.changed(it.canvas, act.hasReleased);
        break;
      }
      case "other": {
        const lost = act.isLossy
          ? it.before.find(({ at }) => at > Date.now() - LAST_MOMENTS_MS)
          : undefined;
        const file = lost?.file ?? it.file;
        const next = changed(file, act.change, ++it.version);
        const key = keyOf(act.change);
        if (valueIn(next, key) === valueIn(file, key)) break;
        const mine = it.person.get(key);
        const age = mine ? Date.now() - mine.at : 0;
        const isMineNew =
          mine !== undefined &&
          ((!mine.isKnown && age < LAST_MOMENTS_MS) || mine.value !== valueIn(file, key));
        it.file = next;
        const isAtLimit = age <= LAST_MOMENTS_MS + SENT_AFTER_MS;
        if (it.unsure.has(key) || (mine && !isMineNew && !mine.isKnown && isAtLimit)) {
          // It depends on when it was sent: each of the two can stay.
          it.unsure.add(key);
          it.person.delete(key);
          it.other.delete(key);
        } else if (!isMineNew) {
          // It saw the one of the person, and changed it.
          it.person.delete(key);
          it.other.set(key, { at: Date.now(), value: valueIn(next, key) });
        } else {
          // Both at once: the one of the person stays, except that a shape that they
          // deleted comes back with what the other one did to it.
          it.other.delete(key);
          if (mine.value === null) it.person.delete(key);
        }
        const isQuiet = !it.before.some(({ at }) => at >= Date.now() - LAST_MOMENTS_MS);
        const hasAll = [...it.person].every(([id, { value }]) => valueIn(it.file, id) === value);
        it.hasNews = it.unsure.size > 0 || !(isQuiet && hasAll);
        show(it);
        break;
      }
      case "wait":
        await it.clock.advanceMs(act.ms);
        break;
      case "settle":
        await it.clock.advanceMs(3_000);
        it.isSettled = true;
        it.unsure.clear();
        break;
    }
  },
  observe: (it) => snapshot(it),
  close: () => {},
});

/** The host shows the file, and the editor tells the canvas that it has then. It leaves
 *  out the background when it sees that the person chose another one. */
function show(it: Page) {
  const mine = it.person.get(BACKGROUND);
  const isChosen =
    mine !== undefined && mine.value === it.canvas.background && mine.value !== it.file.background;
  it.isSilent = isChosen && it.version % 2 === 1;
  it.canvas = it.sync.load(
    it.file.shapes,
    it.isSilent ? {} : { background: it.file.background },
    new Set(),
  );
  it.before = [];
  for (const [key, deed] of it.person) deed.isKnown ||= deed.value === valueIn(it.file, key);
  it.sync.changed(it.canvas, false);
}

function snapshot(it: Page) {
  const value = (canvas: Canvas) =>
    Object.fromEntries([BACKGROUND, ...IDS].map((key) => [key, valueIn(canvas, key)]));
  return {
    canvas: value(it.canvas),
    file: value(it.file),
    isSettled: it.isSettled,
    other: Object.fromEntries(it.other),
    person: Object.fromEntries(it.person),
    problems: [...it.problems],
  };
}

const changes: Change[] = [
  ...IDS.flatMap((id): Change[] => [
    { kind: "put", id },
    { kind: "delete", id },
  ]),
  ...COLORS.map((color): Change => ({ kind: "paint", color })),
];

export default test<Act, null, { page: typeof page }>({
  id: "the page of the drawing: every change of the person gets to the file, and nothing else does",
  maxSteps: MAX_STEPS,
  hosts: { page },
  state: () => null,
  choices(world): Choice<Act>[] {
    if (world.step >= MAX_STEPS) return [choice<Act>({ op: "settle" })];
    return [
      ...changes.flatMap((change) => [
        choice<Act>({ op: "person", change, hasReleased: false }, 3),
        choice<Act>({ op: "person", change, hasReleased: true }, 2),
        ...[false, true].map((isLossy) => choice<Act>({ op: "other", change, isLossy }, 2)),
      ]),
      ...[20, 60, 90, 250, 400, 1_100].map((ms) => choice<Act>({ op: "wait", ms }, 6)),
      choice<Act>({ op: "settle" }, 8),
    ];
  },
  act(world, act) {
    world.hosts.page.send(act);
  },
  check(world) {
    const it = world.snapshots.page;
    const all = JSON.stringify(it);
    assert(it.problems.length === 0, it.problems[0] ?? "none", all);
    if (!it.isSettled) return;
    assert(JSON.stringify(it.canvas) === JSON.stringify(it.file), "not-the-file", all);
    for (const [key, { value }] of Object.entries(it.person))
      assert(it.file[key] === value, "change-lost", `${key}: ${all}`);
    for (const [key, { at, value }] of Object.entries(it.other)) {
      const mine = it.person[key];
      if (!mine || mine.at < at) assert(it.file[key] === value, "theirs-lost", `${key}: ${all}`);
    }
  },
});
