// Host page for the e2e of @zomme/frame: a real <z-frame> whose guest runs
// on a second port. Everything a test needs is visible on the page or on
// window.__host; nothing here is product logic.
import "@zomme/frame";

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector) as T;

const events: unknown[] = [];
const calls: unknown[] = [];
const errors: unknown[] = [];
let frame: HTMLElement | null = null;
let secondFrame: HTMLElement | null = null;

const render = (id: string, value: unknown) => {
  const el = document.getElementById(id);
  if (el) el.textContent = JSON.stringify(value, null, 2);
};

const describe = (value: unknown): unknown => {
  if (value instanceof ArrayBuffer) return { bytes: [...new Uint8Array(value)] };
  if (value instanceof Date) return { date: value.toISOString() };
  if (value instanceof RegExp) return { regexp: value.source };
  if (value instanceof Error) return { error: value.message };
  if (value instanceof Map)
    return { map: [...value.entries()].map(([k, v]) => [describe(k), describe(v)]) };
  if (value instanceof Set) return { set: [...value].map(describe) };
  if (ArrayBuffer.isView(value)) return { bytes: [...new Uint8Array(value.buffer)] };
  if (typeof value === "function") return "<function>";
  if (Array.isArray(value)) return value.map(describe);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, describe(v)]));
  }
  return value;
};

const setStatus = (text: string) => {
  const el = document.getElementById("status");
  if (el) el.textContent = text;
};

const recordEvent = (name: string, data: unknown) => {
  events.push({ name, data: describe(data) });
  render("host-events", events);
  if (name === "from-guest") {
    const callback = (data as { callback?: unknown } | null)?.callback;
    if (typeof callback === "function") {
      void (callback as (v: string) => Promise<unknown>)("from-host")
        .then((result) => {
          calls.push({ kind: "callback", result: describe(result) });
          render("host-calls", calls);
        })
        .catch((error: Error) => {
          calls.push({ kind: "callback", error: error.message });
          render("host-calls", calls);
        });
    }
  }
};

const attach = (el: HTMLElement) => {
  el.addEventListener("ready", () => setStatus("ready"));
  el.addEventListener("error", (event) => {
    const detail = (event as CustomEvent).detail as { message?: string } | undefined;
    errors.push({ message: detail?.message ?? String(detail) });
    render("host-errors", errors);
    setStatus("error");
  });
  for (const name of ["hello", "from-guest", "guest-ping", "buffer"]) {
    el.addEventListener(name, (event) => recordEvent(name, (event as CustomEvent).detail));
  }
};

interface MountOptions {
  src?: string;
  pathname?: string;
  sandbox?: string;
  theme?: string;
  count?: number;
  expectedOrigin?: string;
  id?: string;
  slot?: string;
}

const buildPathname = (options: MountOptions) => {
  let pathname = options.pathname ?? $("#pathname-input").value;
  if (options.expectedOrigin) {
    const separator = pathname.includes("?") ? "&" : "?";
    pathname = `${pathname}${separator}expectedOrigin=${encodeURIComponent(options.expectedOrigin)}`;
  }
  return pathname;
};

const createFrame = (options: MountOptions): HTMLElement => {
  const el = document.createElement("z-frame");
  el.id = options.id ?? "frame-a";
  el.setAttribute("name", "guest");
  el.setAttribute("src", options.src ?? $("#src-input").value);
  el.setAttribute("pathname", buildPathname(options));
  el.setAttribute("sandbox", options.sandbox ?? $("#sandbox-input").value);
  el.setAttribute("theme", options.theme ?? $("#theme-input").value);
  attach(el);
  (document.querySelector(options.slot ?? "#slot-a") as HTMLElement).append(el);
  // Properties go on before the element is connected, so they ride the INIT.
  (el as unknown as Record<string, unknown>).count =
    options.count ?? (Number($("#count-input").value) || 1);
  (el as unknown as Record<string, unknown>).onSave = async (payload: unknown) => {
    calls.push({ kind: "onSave", payload: describe(payload) });
    render("host-calls", calls);
    return { ok: true, kind: "initial" };
  };
  (el as unknown as Record<string, unknown>).hostEcho = async (value: unknown) => {
    calls.push({ kind: "hostEcho", value: describe(value) });
    render("host-calls", calls);
    return `host-echo:${String(value)}`;
  };
  (el as unknown as Record<string, unknown>).hostFail = async () => {
    throw new Error("host boom");
  };
  return el;
};

