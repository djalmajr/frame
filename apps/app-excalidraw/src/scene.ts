// What the page knows about a drawing, without Excalidraw or the DOM: whether
// the canvas has another scene than the host, how a scene of the host goes onto
// a canvas the person is using, and which part of it the assistant drew.

export type Shape = { id: string; isDeleted?: boolean; [key: string]: unknown };

/** What Excalidraw counts or fills in by itself, with nobody drawing: it is not
 *  a change of the drawing. `status` is whether a picture could be shown.
 *  `lastCommittedPoint` is only for the gesture: a file never has it. */
const BOOKKEEPING = new Set([
  "index",
  "lastCommittedPoint",
  "status",
  "updated",
  "version",
  "versionNonce",
]);

/** A new shape has no list of arrows, and the same shape from a file has an empty one. */
const isEmpty = (value: unknown) => value == null || (Array.isArray(value) && value.length === 0);

/** Excalidraw changes a shape in place, with a new `version` and `versionNonce`. */
const known = new WeakMap<Shape, { nonce: unknown; text: string; version: unknown }>();

/** The content of a shape, as text. The order of its fields does not matter: an
 *  undo builds the shape again. */
function contentOf(shape: Shape): string {
  const before = known.get(shape);
  if (before && before.version === shape.version && before.nonce === shape.versionNonce) {
    return before.text;
  }
  const text = JSON.stringify(shape, (_key, value) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
    const fields = Object.keys(value).sort();
    const kept =
      value === shape
        ? fields.filter((field) => !BOOKKEEPING.has(field) && !isEmpty(value[field]))
        : fields;
    return Object.fromEntries(kept.map((field) => [field, value[field]]));
  });
  known.set(shape, { nonce: shape.versionNonce, text, version: shape.version });
  return text;
}

/** The content of every shape of a scene by id, in their order. */
export type Content = ReadonlyMap<string, string>;

export function contentOfScene(shapes: readonly Shape[]): Content {
  return new Map(
    shapes.filter((shape) => !shape.isDeleted).map((shape) => [shape.id, contentOf(shape)]),
  );
}

export function isSameContent(a: Content, b: Content): boolean {
  if (a.size !== b.size) return false;
  const others = b.entries();
  for (const [id, text] of a) {
    const [otherId, otherText] = others.next().value as [string, string];
    if (id !== otherId || text !== otherText) return false;
  }
  return true;
}

/**
 * The scene of the host with what the person did that the host does not have yet.
 * `told` is the last content that the host and the page both had. A shape that the
 * person changed since then stays, also when the scene has another one or none: the
 * host is told of it after this. `inHand` are the shapes the person is drawing or
 * writing now: they always stay. A shape that only the person deleted stays away.
 */
export function mergeScene(
  pushed: readonly Shape[],
  canvas: readonly Shape[],
  told: Content,
  inHand: ReadonlySet<string>,
): Shape[] {
  const mine = new Map(
    canvas.filter((shape) => !shape.isDeleted).map((shape) => [shape.id, shape]),
  );
  const isMine = (shape: Shape) => inHand.has(shape.id) || told.get(shape.id) !== contentOf(shape);
  const merged: Shape[] = [];
  for (const shape of pushed) {
    const own = mine.get(shape.id);
    mine.delete(shape.id);
    if (own && isMine(own)) merged.push(own);
    else if (shape.isDeleted || told.get(shape.id) !== contentOf(shape)) merged.push(shape);
    else if (own) merged.push(own);
  }
  for (const shape of mine.values()) if (isMine(shape)) merged.push(shape);
  return merged;
}

/** The ids that the generator of the app gives: `el-1`, `el-2`, … in each diagram. */
const GENERATED_ID = /^el-(\d+)$/;

/** How many shapes at the end of a file can be a generated diagram: their numbers
 *  are all of the ones from 1 on. */
function countGenerated(file: readonly Shape[]): number {
  const numbers = new Set<number>();
  let highest = 0;
  let count = 0;
  for (let at = file.length - 1; at >= 0; at -= 1) {
    const { id, index, version } = file[at];
    const number = Number(GENERATED_ID.exec(id)?.[1]);
    if (!number || numbers.has(number) || index != null || version !== 1) break;
    numbers.add(number);
    highest = Math.max(highest, number);
    if (highest === numbers.size) count = numbers.size;
  }
  return count;
}

/**
 * The diagram that the assistant has just generated, by the ids of its shapes on the
 * canvas, and whether it is the whole file. The app writes it into the file and sends
 * the whole scene, in the same message as a file that another program changed. The
 * diagram can be told by its shapes: their ids, and no `index`, which a canvas gives
 * to every shape that it saves. `restored` is the file as the canvas takes it, and a
 * shape that is `shown` already is of an older diagram.
 */
export function newDiagram(
  file: readonly Shape[],
  restored: readonly Shape[],
  shown: Content,
): { shapes: ReadonlySet<string>; isWholeFile: boolean } {
  const count = countGenerated(file);
  const last = new Set(
    withUniqueIds(file)
      .slice(file.length - count)
      .map(({ id }) => id),
  );
  const drawn = [...contentOfScene(restored)].filter(
    ([id, text]) => last.has(id) && shown.get(id) !== text,
  );
  return {
    shapes: new Set(drawn.map(([id]) => id)),
    isWholeFile: count > 0 && count === file.length,
  };
}

