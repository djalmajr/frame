import { FUNCTION_REGISTRY_MAX_SIZE } from "../constants";
import type { SerializedFunction } from "../types";
import { createLogger } from "./logger";
import { uuid } from "./uuid";

const logger = createLogger("serialization");

/** Internal marker: the value cannot be cloned, so it is dropped. */
const UNCLONABLE: unique symbol = Symbol("unclonable");

type Assign = (result: unknown) => void;

/** One step of a container being filled; returns true when done. */
interface Frame {
  next(): boolean;
}

const isArrayIndex = (key: string, length: number): boolean =>
  /^(0|[1-9]\d*)$/.test(key) && Number(key) < length;

function ownKeys(value: unknown): string[] | null {
  try {
    return Object.keys(value as object);
  } catch {
    return null;
  }
}

function readProp(value: unknown, key: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: (value as Record<string, unknown>)[key] };
  } catch {
    return { ok: false };
  }
}

function setData(target: Record<string, unknown>, key: string, value: unknown): void {
  // defineProperty keeps `__proto__` (and any setter on a proxy target) as
  // an own data property instead of changing the prototype.
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  });
}

function setHidden(target: object, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: false,
    value,
    writable: true,
  });
}

/** The errors whose type the structured clone keeps; any other is an Error. */
const ERROR_TYPES: Record<string, ErrorConstructor> = {
  EvalError,
  RangeError,
  ReferenceError,
  SyntaxError,
  TypeError,
  URIError,
};

/**
 * What the structured clone carries of an error: type, message and stack
 * (the cause is walked by the caller). Null when the error cannot be read.
 * A DOMException is made again as one: its `name` is a getter that works
 * only on a real one, and would fail the whole message.
 */
function copyError(error: Error): Error | null {
  try {
    const { message, name, stack } = error;
    if (typeof DOMException !== "undefined" && error instanceof DOMException) {
      return new DOMException(message, name) as unknown as Error;
    }
    const ErrorType = Object.hasOwn(ERROR_TYPES, name) ? ERROR_TYPES[name] : Error;
    const copy = new (ErrorType as ErrorConstructor)(String(message));
    setHidden(copy, "stack", typeof stack === "string" ? stack : "");
    return copy;
  } catch {
    return null;
  }
}

function isUnclonable(value: unknown): boolean {
  if (value === globalThis) return true;
  if (typeof Node !== "undefined" && value instanceof Node) return true;
  if (typeof Window !== "undefined" && value instanceof Window) return true;
  if (value instanceof WeakMap || value instanceof WeakSet) return true;
  if (typeof Promise !== "undefined" && value instanceof Promise) return true;
  return false;
}

function isImageBitmap(value: unknown): boolean {
  return typeof ImageBitmap !== "undefined" && value instanceof ImageBitmap;
}

/** Transferables that can only be transferred, never cloned. */
function isOnlyTransferable(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  return (
    (typeof MessagePort !== "undefined" && value instanceof MessagePort) ||
    (typeof OffscreenCanvas !== "undefined" && value instanceof OffscreenCanvas) ||
    (typeof ReadableStream !== "undefined" && value instanceof ReadableStream) ||
    (typeof WritableStream !== "undefined" && value instanceof WritableStream) ||
    (typeof TransformStream !== "undefined" && value instanceof TransformStream)
  );
}

/**
 * Check if value is a transferable object
 *
 * Transferable objects can be transferred (not cloned) via postMessage for better performance.
 * Includes environment checks for APIs not available in all contexts.
 *
 * @param value - Value to check
 * @returns true if value is transferable
 */
export function isTransferable(value: unknown): value is Transferable {
  if (typeof value !== "object" || value === null) return false;

  return (
    value instanceof ArrayBuffer ||
    value instanceof MessagePort ||
    (typeof ImageBitmap !== "undefined" && value instanceof ImageBitmap) ||
    (typeof OffscreenCanvas !== "undefined" && value instanceof OffscreenCanvas) ||
    (typeof ReadableStream !== "undefined" && value instanceof ReadableStream) ||
    (typeof WritableStream !== "undefined" && value instanceof WritableStream) ||
    (typeof TransformStream !== "undefined" && value instanceof TransformStream)
  );
}