const mount = (options: MountOptions = {}) => {
  if (frame) frame.remove();
  frame = createFrame(options);
  setStatus("loading");
  return true;
};

const mountSecond = () => {
  if (secondFrame) secondFrame.remove();
  const slot = $("#slot-b");
  slot.classList.add("show");
  secondFrame = createFrame({ id: "frame-b", slot: "#slot-b" });
  return true;
};

const callGuest = async (name: string, ...args: unknown[]) => {
  if (!frame) return { status: "error", error: "no frame" };
  try {
    const value = await (frame as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[
      name
    ](...args);
    calls.push({ kind: name, args: describe(args), result: describe(value) });
    render("host-calls", calls);
    return { status: "ok", value: describe(value) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    calls.push({ kind: name, args: describe(args), error: message });
    render("host-calls", calls);
    return { status: "error", error: message };
  }
};

const callConcurrent = async () => {
  if (!frame) return { status: "error", error: "no frame" };
  const order: string[] = [];
  const slow = (frame as unknown as Record<string, () => Promise<string>>)
    .slow()
    .then((value) => order.push(`slow:${value}`));
  const fast = (frame as unknown as Record<string, () => Promise<string>>)
    .fast()
    .then((value) => order.push(`fast:${value}`));
  await Promise.all([slow, fast]);
  calls.push({ kind: "concurrent", order: [...order] });
  render("host-calls", calls);
  return { status: "ok", order };
};

let helloHook: (() => void) | undefined;
window.addEventListener("message", (event) => {
  if ((event.data as { type?: string } | null)?.type === "__CHILD_HELLO__") helloHook?.();
});

window.__host = {
  mount,
  mountSecond,
  remove: () => frame?.remove(),
  reattach: () => {
    if (frame) $("#slot-a").append(frame);
  },
  move: () => {
    if (frame) {
      $("#slot-b").classList.add("show");
      $("#slot-b").append(frame);
    }
  },
  setHelloHook: (fn: () => void) => {
    helloHook = fn;
  },
  setAttribute: (name: string, value: string) => frame?.setAttribute(name, value),
  setProp: (name: string, value: unknown) => {
    if (frame) (frame as unknown as Record<string, unknown>)[name] = value;
  },
  setSrc: (value: string) => frame?.setAttribute("src", value),
  setSandbox: (value: string) => frame?.setAttribute("sandbox", value),
  emitEvent: (name: string, data?: unknown) => {
    (frame as unknown as { emit: (n: string, d?: unknown) => void })?.emit(name, data);
  },
  emitWithCallback: (name: string) => {
    (frame as unknown as { emit: (n: string, d?: unknown) => void })?.emit(name, {
      callback: async (value: string) => {
        calls.push({ kind: "callback", received: value });
        render("host-calls", calls);
        return `host-saw:${value}`;
      },
    });
  },
  emitBuffer: () => {
    (frame as unknown as { emit: (n: string, d?: unknown) => void })?.emit(
      "buffer-event",
      new Uint8Array([1, 2, 3, 4]).buffer,
    );
  },
  emitBufferNested: () => {
    (frame as unknown as { emit: (n: string, d?: unknown) => void })?.emit("buffer-event", {
      bytes: new Uint8Array([1, 2, 3, 4]).buffer,
    });
  },
  emitRich: () => {
    (frame as unknown as { emit: (n: string, d?: unknown) => void })?.emit("rich-event", {
      when: new Date("2027-01-02T00:00:00.000Z"),
      lookup: new Map([["k", 1]]),
      tags: new Set(["a", "b"]),
      pattern: /ab+c/gi,
      bytes: new Uint8Array([1, 2, 3]),
    });
  },
  emitCancelled: () => {
    const control = new AbortController();
    control.abort();
    (frame as unknown as { emit: (n: string, d?: unknown) => void })?.emit("rich-event", {
      kept: "beside the error",
      reason: control.signal.reason,
      wrong: new TypeError("not a number", { cause: new RangeError("too big") }),
    });
  },
  emitMapCallback: () => {
    (frame as unknown as { emit: (n: string, d?: unknown) => void })?.emit("map-callback", {
      callback: new Map([
        [
          "cb",
          async (value: string) => {
            calls.push({ kind: "map-callback", received: value });
            render("host-calls", calls);
            return `host-saw:${value}`;
          },
        ],
      ]),
    });
  },
  setPropBitmapTwice: async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 2;
    canvas.height = 2;
    const bitmap = await createImageBitmap(canvas);
    if (frame) {
      (frame as unknown as Record<string, unknown>).bitmap = bitmap;
      (frame as unknown as Record<string, unknown>).bitmap = bitmap;
    }
  },
  keepBuffer: new Uint8Array([8, 9]).buffer,
  setPropTwice: (name: string) => {
    if (frame) {
      (frame as unknown as Record<string, unknown>)[name] = window.__host.keepBuffer;
      (frame as unknown as Record<string, unknown>)[name] = window.__host.keepBuffer;
    }
  },
  callGuest,
  callConcurrent,
  reset: () => {
    events.length = 0;
    calls.length = 0;
    errors.length = 0;
    render("host-events", events);
    render("host-calls", calls);
    render("host-errors", errors);
    setStatus("loading");
  },
  get frame() {
    return frame;
  },
  get secondFrame() {
    return secondFrame;
  },
  events,
  calls,
  errors,
};

// What a person types can be wrong: the page says it, and sends nothing.
const readJson = (selector: string, whenEmpty: string): { value: any } | undefined => {
  try {
    return { value: JSON.parse($<HTMLInputElement>(selector).value || whenEmpty) };
  } catch (error) {
    errors.push({ message: `Not sent, this is not JSON: ${(error as Error).message}` });
    render("host-errors", errors);
    return undefined;
  }
};

$("#mount").addEventListener("click", () => mount());
$("#mount-second").addEventListener("click", () => mountSecond());
$("#remove").addEventListener("click", () => frame?.remove());
$("#reattach").addEventListener("click", () => {
  if (frame) $("#slot-a").append(frame);
});
$("#move").addEventListener("click", () => {
  if (frame) {
    $("#slot-b").classList.add("show");
    $("#slot-b").append(frame);
  }
});
$("#set-attribute").addEventListener("click", () =>
  frame?.setAttribute("theme", $("#theme-input").value),
);
$("#set-property").addEventListener("click", () => {
  if (frame) (frame as unknown as Record<string, unknown>).count = Number($("#count-input").value);
});
$("#emit").addEventListener("click", () => {
  const data = readJson("#event-data", "null");
  if (!data) return;
  (frame as unknown as { emit: (n: string, d?: unknown) => void })?.emit(
    $("#event-name").value,
    data.value,
  );
});
$("#emit-callback").addEventListener("click", () => {
  (frame as unknown as { emit: (n: string, d?: unknown) => void })?.emit($("#event-name").value, {
    callback: async (value: string) => {
      calls.push({ kind: "callback", received: value });
      render("host-calls", calls);
      return `host-saw:${value}`;
    },
  });
});
$("#emit-buffer").addEventListener("click", () => {
  (frame as unknown as { emit: (n: string, d?: unknown) => void })?.emit(
    "buffer-event",
    new Uint8Array([1, 2, 3, 4]).buffer,
  );
});
$("#call-fn").addEventListener("click", () => {
  const args = readJson("#fn-args", "[]");
  if (args) void callGuest($("#fn-name").value, ...[args.value].flat());
});

mount();
