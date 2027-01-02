// Solid guest page: createFrameSDK from @zomme/frame-solid, inside the iframe.
import { createFrameSDK } from "@zomme/frame-solid";
import { createEffect } from "solid-js";
import { render } from "solid-js/web";

function Guest() {
  const sdk = createFrameSDK<Record<string, unknown>>();
  const events: unknown[] = [];
  const calls: unknown[] = [];
  const statusEl = document.createElement("span");
  statusEl.dataset.testid = "guest-status";
  const propsEl = document.createElement("pre");
  propsEl.dataset.testid = "guest-props";
  const eventsEl = document.createElement("pre");
  eventsEl.dataset.testid = "guest-events";
  const callsEl = document.createElement("pre");
  callsEl.dataset.testid = "guest-calls";

  createEffect(() => {
    statusEl.textContent = sdk.isReady() && sdk.sdkAvailable() ? "ready" : "initializing";
    propsEl.textContent = JSON.stringify(
      { theme: sdk.props.theme, count: sdk.props.count },
      null,
      2,
    );
  });
  createEffect(() => {
    if (!sdk.sdkAvailable()) return;
    sdk.register("echo", async (value: unknown) => value);
    const dispose = sdk.on("from-host", (data) => {
      events.push(data);
      eventsEl.textContent = JSON.stringify(events, null, 2);
    });
    return dispose;
  });

  const emitButton = document.createElement("button");
  emitButton.type = "button";
  emitButton.dataset.testid = "emit-hello";
  emitButton.textContent = "Emit a hello event to the host";
  emitButton.addEventListener("click", () => sdk.emit("hello", { hello: "world" }));

  const callButton = document.createElement("button");
  callButton.type = "button";
  callButton.dataset.testid = "call-save";
  callButton.textContent = "Call the host save function";
  callButton.addEventListener("click", () => {
    void (sdk.props.save as (payload: unknown) => Promise<unknown>)({ from: "guest" })
      .then((result) => {
        calls.push({ kind: "save", result });
        callsEl.textContent = JSON.stringify(calls, null, 2);
      })
      .catch((error: Error) => {
        calls.push({ kind: "save", error: error.message });
        callsEl.textContent = JSON.stringify(calls, null, 2);
      });
  });

  const title = document.createElement("h1");
  title.textContent = "Frame Solid e2e guest";
  const statusLine = document.createElement("p");
  statusLine.textContent = "Status: ";
  statusLine.append(statusEl);
  const propsTitle = document.createElement("h2");
  propsTitle.textContent = "Props received from the host";
  const eventsTitle = document.createElement("h2");
  eventsTitle.textContent = "Events received from the host";
  const callsTitle = document.createElement("h2");
  callsTitle.textContent = "Calls this page made to the host";
  const root = document.createElement("div");
  root.append(
    title,
    statusLine,
    emitButton,
    callButton,
    propsTitle,
    propsEl,
    eventsTitle,
    eventsEl,
    callsTitle,
    callsEl,
  );
  return root;
}

render(Guest, document.getElementById("root") as HTMLElement);
