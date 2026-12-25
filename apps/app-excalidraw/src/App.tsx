import {
  CaptureUpdateAction,
  convertToExcalidrawElements,
  Excalidraw,
  getCommonBounds,
  restoreElements,
} from "@excalidraw/excalidraw";
// Excalidraw 0.18 no longer auto-injects its stylesheet — import it explicitly.
import "@excalidraw/excalidraw/index.css";
import { parseMermaidToExcalidraw } from "@excalidraw/mermaid-to-excalidraw";
import { frameSDK, useFrameSDK } from "@zomme/frame-react";
import { useCallback, useEffect, useRef } from "react";
import {
  type Content,
  contentOfScene,
  type Departure,
  isSameContent,
  mergeScene,
  newDiagram,
  picturesToSave,
  type Shape,
  withUniqueIds,
} from "./scene";

interface Scene {
  appState?: Record<string, unknown>;
  elements?: readonly unknown[];
  /** Binary blobs backing image elements (Excalidraw's top-level `files` map),
   *  keyed by fileId. Must round-trip or images reopen broken. */
  files?: Record<string, unknown>;
}

/**
 * Where a generated diagram lands relative to what's already on the canvas.
 * MIRRORS the host's `ExcalidrawApplyMode` (apps/desktop/.../excalidraw-frame.tsx)
 * — keep the two string unions in sync.
 */
type ApplyMode = "replace-selection" | "append" | "replace-all";

interface ApplyMermaidInput {
  /** Mermaid source (flowchart/sequence/class/ER — the only editable types). */
  mermaid: string;
  mode: ApplyMode;
}

interface ApplyMermaidResult {
  ok: boolean;
  /** The mode actually used (replace-selection silently degrades to append when
   *  there is no selection, so the host/model learns what really happened). */
  mode: ApplyMode;
  added: number;
  removed: number;
  error?: string;
}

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

/** Gap (px) left between existing content and an appended diagram. */
const APPEND_GAP = 80;

type AnyElement = { id: string; x: number; y: number; [k: string]: unknown };

/** Translate a fresh element group by (dx, dy). Arrow `points` are relative to
 *  the element's x/y, so moving x/y moves the whole shape — including bound
 *  text and arrow waypoints — keeping the group's internal layout intact. */
function translate(elements: readonly AnyElement[], dx: number, dy: number): AnyElement[] {
  if (dx === 0 && dy === 0) return elements as AnyElement[];
  return elements.map((el) => ({ ...el, x: el.x + dx, y: el.y + dy }));
}

interface Binding {
  elementId: string;
  focus?: number;
  gap?: number;
}

/** Absolute coordinate of an arrow endpoint (start = first point, end = last).
 *  Arrow `points` are relative to the element's x/y. */
function endpoint(arrow: AnyElement, which: "start" | "end"): { x: number; y: number } {
  const pts = (arrow.points as number[][] | undefined) ?? [[0, 0]];
  const p = which === "start" ? pts[0] : pts[pts.length - 1];
  return { x: arrow.x + (p?.[0] ?? 0), y: arrow.y + (p?.[1] ?? 0) };
}

/** Expand a raw Excalidraw selection into the full set of element ids to remove
 *  on a replace-selection. Excalidraw's `selectedElementIds` usually holds only
 *  the container shapes — NOT their bound text labels (which visually belong to
 *  the shape) nor the connectors that live entirely inside the selection. Pull
 *  those in so replacing a block removes the WHOLE block, never leaving an
 *  orphaned label floating over the new content. */
function expandSelection(
  current: readonly AnyElement[],
  selectedIds: Record<string, true>,
): Set<string> {
  const sel = new Set(current.filter((el) => selectedIds[el.id]).map((el) => el.id));
  // Arrows whose BOTH endpoints are selected are internal to the block.
  for (const el of current) {
    if (el.type !== "arrow" || sel.has(el.id)) continue;
    const s = (el.startBinding as Binding | null | undefined)?.elementId;
    const e = (el.endBinding as Binding | null | undefined)?.elementId;
    if (s && e && sel.has(s) && sel.has(e)) sel.add(el.id);
  }
  // Text bound (containerId) to anything now in the set — i.e. shape AND arrow
  // labels — moves/deletes with its owner.
  for (const el of current) {
    if (el.type !== "text" || sel.has(el.id)) continue;
    const cid = el.containerId as string | null | undefined;
    if (typeof cid === "string" && sel.has(cid)) sel.add(el.id);
  }
  return sel;
}

