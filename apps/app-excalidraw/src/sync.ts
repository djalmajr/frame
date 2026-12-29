// What the page tells the host, and when: without Excalidraw, React or the DOM.
// What the host has is one list, of the shapes and the background of the canvas:
// each one that is not the same there is news of the person.

import { type Content, contentOfScene, isSameContent, mergeScene, type Shape } from "./scene";

/** How long a change waits for the next one before it goes to the host. */
const SEND_DELAY_MS = 80;
/** The app answers `ok` to a change that comes while it still writes a diagram of
 *  the assistant, and drops it (`suppressSave`). That can last until shortly after
 *  the new scene is here: what was sent in this time is sent once more after it. */
const REPEAT_AFTER_MS = 1_000;
/** It drops a change also while it reads the file again, just before the new scene
 *  comes: what was sent in this time can be missing there by mistake. Shorter than
 *  the 400 ms the app waits before it writes: a stroke that the person gave up for
 *  the file on the disk is older. */
const MAYBE_DROPPED_MS = 300;

/** The place of the background in the list. No shape has this id. */
const BACKGROUND = "\0background";

export interface Canvas {
  background: string;
  shapes: readonly Shape[];
}

const contentOfCanvas = ({ background, shapes }: Canvas) =>
  new Map<string, string>(contentOfScene(shapes)).set(BACKGROUND, background);

export function createSync(page: {
  /** What is on the canvas now. */
  canvas: () => Canvas;
  /** Gives the canvas to the host. */
  save: () => void;
}) {
  /** What the host and the canvas both had last. */
  let told = new Map<string, string>();
  /** What was `told` before each send of the last moments. */
  let toldBefore: { at: number; content: Content }[] = [];
  /** What waits for `sendTimer`. */
  let queued: Content | undefined;
  let sendTimer: ReturnType<typeof setTimeout> | undefined;
  let repeatTimer: ReturnType<typeof setTimeout> | undefined;
  let hasLoaded = false;
  let loadedAt = 0;

  function send() {
    clearTimeout(sendTimer);
    queued = undefined;
    if (!hasLoaded) return;
    toldBefore = toldBefore.filter(({ at }) => at > Date.now() - MAYBE_DROPPED_MS);
    toldBefore.push({ at: Date.now(), content: told });
    told = contentOfCanvas(page.canvas());
    page.save();
    clearTimeout(repeatTimer);
    const left = loadedAt + REPEAT_AFTER_MS - Date.now();
    if (left > 0) repeatTimer = setTimeout(page.save, left);
  }

  return {
    send,

    /** The editor tells everything, also a pan or a font that loaded late. */
    changed(canvas: Canvas, hasReleased: boolean) {
      if (!hasLoaded) return;
      const content = contentOfCanvas(canvas);
      if (isSameContent(content, told)) {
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
      clearTimeout(sendTimer);
      sendTimer = setTimeout(send, SEND_DELAY_MS);
    },

    /**
     * Takes a scene of the host, and gives what goes on the canvas: the scene, with
     * what the person did that the host does not have yet. A scene with no background
     * says nothing about it: the canvas keeps its own.
     */
    load(shapes: readonly Shape[], background: string | undefined, inHand: ReadonlySet<string>) {
      clearTimeout(repeatTimer);
      const own = page.canvas();
      const recent = toldBefore.filter(({ at }) => at > Date.now() - MAYBE_DROPPED_MS);
      const known = recent[0]?.content ?? told;
      // One that the page told a moment ago, and has no more, is one that the person deleted.
      const [here, there] = [contentOfScene(own.shapes), contentOfScene(shapes)];
      const contents = [told, ...recent.map(({ content }) => content)];
      const isDeleted = ({ id }: Shape) =>
        !here.has(id) &&
        there.has(id) &&
        contents.some((content) => content.get(id) === there.get(id));
      // The person chose a background when it is not each one that the host may have.
      const isChosen =
        hasLoaded && contents.some((content) => content.get(BACKGROUND) !== own.background);
      const next: Canvas & { shapes: Shape[] } = {
        background: isChosen ? own.background : (background ?? own.background),
        shapes: mergeScene(
          shapes.filter((shape) => !isDeleted(shape)),
          own.shapes,
          known,
          inHand,
        ),
      };
      // From here on the host has this scene; what the person did besides is news.
      told = contentOfCanvas({ background: background ?? own.background, shapes });
      // The person chose one, and the scene does not say which one the host has: any is news.
      if (background === undefined && isChosen) told.delete(BACKGROUND);
      toldBefore = [];
      hasLoaded = true;
      loadedAt = Date.now();
      return next;
    },
  };
}