/**
 * Gives a new id to each shape whose id the file already used, and to what refers
 * to it in the same diagram: every generated diagram starts again at `el-1`. The
 * same file always gets the same ids.
 */
export function withUniqueIds(shapes: readonly Shape[]): Shape[] {
  const used = new Set<string>();
  const taken = new Set(shapes.map(({ id }) => id));
  const result: Shape[] = [];
  let diagram: Shape[] = [];
  let ids = new Set<string>();
  const close = () => {
    const renamed = new Map<string, string>();
    for (const id of ids) {
      if (!used.has(id)) {
        used.add(id);
        continue;
      }
      let copy = 2;
      while (taken.has(`${id}~${copy}`)) copy += 1;
      renamed.set(id, `${id}~${copy}`);
      taken.add(`${id}~${copy}`);
    }
    const nameOf = (id: unknown) => renamed.get(id as string) ?? id;
    const bound = (binding: unknown) =>
      binding && typeof binding === "object" && "elementId" in binding
        ? { ...binding, elementId: nameOf(binding.elementId) }
        : binding;
    for (const shape of diagram) {
      if (renamed.size === 0) {
        result.push(shape);
        continue;
      }
      const next: Shape = { ...shape, id: nameOf(shape.id) as string };
      for (const key of ["containerId", "frameId"]) if (next[key]) next[key] = nameOf(next[key]);
      for (const key of ["startBinding", "endBinding"]) if (next[key]) next[key] = bound(next[key]);
      if (Array.isArray(next.boundElements)) {
        next.boundElements = next.boundElements.map((other) =>
          other && typeof other === "object" ? { ...other, id: nameOf(other.id) } : other,
        );
      }
      result.push(next);
    }
    diagram = [];
    ids = new Set();
  };
  for (const shape of shapes) {
    if (ids.has(shape.id)) close();
    // A shape of an old file can have no id: it gets one when it is restored.
    if (shape.id) ids.add(shape.id);
    diagram.push(shape);
  }
  close();
  return result;
}

/**
 * The departure of a replacement, or none when no picture leaves. A picture that an
 * earlier departure still keeps away — none of its shapes is back on the canvas — is
 * not counted again: it would go with the shapes of this one, and come back only when
 * those go, while it should come back when the shapes of the earlier one come back.
 * A picture whose shapes came back leaves again.
 */
export function departureFor(
  canvasFiles: readonly string[],
  keep: ReadonlySet<string>,
  before: readonly Shape[],
  next: readonly Shape[],
  departures: readonly Departure[],
): Departure | undefined {
  const kept = contentOfScene(next);
  const beforeIds = new Set(before.map(({ id }) => id));
  const stillAway = (id: string) =>
    departures.some(
      (departure) =>
        departure.pictures.has(id) &&
        ![...departure.shapes].some((shapeId) => beforeIds.has(shapeId)),
    );
  const left = canvasFiles.filter((id) => !keep.has(id) && !stillAway(id));
  if (left.length === 0) return undefined;
  return {
    pictures: new Set(left),
    shapes: new Set([...beforeIds].filter((id) => !kept.has(id))),
  };
}

/** The undo sees that a shape changed only by its `versionNonce`. */
export const withNewNonce = (shape: Shape): Shape => ({
  ...shape,
  versionNonce: Math.floor(Math.random() * 2 ** 31),
});

/**
 * `next` with what the canvas had and `next` does not, as deleted shapes, each one in its
 * place. Excalidraw orders the shapes by their `index`. Without the old ones on the canvas
 * the new shapes get the same indexes, and an undo then puts some of the old ones below
 * the others. `canvas` has the deleted shapes too: an undo can bring them back.
 */
export function withGoneShapes(next: readonly Shape[], canvas: readonly Shape[]): Shape[] {
  const kept = new Set(next.map(({ id }) => id));
  /** The shapes that go after each one of `next`, and the ones before all of them. */
  const goneAfter = new Map<string | undefined, Shape[]>([[undefined, []]]);
  let place = goneAfter.get(undefined)!;
  for (const shape of canvas) {
    if (kept.has(shape.id)) goneAfter.set(shape.id, (place = []));
    else if (shape.isDeleted) place.push(shape);
    else
      place.push(
        withNewNonce({ ...shape, isDeleted: true, version: Number(shape.version ?? 0) + 1 }),
      );
  }
  return [
    ...goneAfter.get(undefined)!,
    ...next.flatMap((shape) => [shape, ...(goneAfter.get(shape.id) ?? [])]),
  ];
}

/** Pictures that left the file, with the shapes that left together with them. */
export interface Departure {
  pictures: ReadonlySet<string>;
  shapes: ReadonlySet<string>;
}

/**
 * The pictures of the canvas that go to the file. Excalidraw never forgets a
 * picture, so one that left the file would come back with the next save. It goes
 * only when a shape uses it, or when the person undid what took it away: a shape
 * that left with it is back.
 */
export function picturesToSave<T>(
  pictures: Readonly<Record<string, T>>,
  shapes: readonly Shape[],
  departures: readonly Departure[],
): Record<string, T> {
  const live = shapes.filter((shape) => !shape.isDeleted);
  const used = new Set(live.map(({ fileId }) => fileId));
  const gone = departures.filter((departure) => !live.some(({ id }) => departure.shapes.has(id)));
  return Object.fromEntries(
    Object.entries(pictures).filter(
      ([id]) => used.has(id) || !gone.some((departure) => departure.pictures.has(id)),
    ),
  );
}