/** Re-stitch boundary arrows after a replace-selection. Arrows in `base` (the
 *  kept elements) that were bound to a now-deleted element have a dangling
 *  endpoint; re-bind each to the nearest shape of the freshly inserted block
 *  (`placed`), so the new block stays wired into the surrounding diagram instead
 *  of leaving floating arrows. Because `placed` is positioned at the old
 *  selection's top-left, "nearest new shape to the old endpoint" reconnects the
 *  flow sensibly. Returns new `base`/`placed` arrays (inputs are not mutated). */
function restitchBoundary(
  base: readonly AnyElement[],
  placed: readonly AnyElement[],
  deletedIds: Set<string>,
): { base: AnyElement[]; placed: AnyElement[] } {
  // Only shapes are bind targets — not labels (text) or other arrows.
  const targets = placed.filter((el) => el.type !== "arrow" && el.type !== "text");
  if (targets.length === 0) return { base: base as AnyElement[], placed: placed as AnyElement[] };

  // Clone placed so we can append to `boundElements` without mutating inputs.
  const placedClones = placed.map((el) => ({
    ...el,
    boundElements: Array.isArray(el.boundElements) ? [...(el.boundElements as unknown[])] : [],
  }));
  const cloneById = new Map(placedClones.map((el) => [el.id, el]));
  const center = (el: AnyElement) => ({
    x: el.x + ((el.width as number) ?? 0) / 2,
    y: el.y + ((el.height as number) ?? 0) / 2,
  });
  const nearest = (x: number, y: number): AnyElement | null => {
    let best: AnyElement | null = null;
    let bestD = Number.POSITIVE_INFINITY;
    for (const t of targets) {
      const c = center(t);
      const d = (c.x - x) ** 2 + (c.y - y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = cloneById.get(t.id) ?? null;
      }
    }
    return best;
  };

  const newBase = base.map((el) => {
    if (el.type !== "arrow") return el;
    const sb = el.startBinding as Binding | null | undefined;
    const eb = el.endBinding as Binding | null | undefined;
    const reSb = sb && deletedIds.has(sb.elementId);
    const reEb = eb && deletedIds.has(eb.elementId);
    if (!reSb && !reEb) return el;
    const next: AnyElement = { ...el };
    if (reSb) {
      const ep = endpoint(el, "start");
      const tgt = nearest(ep.x, ep.y);
      if (tgt) {
        next.startBinding = { ...sb, elementId: tgt.id, focus: 0 };
        (tgt.boundElements as unknown[]).push({ id: el.id, type: "arrow" });
      }
    }
    if (reEb) {
      const ep = endpoint(el, "end");
      const tgt = nearest(ep.x, ep.y);
      if (tgt) {
        next.endBinding = { ...eb, elementId: tgt.id, focus: 0 };
        (tgt.boundElements as unknown[]).push({ id: el.id, type: "arrow" });
      }
    }
    return next;
  });

  return { base: newBase, placed: placedClones };
}

/** The undo sees that a shape changed only by its `versionNonce`, and a scene from
 *  outside can have another shape with the same one. */
function withNewNonces(next: readonly Shape[], canvas: readonly Shape[]): Shape[] {
  const mine = new Set(canvas);
  return next.map((shape) =>
    mine.has(shape) ? shape : { ...shape, versionNonce: Math.floor(Math.random() * 2 ** 31) },
  );
}

interface ExcalidrawFrameProps {
  /** Initial scene pushed by the host (loaded once on mount, re-applied if it changes). */
  drawingData?: Scene;
  /** Host persistence callback (RPC). Named without `on` so it crosses as a prop, not an event. */
  save?: (scene: Scene) => Promise<unknown>;
}

/**
 * Guest: a full, editable Excalidraw editor (no preview, no edit/preview toggle)
 * wired to the host through the Frame SDK.
 *
 * Load: the host pushes `drawingData`, once each time it read the file. (It also
 * clears it before the read, but the frame does not deliver an `undefined`.) The
 * editor starts empty and takes a scene only once it is ready: a scene that comes
 * before that waits.
 *
 * Save: the guest does NOT own persistence/debounce. It pushes the current scene
 * to the host via `props.save` when its content is not the one the host has: the
 * scene of the last load, as `restoreElements` left it, or the last one sent. So a
 * load is never written back, however late the editor reports it, and a stroke is
 * never taken for a load, however early it is drawn.
 *
 * Undo: a diagram of the assistant is one step. A file that another program changed
 * is no step, and the steps from before it are forgotten: each one could bring
 * shapes of the old file back over the new one.
 */
