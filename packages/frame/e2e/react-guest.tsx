// React guest page: useFrameSDK from @zomme/frame-react, inside the iframe.
import { frameSDK, useFrameSDK } from "@zomme/frame-react";
import { createElement as h, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

// Measurement fixture for the e2e of a host function called with a
// synthetic event: how many functions serializing that event registers.
(window as unknown as Record<string, unknown>).__TEST_ENV__ = true;
(window as unknown as Record<string, unknown>).__guestRegistrySize = () =>
  (frameSDK as unknown as { __functionManager?: { __functionRegistry?: Map<unknown, unknown> } })
    .__functionManager?.__functionRegistry?.size ?? -1;

function Guest() {
  const { emit, isReady, on, props, sdkAvailable } = useFrameSDK<Record<string, unknown>>();
  const [events, setEvents] = useState<unknown[]>([]);
  const [calls, setCalls] = useState<unknown[]>([]);

  useEffect(() => {
    if (!sdkAvailable) return;
    frameSDK.register("echo", async (value: unknown) => value);
  }, [sdkAvailable]);

  useEffect(() => {
    // Fixture readout: the registry size after a call, without a rerender.
    const update = () => {
      const el = document.querySelector('[data-testid="guest-registry"]');
      if (el) {
        el.textContent = `registry: ${
          (
            frameSDK as unknown as {
              __functionManager?: { __functionRegistry?: Map<unknown, unknown> };
            }
          ).__functionManager?.__functionRegistry?.size ?? -1
        }`;
      }
    };
    const timer = setInterval(update, 100);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    return on("from-host", (data) => setEvents((previous) => [...previous, data]));
  }, [on]);

  const callSave = async () => {
    try {
      const result = await (props.save as (payload: unknown) => Promise<unknown>)({
        from: "guest",
      });
      setCalls((previous) => [...previous, { kind: "save", result }]);
    } catch (error) {
      setCalls((previous) => [...previous, { kind: "save", error: (error as Error).message }]);
    }
  };

  return h(
    "div",
    null,
    h("h1", null, "Frame React e2e guest"),
    h(
      "p",
      null,
      `Status: `,
      h(
        "span",
        { "data-testid": "guest-status" },
        isReady && sdkAvailable ? "ready" : "initializing",
      ),
    ),
    h(
      "button",
      {
        type: "button",
        "data-testid": "emit-hello",
        onClick: () => emit("hello", { hello: "world" }),
      },
      "Emit a hello event to the host",
    ),
    h(
      "button",
      { type: "button", "data-testid": "call-save", onClick: () => void callSave() },
      "Call the host save function",
    ),
    h(
      "button",
      {
        type: "button",
        "data-testid": "save-direct",
        onClick: props.save as (event: unknown) => Promise<unknown>,
      },
      "Call save with the click event",
    ),
    h(
      "p",
      { "data-testid": "guest-registry" },
      `registry: ${
        (
          frameSDK as unknown as {
            __functionManager?: { __functionRegistry?: Map<unknown, unknown> };
          }
        ).__functionManager?.__functionRegistry?.size ?? -1
      }`,
    ),
    h("h2", null, "Props received from the host"),
    h(
      "pre",
      { "data-testid": "guest-props" },
      JSON.stringify({ theme: props.theme, count: props.count }, null, 2),
    ),
    h("h2", null, "Events received from the host"),
    h("pre", { "data-testid": "guest-events" }, JSON.stringify(events, null, 2)),
    h("h2", null, "Calls this page made to the host"),
    h("pre", { "data-testid": "guest-calls" }, JSON.stringify(calls, null, 2)),
  );
}

createRoot(document.getElementById("root") as HTMLElement).render(h(Guest));
