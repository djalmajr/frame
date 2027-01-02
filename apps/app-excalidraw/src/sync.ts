// What the page tells the host, and when: without Excalidraw, React or the DOM.
// What the host has is one list, of the shapes and the settings of the canvas:
// each one that is not the same there is news of the person.

import { type Content, contentOfScene, isSameContent, mergeScene, type Shape } from "./scene";

/** How long a change waits for the next one before it goes to the host. */
const SEND_DELAY_MS = 80;
/** How long a report that the app did not take waits before it goes once more. */
const RETRY_AFTER_MS = 400;

/** The settings of the canvas, in the list of what the host has. No shape has these ids. */
const SETTINGS = [
  {
    key: "background",
    id: "\0background",
    valid: (value: unknown): value is string => typeof value === "string",
  },
  {
    key: "gridSize",
    id: "\0gridSize",
    valid: (value: unknown): value is number => typeof value === "number" && Number.isFinite(value),
  },
  {
    key: "gridStep",
    id: "\0gridStep",
    valid: (value: unknown): value is number => typeof value === "number" && Number.isFinite(value),
  },
  {
    key: "gridModeEnabled",
    id: "\0gridModeEnabled",
    valid: (value: unknown): value is boolean => typeof value === "boolean",
  },
] as const;

type SettingKey = (typeof SETTINGS)[number]["key"];

const textOf = (value: unknown): string => JSON.stringify(value) ?? "undefined";

export interface Canvas {
  background: string;
  gridSize: unknown;
  gridStep: unknown;
  gridModeEnabled: unknown;
  shapes: readonly Shape[];
}

const contentOfCanvas = (canvas: Canvas) => {
  const content = new Map<string, string>(contentOfScene(canvas.shapes));
  for (const { key, id } of SETTINGS) content.set(id, textOf(canvas[key]));
  return content;
};

/** Who made the change that a report tells. */
export type Author = "assistant" | "person";

/** What was given to the host: always the whole canvas. */
interface Report {
  content: Content;
  by: Author;
}

export function createSync(page: {
  /** What is on the canvas now. */
  canvas: () => Canvas;
  /** Gives the canvas to the host. It answers `dropped` when it did not take it. */
  save: (by: Author) => unknown;
}) {
  /** What the host has: its last scene, or the last report that it took. */
  let confirmed: Content = new Map<string, string>();
  /** The reports that have no answer yet, the oldest first. */
  let sent: Report[] = [];
  /** The last report that the host did not take, until the next one. */
  let dropped: Report | undefined;
  /** What waits for `sendTimer`. */
  let queued: Content | undefined;
  let sendTimer: ReturnType<typeof setTimeout> | undefined;
  let hasLoaded = false;

  /** What the host has when it takes all that was sent. */
  const told = () => sent.at(-1)?.content ?? confirmed;

  function sendIn(time: number) {
    clearTimeout(sendTimer);
    sendTimer = setTimeout(send, time);
  }

  function answered(report: Report, isTaken: boolean) {
    const at = sent.indexOf(report);
    // The host took a newer one, or gave another scene: this one says nothing more.
    if (at < 0) return;
    if (isTaken) {
      confirmed = report.content;
      sent = sent.slice(at + 1);
      return;
    }
    sent = sent.filter((one) => one !== report);
    dropped = report;
    if (!queued) sendIn(RETRY_AFTER_MS);
  }

  function send(by: Author = "person") {
    clearTimeout(sendTimer);
    queued = undefined;
    if (!hasLoaded) return;
    const content = contentOfCanvas(page.canvas());
    if (isSameContent(content, told())) return;
    const isAgain = dropped !== undefined && isSameContent(content, dropped.content);
    const report: Report = { content, by: isAgain ? (dropped as Report).by : by };
    dropped = undefined;
    sent.push(report);
    (async () => page.save(report.by))().then(
      (answer) => answered(report, !(answer as { dropped?: unknown } | undefined)?.dropped),
      () => answered(report, false),
    );
  }

  return {
    send,

    /** The editor tells everything, also a pan or a font that loaded late. */
    changed(canvas: Canvas, hasReleased: boolean) {
      if (!hasLoaded) return;
      const content = contentOfCanvas(canvas);
      if (isSameContent(content, told())) {
        clearTimeout(sendTimer);
        queued = undefined;
        return;
      }
      // Coalesce rapid changes, then push the current scene to the host. A stroke
      // that ended goes at once: the canvas can be closed right after it. A pan
      // changes nothing, and must not hold back what waits.
      if (hasReleased) return send();
      if (queued && isSameContent(content, queued)) return;
      queued = content;
      sendIn(SEND_DELAY_MS);
    },

    /**
     * Takes a scene of the host, and gives what goes on the canvas: the scene, with
     * what the person did that the host does not have yet. A scene that says nothing
     * about a setting — no value, or one of another type, as a `null` grid of an old
     * file — says nothing about it: the canvas keeps its own.
     */
    load(
      shapes: readonly Shape[],
      incoming: Partial<Record<SettingKey, unknown>>,
      inHand: ReadonlySet<string>,
    ) {
      const own = page.canvas();
      // A report with no answer can be in this scene or not.
      const contents = [confirmed, ...sent.map(({ content }) => content)];
      // One that the page told a moment ago, and has no more, is one that the person deleted.
      const [here, there] = [contentOfScene(own.shapes), contentOfScene(shapes)];
      const isDeleted = ({ id }: Shape) =>
        !here.has(id) &&
        there.has(id) &&
        contents.some((content) => content.get(id) === there.get(id));
      // A setting that the person chose is one that is not each one that the host may have.
      const next: Record<SettingKey, unknown> = {} as Record<SettingKey, unknown>;
      const toldValues = new Map<string, string>();
      for (const { key, id, valid } of SETTINGS) {
        const value = incoming[key];
        const said = value !== undefined && valid(value) ? value : undefined;
        const isChosen =
          hasLoaded && contents.some((content) => content.get(id) !== textOf(own[key]));
        next[key] = isChosen ? own[key] : (said ?? own[key]);
        toldValues.set(id, textOf(said ?? own[key]));
        // The person chose one, and the scene does not say which one the host has: any is news.
        if (said === undefined && isChosen) toldValues.delete(id);
      }
      const nextCanvas: Canvas & { shapes: Shape[] } = {
        background: next.background as string,
        gridSize: next.gridSize,
        gridStep: next.gridStep,
        gridModeEnabled: next.gridModeEnabled,
        shapes: mergeScene(
          shapes.filter((shape) => !isDeleted(shape)),
          own.shapes,
          confirmed,
          inHand,
        ),
      };
      // From here on the host has this scene; what the person did besides is news.
      confirmed = new Map([...contentOfScene(shapes), ...toldValues]);
      // The editor can say nothing when the scene changes nothing on the canvas.
      if (sent.length > 0 || dropped) sendIn(SEND_DELAY_MS);
      sent = [];
      hasLoaded = true;
      return nextCanvas;
    },
  };
}