export function App() {
  const { props, sdkAvailable } = useFrameSDK<ExcalidrawFrameProps>();
  const apiRef = useRef<any>(null);
  /** A scene of the host that is not on the canvas yet. */
  const waiting = useRef<Scene | undefined>(undefined);
  const loads = useRef(0);
  const loadedAt = useRef(0);
  const ready = useRef(false);
  /** The content that the host and the canvas both had last. */
  const told = useRef<Content>(new Map());
  /** What was `told` before each send of the last moments. */
  const toldBefore = useRef<{ at: number; content: Content }[]>([]);
  const departures = useRef<Departure[]>([]);
  const sendTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const repeatTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** The content that waits for `sendTimer`. */
  const queued = useRef<Content | undefined>(undefined);
  const pointerWasDown = useRef(false);
  const propsRef = useRef(props);
  propsRef.current = props;

  const send = useCallback(() => {
    const api = apiRef.current;
    clearTimeout(sendTimer.current);
    queued.current = undefined;
    if (!api || loads.current === 0) return;
    toldBefore.current = toldBefore.current.filter(({ at }) => at > Date.now() - MAYBE_DROPPED_MS);
    toldBefore.current.push({ at: Date.now(), content: told.current });
    told.current = contentOfScene(api.getSceneElements());
    const save = () =>
      void propsRef.current.save?.({
        appState: { viewBackgroundColor: api.getAppState().viewBackgroundColor },
        elements: api.getSceneElements(),
        // Persist image blobs alongside elements so images survive a reopen.
        files: picturesToSave(api.getFiles(), api.getSceneElements(), departures.current),
      });
    save();
    clearTimeout(repeatTimer.current);
    const left = loadedAt.current + REPEAT_AFTER_MS - Date.now();
    if (left > 0) repeatTimer.current = setTimeout(save, left);
  }, []);

  /** The canvas goes to `next`, and the file keeps only `pictures`. */
  const leavePictures = useCallback((next: readonly Shape[], pictures: ReadonlySet<string>) => {
    const api = apiRef.current;
    const left = Object.keys(api.getFiles()).filter((id) => !pictures.has(id));
    if (left.length === 0) return;
    const kept = contentOfScene(next);
    const before: Shape[] = api.getSceneElements();
    departures.current.push({
      pictures: new Set(left),
      shapes: new Set(before.map(({ id }) => id).filter((id) => !kept.has(id))),
    });
  }, []);

  /** Puts `next` on the canvas in place of what it has: as one step of the undo, or
   *  as something the undo knows nothing about. */
  const replaceScene = useCallback((next: readonly Shape[], undo: "step" | "none") => {
    const { IMMEDIATELY, NEVER } = CaptureUpdateAction;
    apiRef.current.updateScene({
      captureUpdate: undo === "step" ? IMMEDIATELY : NEVER,
      elements: next,
    });
  }, []);

  const applyWaiting = useCallback(() => {
    const api = apiRef.current;
    const scene = waiting.current;
    if (!api || !ready.current || !scene) return;
    waiting.current = undefined;
    clearTimeout(repeatTimer.current);
    const first = loads.current === 0;
    loads.current += 1;

    const raw = (scene.elements ?? []) as Shape[];
    // Run external elements through `restore` BEFORE applying. `updateScene`
    // (unlike `initialData`) does NOT restore, so raw arrows carrying the
    // `elbowed` flag without its companion fields (fixedSegments / startIsSpecial
    // / endIsSpecial) make Excalidraw's arrow handling throw → the scene-apply
    // aborts and the canvas renders blank. `restoreElements` reconciles them
    // (and normalizes any other external scene). See djalmajr/asciimark
    // diagnosis (2026-06-17).
    const restored = restoreElements(withUniqueIds(raw) as any, null) as unknown as Shape[];
    const canvas: Shape[] = api.getSceneElements();
    const { editingTextElement, multiElement, newElement } = api.getAppState();
    const inHand = new Set<string>(
      [editingTextElement, multiElement, newElement].filter(Boolean).map(({ id }) => id),
    );
    const certain = toldBefore.current.find(({ at }) => at > Date.now() - MAYBE_DROPPED_MS);
    const merged = mergeScene(restored, canvas, certain?.content ?? told.current, inHand);
    const next = first ? merged : withNewNonces(merged, canvas);

    // What the assistant drew, and the drawing without it.
    const now = contentOfScene(canvas);
    const diagram = newDiagram(raw, restored, now);
    const isStep = !first && (diagram.isWholeFile || diagram.shapes.size > 0);
    const rest = diagram.isWholeFile ? canvas : next.filter(({ id }) => !diagram.shapes.has(id));

    const files = Object.values(scene.files ?? {}) as { id: string }[];
    const pictures = new Set([...Object.keys(scene.files ?? {}), ...files.map(({ id }) => id)]);
    departures.current = departures.current.map((departure) => ({
      ...departure,
      pictures: new Set([...departure.pictures].filter((id) => !pictures.has(id))),
    }));
    // From here on the host has this scene; what the person did besides is news.
    told.current = contentOfScene(restored);
    toldBefore.current = [];
    loadedAt.current = Date.now();

    // Register image blobs before the scene references them, or the image
    // elements render broken (e.g. a pasted image, or a Mermaid image fallback).
    if (files.length > 0) api.addFiles(files);
    leavePictures(next, pictures);
    api.updateScene({ appState: scene.appState ?? {}, captureUpdate: CaptureUpdateAction.NEVER });
    const base = isStep ? rest : next;
    if (first || !isSameContent(contentOfScene(base), now)) {
      replaceScene(base, "none");
      if (!first) api.history.clear();
    }
    if (isStep) replaceScene(next, "step");
  }, [leavePictures, replaceScene]);

  // Host-callable RPC: render a Mermaid diagram into THIS canvas. Conversion has
  // to happen here, in the iframe — `parseMermaidToExcalidraw` drives mermaid's
  // real renderer, which needs a DOM (the host's logic layer / Rust can't).
  //
  // `regenerateIds: true` gives every generated element a fresh random id (and
  // rewrites bindings to match), so appending the SAME diagram twice can't
  // collide with existing ids and silently merge instead of adding.
  const applyMermaid = useCallback(
    async ({ mermaid, mode }: ApplyMermaidInput): Promise<ApplyMermaidResult> => {
      const api = apiRef.current;
      if (!api) return { ok: false, mode, added: 0, removed: 0, error: "Editor not ready" };

      let fresh: AnyElement[];
      // `files` is populated when Mermaid falls back to an image (unsupported
      // types like pie/gantt come in as one image element + its blob); we must
      // register the blob or the image renders broken.
      let files: Record<string, unknown> | undefined;
      try {
        const result = await parseMermaidToExcalidraw(mermaid);
        files = result.files as Record<string, unknown> | undefined;
        fresh = convertToExcalidrawElements(result.elements, {
          regenerateIds: true,
        }) as AnyElement[];
      } catch (err) {
        return {
          ok: false,
          mode,
          added: 0,
          removed: 0,
          error: err instanceof Error ? err.message : String(err),
        };
      }
      if (fresh.length === 0) {
        return { ok: false, mode, added: 0, removed: 0, error: "Mermaid produced no shapes" };
      }

      const current = (api.getSceneElements?.() ?? []) as AnyElement[];
      const selectedIds: Record<string, true> =
        (api.getAppState?.()?.selectedElementIds as Record<string, true>) ?? {};

      let effectiveMode = mode;
      let placed: AnyElement[];
      let base: AnyElement[];
      let removed = 0;

      if (mode === "replace-all") {
        placed = fresh;
        base = [];
        removed = current.length;
      } else if (mode === "replace-selection" && current.some((el) => selectedIds[el.id])) {
        // Remove the WHOLE selected block — shapes + their bound labels + any
        // connectors internal to it — not just the raw selectedElementIds.
        const removeSet = expandSelection(current, selectedIds);
        const selected = current.filter((el) => removeSet.has(el.id));
        const [sMinX, sMinY] = getCommonBounds(selected as never);
        const [nMinX, nMinY] = getCommonBounds(fresh as never);
        placed = translate(fresh, sMinX - nMinX, sMinY - nMinY);
        base = current.filter((el) => !removeSet.has(el.id));
        removed = selected.length;
        // Re-wire arrows that connected the rest of the diagram to the replaced
        // block: rebind their dangling endpoints to the nearest shape of the new
        // block, so the expanded block stays stitched into the surrounding flow
        // instead of leaving floating arrows.
        const stitched = restitchBoundary(base, placed, removeSet);
        base = stitched.base;
        placed = stitched.placed;
      } else {
        // append (and replace-selection with nothing selected → degrade to append).
        effectiveMode = "append";
        if (current.length === 0) {
          placed = fresh;
        } else {
          const [cMinX, , , cMaxY] = getCommonBounds(current as never);
          const [nMinX, nMinY] = getCommonBounds(fresh as never);
          placed = translate(fresh, cMinX - nMinX, cMaxY + APPEND_GAP - nMinY);
        }
        base = current;
      }

      const nextElements = [...base, ...placed];
      const selection: Record<string, true> = {};
      for (const el of placed) selection[el.id] = true;

      // Register image blobs (Mermaid fallback) before the scene references them.
      if (files && Object.keys(files).length > 0) {
        api.addFiles?.(Object.values(files) as never);
      }
      const kept = effectiveMode === "replace-all" ? {} : api.getFiles();
      leavePictures(nextElements, new Set([...Object.keys(kept), ...Object.keys(files ?? {})]));
      replaceScene(withNewNonces(nextElements, current), "step");
      api.updateScene({
        appState: { selectedElementIds: selection } as never,
        captureUpdate: CaptureUpdateAction.NEVER,
      });
      // Bring the new diagram into view without yanking the whole canvas around.
      api.scrollToContent?.(placed as never, { fitToContent: true, animate: true });
      // Persist immediately (don't wait on the coalesced onChange) so a quick
      // tab switch right after generating can't drop it.
      send();

      return { ok: true, mode: effectiveMode, added: placed.length, removed };
    },
    [leavePictures, replaceScene, send],
  );

  // Apply the scene the host pushes. `props` is reactive (useSyncExternalStore),
  // so this fires whenever drawingData arrives — including the initial handshake
  // delivery that `watchProps` (change-only) can miss. Each delivery is another
  // object, and an unrelated prop leaves it as it is: a scene is applied once, and
  // the same text read again counts, as the canvas can have more than the file.
  useEffect(() => {
    if (!props.drawingData) return;
    waiting.current = props.drawingData;
    applyWaiting();
  }, [props.drawingData, applyWaiting]);

  // Expose actions the host can call.
  useEffect(() => {
    if (!sdkAvailable) return;
    return frameSDK.register({
      getScene: () => ({
        appState: apiRef.current?.getAppState?.() ?? {},
        elements: apiRef.current?.getSceneElements?.() ?? [],
      }),
      applyMermaid,
    });
  }, [sdkAvailable, applyMermaid]);

  // Excalidraw calls this for everything, also a pan or a font that loaded late,
  // but not before it is ready.
  const handleChange = useCallback(
    (elements: readonly any[], appState: { cursorButton: "down" | "up" }) => {
      const released = pointerWasDown.current && appState.cursorButton === "up";
      pointerWasDown.current = appState.cursorButton === "down";
      if (!ready.current) {
        ready.current = true;
        // Not here: the editor is still in the middle of its own update.
        queueMicrotask(applyWaiting);
      }
      if (loads.current === 0) return;
      const content = contentOfScene(elements);
      if (isSameContent(content, told.current)) {
        clearTimeout(sendTimer.current);
        queued.current = undefined;
        return;
      }
      // Coalesce rapid changes, then push the current scene to the host. A stroke
      // that ended goes at once: the canvas can be closed right after it. A pan
      // changes nothing, and must not hold back what waits.
      if (released) return send();
      if (queued.current && isSameContent(content, queued.current)) return;
      queued.current = content;
      clearTimeout(sendTimer.current);
      sendTimer.current = setTimeout(send, SEND_DELAY_MS);
    },
    [applyWaiting, send],
  );

  return (
    <div style={{ position: "fixed", inset: 0 }}>
      <Excalidraw
        excalidrawAPI={(api: any) => {
          apiRef.current = api;
        }}
        onChange={handleChange}
      />
    </div>
  );
}