export interface SerializeOptions {
  /**
   * Transfer an ArrayBuffer given as itself. Default true. Props pass
   * false: the buffer is not in the transfer list, so the browser clones
   * it and the sender keeps it. Typed arrays and DataViews are never
   * transferred in either mode. Ports, streams and canvases are
   * transferred in both modes, as they can only be transferred.
   * ImageBitmap is cloned in props and transferred in events, calls and
   * answers.
   */
  transferBuffers?: boolean;
  /**
   * Warn when the function registry is at its limit. Default true.
   * FunctionManager passes false after its first warning, so the warning
   * comes once per side, not once per message.
   */
  limitWarn?: boolean;
  /** Called when the limit warning fires for this serializeValue call. */
  onRegistryLimit?: () => void;
}

/**
 * Serialize value for postMessage.
 *
 * Walks the value graph by hand (no `flatted`, no `JSON`), the way the
 * structured clone of `postMessage` would carry it: Date, Map, Set,
 * RegExp, Error, Blob, File, typed arrays and ArrayBuffer at any depth,
 * `undefined` in objects and arrays, the same object twice as one object,
 * and cycles as cycles. Functions become `{ __fn, __meta }` tokens at any
 * depth, including inside Map and Set. Plain objects and arrays are copied
 * field by field; class instances contribute their own enumerable fields
 * (and `toJSON()` when they have one). Proxies are copied as they show.
 * Values the structured clone cannot carry (a DOM node, a symbol, a
 * WeakMap, ...) are dropped instead of aborting the whole value: an object
 * property is omitted, an array element becomes `undefined`, a Map entry
 * with an unclonable key is dropped. The walk is iterative, so a deeply
 * nested value does not overflow the call stack.
 *
 * @param value - Value to serialize
 * @param functionRegistry - Map to store serialized functions
 * @param trackedFunctions - Set to track function IDs for cleanup
 * @param transferables - Array to collect transferable objects
 * @param options - `transferBuffers` (default true) controls buffer handling
 * @returns Serialized value and array of transferables
 */
