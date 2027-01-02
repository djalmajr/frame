// Guest page for the e2e of @zomme/frame: the SDK, its functions, and what
// it received, all visible on the page.
import { frameSDK } from "@zomme/frame/sdk";

const params = new URLSearchParams(location.search);
const delay = Number(params.get("delay") ?? 0);
if (params.has("slow")) {
  const image = document.createElement("img");
  image.alt = "slow";
  image.src = `/slow.svg?ms=${params.get("slow")}`;
  document.body.append(image);
}
window.addEventListener("load", () => {
  document.documentElement.dataset.loaded = "yes";
});
const expectedOrigin = params.get("expectedOrigin") ?? undefined;

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector) as T;

let unregisterEcho: (() => void) | undefined;
const events: unknown[] = [];
const calls: unknown[] = [];
const watchLog: unknown[] = [];
const callbackResults: unknown[] = [];

const render = (id: string, value: unknown) => {
  const el = document.getElementById(id);
  if (el) el.textContent = JSON.stringify(value, null, 2);
};

const describe = (value: unknown): unknown => {
  if (typeof ImageBitmap !== "undefined" && value instanceof ImageBitmap) {
    return { imageBitmap: true };
  }
  if (value instanceof ArrayBuffer) return { bytes: [...new Uint8Array(value)] };
  if (value instanceof Date) return { date: value.toISOString() };
  if (value instanceof RegExp) return { regexp: value.source };
  if (value instanceof Error) return { error: value.message, name: value.name };
  if (value instanceof Map)
    return { map: [...value.entries()].map(([k, v]) => [describe(k), describe(v)]) };
  if (value instanceof Set) return { set: [...value].map(describe) };
  if (ArrayBuffer.isView(value)) return { bytes: [...new Uint8Array(value.buffer)] };
  if (typeof value === "function") return "<function>";
  if (Array.isArray(value)) return value.map(describe);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, describe(v)]),
    );
  }
  return value;
};

const describeProps = () =>
  Object.fromEntries(
    Object.entries(frameSDK.props ?? {})
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => [key, describe(value)]),
  );

const setStatus = (text: string) => {
  const el = document.getElementById("guest-status");
  if (el) el.textContent = text;
};

const recordCall = (kind: string, result: unknown) => {
  calls.push({ kind, result: describe(result) });
  render("guest-calls", calls);
};

const recordError = (kind: string, error: unknown) => {
  calls.push({ kind, error: error instanceof Error ? error.message : String(error) });
  render("guest-calls", calls);
};

setTimeout(() => {
  frameSDK
    .initialize(expectedOrigin)
    .then(() => {
      setStatus("ready");
      render("guest-props", describeProps());

      frameSDK.watch(() => render("guest-props", describeProps()));
      frameSDK.watch(["theme", "count", "greeting"], (changes) => {
        for (const [key, [newValue, oldValue]] of Object.entries(changes)) {
          watchLog.push({ key, oldValue: describe(oldValue), newValue: describe(newValue) });
        }
        render("guest-watch", watchLog);
        render("guest-props", describeProps());
      });

      frameSDK.on("from-host", (data) => {
        events.push({ name: "from-host", data: describe(data) });
        render("guest-events", events);
      });
      frameSDK.on("with-callback", (data) => {
        events.push({ name: "with-callback", data: describe(data) });
        render("guest-events", events);
        const callback = (data as { callback?: unknown } | null)?.callback;
        if (typeof callback === "function") {
          void (callback as (v: string) => Promise<unknown>)("from-guest")
            .then((result) => {
              callbackResults.push(describe(result));
              render("guest-callback-results", callbackResults);
            })
            .catch((error: Error) => {
              callbackResults.push({ error: error.message });
              render("guest-callback-results", callbackResults);
            });
        }
      });
      frameSDK.on("buffer-event", (data) => {
        events.push({ name: "buffer-event", data: describe(data) });
        render("guest-events", events);
      });
      frameSDK.on("rich-event", (data) => {
        events.push({ name: "rich-event", data: describe(data) });
        render("guest-events", events);
      });
      frameSDK.on("map-callback", (data) => {
        events.push({ name: "map-callback", data: describe(data) });
        render("guest-events", events);
        const callback = (data as { callback?: Map<string, unknown> } | null)?.callback?.get("cb");
        if (typeof callback === "function") {
          void (callback as (v: string) => Promise<unknown>)("from-guest")
            .then((result) => {
              callbackResults.push(describe(result));
              render("guest-callback-results", callbackResults);
            })
            .catch((error: Error) => {
              callbackResults.push({ error: error.message });
              render("guest-callback-results", callbackResults);
            });
        }
      });

      unregisterEcho = frameSDK.register("echo", async (value: unknown) => value);
      frameSDK.register({
        greet: async (name: unknown) => `hello ${String(name)}`,
        fail: async () => {
          throw new Error("guest boom");
        },
        never: () => new Promise(() => undefined),
        slow: async () => {
          await new Promise((done) => setTimeout(done, 250));
          return "slow-done";
        },
        fast: async () => "fast-done",
      });
    })
    .catch((error: Error) => {
      setStatus(`error: ${error.message}`);
    });
}, delay);

$("#emit-hello").addEventListener("click", () => {
  frameSDK.emit("hello", { hello: "world" });
});
$("#emit-callback").addEventListener("click", () => {
  frameSDK.emit("from-guest", {
    callback: async (value: string) => `guest-saw:${value}`,
  });
});
$("#emit-buffer").addEventListener("click", () => {
  frameSDK.emit("buffer", new Uint8Array([5, 6, 7]).buffer);
});
$("#call-on-save").addEventListener("click", () => {
  void (frameSDK.props.onSave as (payload: unknown) => Promise<unknown>)({ from: "guest" })
    .then((result) => recordCall("onSave", result))
    .catch((error) => recordError("onSave", error));
});
$("#call-host-echo").addEventListener("click", () => {
  void (frameSDK.props.hostEcho as (value: unknown) => Promise<unknown>)("guest")
    .then((result) => recordCall("hostEcho", result))
    .catch((error) => recordError("hostEcho", error));
});
$("#call-host-fail").addEventListener("click", () => {
  void (frameSDK.props.hostFail as () => Promise<unknown>)()
    .then((result) => recordCall("hostFail", result))
    .catch((error) => recordError("hostFail", error));
});
$("#unregister-echo").addEventListener("click", () => {
  unregisterEcho?.();
});
$("#reload").addEventListener("click", () => location.reload());