export function serializeValue(
  value: unknown,
  functionRegistry: Map<string, CallableFunction>,
  trackedFunctions: Set<string>,
  transferables: Transferable[] = [],
  options: SerializeOptions = {},
): { serialized: unknown; transferables: Transferable[] } {
  const transferBuffers = options.transferBuffers ?? true;
  const seen = new Map<object, unknown>();
  const stack: Frame[] = [];
  let warnedAboutLimit = false;
  let serialized: unknown;

  const collect = (transferable: Transferable): void => {
    if (!transferables.includes(transferable)) transferables.push(transferable);
  };

  const startValue = (input: unknown, assign: Assign): void => {
    if (typeof input === "symbol") {
      assign(UNCLONABLE);
      return;
    }
    if (input === null || (typeof input !== "object" && typeof input !== "function")) {
      assign(input);
      return;
    }
    if (typeof input === "function") {
      if (
        !warnedAboutLimit &&
        options.limitWarn !== false &&
        functionRegistry.size >= FUNCTION_REGISTRY_MAX_SIZE
      ) {
        warnedAboutLimit = true;
        logger.warn(
          `Function registry limit (${FUNCTION_REGISTRY_MAX_SIZE}) reached; serializing anyway.`,
        );
        options.onRegistryLimit?.();
      }
      const fnId = uuid();
      functionRegistry.set(fnId, input);
      trackedFunctions.add(fnId);
      assign({
        __fn: fnId,
        __meta: { name: input.name || "anonymous" },
      } satisfies SerializedFunction);
      return;
    }

    if (seen.has(input)) {
      assign(seen.get(input));
      return;
    }

    // Only an ArrayBuffer given as itself is transferred. A typed array or
    // a DataView is left for the structured clone, which copies its
    // buffer, so the sender keeps it and a view over WASM memory still
    // sends. A buffer and a view of it arrive over one buffer, because
    // the clone preserves the sharing.
    if (input instanceof ArrayBuffer) {
      seen.set(input, input);
      if (transferBuffers) collect(input);
      assign(input);
      return;
    }
    if (typeof SharedArrayBuffer !== "undefined" && input instanceof SharedArrayBuffer) {
      seen.set(input, input);
      assign(input);
      return;
    }
    if (ArrayBuffer.isView(input)) {
      seen.set(input, input);
      assign(input);
      return;
    }

    if (input instanceof Date) {
      try {
        const copy = new Date(input.getTime());
        seen.set(input, copy);
        assign(copy);
        return;
      } catch {
        // A throwing getTime (a Proxy over a Date) falls through to the
        // own-field copy below, so the other values still arrive.
      }
    }
    if (input instanceof RegExp) {
      try {
        const copy = new RegExp(input.source, input.flags);
        seen.set(input, copy);
        assign(copy);
        return;
      } catch {
        // As above: fall through to the own-field copy.
      }
    }
    if (
      (typeof Blob !== "undefined" && input instanceof Blob) ||
      isOnlyTransferable(input) ||
      isImageBitmap(input)
    ) {
      seen.set(input, input);
      if (isOnlyTransferable(input) || (isImageBitmap(input) && transferBuffers)) {
        collect(input as Transferable);
      }
      assign(input);
      return;
    }
    if (isUnclonable(input)) {
      assign(UNCLONABLE);
      return;
    }

    // Class instances with toJSON contribute what toJSON returns. The result
    // stands for the instance wherever it shows again, also inside itself,
    // so the walk ends and the same instance twice arrives as one value.
    try {
      const proto = Object.getPrototypeOf(input);
      if (proto !== Object.prototype && proto !== null) {
        const toJSON = (input as Record<string, unknown>).toJSON;
        if (typeof toJSON === "function") {
          const result = (toJSON as () => unknown).call(input);
          if (result !== input) {
            startValue(result, (sent) => {
              seen.set(input, sent);
              assign(sent);
            });
            return;
          }
        }
      }
    } catch {
      // Fall through to copying own enumerable fields.
    }

    if (Array.isArray(input)) {
      const keys = ownKeys(input);
      if (keys === null) {
        assign(UNCLONABLE);
        return;
      }
      const shell: unknown[] = new Array(input.length);
      seen.set(input, shell);
      assign(shell);
      const extraKeys = keys.filter((key) => !isArrayIndex(key, input.length));
      let index = 0;
      let extraIndex = 0;
      stack.push({
        next(): boolean {
          while (index < input.length) {
            const current = index++;
            let present = false;
            try {
              present = Object.hasOwn(input, current);
            } catch {
              present = false;
            }
            if (!present) continue;
            const read = readProp(input, String(current));
            if (!read.ok) continue;
            startValue(read.value, (result) => {
              shell[current] = result === UNCLONABLE ? undefined : result;
            });
            return false;
          }
          while (extraIndex < extraKeys.length) {
            const key = extraKeys[extraIndex++];
            const read = readProp(input, key);
            if (!read.ok) continue;
            startValue(read.value, (result) => {
              if (result !== UNCLONABLE) {
                setData(shell as unknown as Record<string, unknown>, key, result);
              }
            });
            return false;
          }
          return true;
        },
      });
      return;
    }

    if (input instanceof Map) {
      let entries: Array<[unknown, unknown]>;
      try {
        entries = Array.from(input.entries());
      } catch {
        assign(UNCLONABLE);
        return;
      }
      const shell = new Map<unknown, unknown>();
      seen.set(input, shell);
      assign(shell);
      let entryIndex = 0;
      let phase: "key" | "value" = "key";
      let pendingKey: unknown;
      let droppedKey = false;
      stack.push({
        next(): boolean {
          if (entryIndex >= entries.length) return true;
          const [entryKey, entryValue] = entries[entryIndex] as [unknown, unknown];
          if (phase === "key") {
            startValue(entryKey, (result) => {
              droppedKey = result === UNCLONABLE;
              pendingKey = result;
            });
            phase = "value";
            return false;
          }
          // A dropped key takes its value with it: a function in it would stay
          // in the registry, and nobody on the other side could release it.
          if (!droppedKey) {
            startValue(entryValue, (result) => {
              shell.set(pendingKey, result === UNCLONABLE ? undefined : result);
            });
          }
          entryIndex++;
          phase = "key";
          return false;
        },
      });
      return;
    }

    if (input instanceof Set) {
      let items: unknown[];
      try {
        items = Array.from(input.values());
      } catch {
        assign(UNCLONABLE);
        return;
      }
      const shell = new Set<unknown>();
      seen.set(input, shell);
      assign(shell);
      let itemIndex = 0;
      stack.push({
        next(): boolean {
          if (itemIndex >= items.length) return true;
          const item = items[itemIndex++];
          startValue(item, (result) => {
            if (result !== UNCLONABLE) shell.add(result);
          });
          return false;
        },
      });
      return;
    }

    if (input instanceof Error) {
      const copy = copyError(input);
      if (copy) {
        seen.set(input, copy);
        assign(copy);
        const cause = Object.hasOwn(input, "cause") ? readProp(input, "cause") : null;
        if (cause?.ok) {
          startValue(cause.value, (result) => {
            if (result !== UNCLONABLE) setHidden(copy, "cause", result);
          });
        }
        return;
      }
      // An error that cannot be read falls through to the own-field copy.
    }

    const keys = ownKeys(input);
    if (keys === null) {
      assign(UNCLONABLE);
      return;
    }
    const shell: Record<string, unknown> = {};
    seen.set(input, shell);
    assign(shell);
    let keyIndex = 0;
    stack.push({
      next(): boolean {
        if (keyIndex >= keys.length) return true;
        const key = keys[keyIndex++];
        const read = readProp(input, key);
        if (!read.ok) return false;
        startValue(read.value, (result) => {
          if (result !== UNCLONABLE) setData(shell, key, result);
        });
        return false;
      },
    });
  };

  startValue(value, (result) => {
    serialized = result === UNCLONABLE ? undefined : result;
  });
  while (stack.length > 0) {
    const frame = stack[stack.length - 1] as Frame;
    if (frame.next()) stack.pop();
  }

  return { serialized, transferables };
}

/**
 * A function token is exactly `{ __fn, __meta }`, as serializeValue writes
 * it. A user object with a single `__fn` key (or any other shape) is data.
 */
function isFunctionToken(value: object): value is SerializedFunction {
  const keys = ownKeys(value);
  if (!keys || keys.length !== 2) return false;
  if (!Object.hasOwn(value, "__fn")) return false;
  if (!Object.hasOwn(value, "__meta")) return false;
  const fnId = (value as SerializedFunction).__fn;
  const meta = (value as SerializedFunction).__meta;
  return (
    typeof fnId === "string" && meta !== null && typeof meta === "object" && !Array.isArray(meta)
  );
}

/**
 * Deserialize value from postMessage, creating proxy functions
 *
 * Rebuilds the value graph by hand (no `flatted`, no `JSON`): plain objects
 * and arrays are copied, and function tokens become proxies at any depth,
 * including inside Map and Set. Date, RegExp, Error, Blob, File, typed
 * arrays and ArrayBuffer are rebuilt or passed through with the same
 * identity the sender's graph had. A cycle is a cycle. The walk is
 * iterative, so a deeply nested value does not overflow the call stack.
 *
 * @param value - Value to deserialize
 * @param createProxyFunction - Function to create proxy for function calls
 * @returns Deserialized value with circular references intact
 */
export function deserializeValue(
  value: unknown,
  createProxyFunction: (fnId: string) => CallableFunction,
): unknown {
  const seen = new Map<object, unknown>();
  const stack: Frame[] = [];
  let result: unknown;

  const startValue = (input: unknown, assign: Assign): void => {
    if (input === null || typeof input !== "object") {
      assign(input);
      return;
    }
    if (Array.isArray(input) === false && isFunctionToken(input)) {
      assign(createProxyFunction((input as SerializedFunction).__fn));
      return;
    }
    const prior = seen.get(input);
    if (prior !== undefined) {
      assign(prior);
      return;
    }
    if (input instanceof Date) {
      const copy = new Date(input.getTime());
      seen.set(input, copy);
      assign(copy);
      return;
    }
    if (input instanceof RegExp) {
      const copy = new RegExp(input.source, input.flags);
      seen.set(input, copy);
      assign(copy);
      return;
    }
    if (Array.isArray(input)) {
      const keys = ownKeys(input);
      if (keys === null) {
        assign(input);
        return;
      }
      const shell: unknown[] = new Array(input.length);
      seen.set(input, shell);
      assign(shell);
      const extraKeys = keys.filter((key) => !isArrayIndex(key, input.length));
      let index = 0;
      let extraIndex = 0;
      stack.push({
        next(): boolean {
          while (index < input.length) {
            const current = index++;
            let present = false;
            try {
              present = Object.hasOwn(input, current);
            } catch {
              present = false;
            }
            if (!present) continue;
            const read = readProp(input, String(current));
            if (!read.ok) continue;
            startValue(read.value, (child) => {
              shell[current] = child;
            });
            return false;
          }
          while (extraIndex < extraKeys.length) {
            const key = extraKeys[extraIndex++];
            const read = readProp(input, key);
            if (!read.ok) continue;
            startValue(read.value, (child) => {
              setData(shell as unknown as Record<string, unknown>, key, child);
            });
            return false;
          }
          return true;
        },
      });
      return;
    }

    if (input instanceof Map) {
      let entries: Array<[unknown, unknown]>;
      try {
        entries = Array.from(input.entries());
      } catch {
        assign(input);
        return;
      }
      const shell = new Map<unknown, unknown>();
      seen.set(input, shell);
      assign(shell);
      let entryIndex = 0;
      let phase: "key" | "value" = "key";
      let pendingKey: unknown;
      stack.push({
        next(): boolean {
          if (entryIndex >= entries.length) return true;
          const [entryKey, entryValue] = entries[entryIndex] as [unknown, unknown];
          if (phase === "key") {
            startValue(entryKey, (child) => {
              pendingKey = child;
            });
            phase = "value";
            return false;
          }
          startValue(entryValue, (child) => {
            shell.set(pendingKey, child);
          });
          entryIndex++;
          phase = "key";
          return false;
        },
      });
      return;
    }

    if (input instanceof Set) {
      let items: unknown[];
      try {
        items = Array.from(input.values());
      } catch {
        assign(input);
        return;
      }
      const shell = new Set<unknown>();
      seen.set(input, shell);
      assign(shell);
      let itemIndex = 0;
      stack.push({
        next(): boolean {
          if (itemIndex >= items.length) return true;
          const item = items[itemIndex++];
          startValue(item, (child) => {
            shell.add(child);
          });
          return false;
        },
      });
      return;
    }

    if (input instanceof Error) {
      // The clone of the browser is ours already; only its cause may hold
      // function tokens.
      seen.set(input, input);
      assign(input);
      if (Object.hasOwn(input, "cause")) {
        startValue(input.cause, (child) => setHidden(input, "cause", child));
      }
      return;
    }

    // Buffers, blobs and transferables carry no function tokens inside.
    if (
      ArrayBuffer.isView(input) ||
      (typeof Blob !== "undefined" && input instanceof Blob) ||
      isTransferable(input)
    ) {
      seen.set(input, input);
      assign(input);
      return;
    }

    const keys = ownKeys(input);
    if (keys === null) {
      assign(input);
      return;
    }
    const shell: Record<string, unknown> = {};
    seen.set(input, shell);
    assign(shell);
    let keyIndex = 0;
    stack.push({
      next(): boolean {
        if (keyIndex >= keys.length) return true;
        const key = keys[keyIndex++];
        const read = readProp(input, key);
        if (!read.ok) return false;
        startValue(read.value, (child) => {
          setData(shell, key, child);
        });
        return false;
      },
    });
  };

  startValue(value, (deserialized) => {
    result = deserialized;
  });
  while (stack.length > 0) {
    const frame = stack[stack.length - 1] as Frame;
    if (frame.next()) stack.pop();
  }

  return result;
}
