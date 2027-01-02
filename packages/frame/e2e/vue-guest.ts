// Vue guest page: useFrameSDK from @zomme/frame-vue (its dist), inside
// the iframe. Everything visible on the page is what the tests assert on.
import { frameSDK, useFrameSDK } from "@zomme/frame-vue";
import { createApp, h, onUnmounted, ref, watch } from "vue";

// window.name survives a reload of the same browsing context, so it
// counts how many times this guest document loaded.
window.name = String(Number(window.name || "0") + 1);
const loads = window.name;

const Guest = {
  setup() {
    const { emit, isReady, on, props, sdkAvailable } = useFrameSDK<Record<string, unknown>>();
    const events = ref<unknown[]>([]);
    const calls = ref<unknown[]>([]);

    watch(
      sdkAvailable,
      (available) => {
        if (!available) return;
        frameSDK.register("echo", async (value: unknown) => value);
      },
      { immediate: true },
    );

    const stopFromHost = on("from-host", (data) => {
      events.value = [...events.value, data];
    });
    onUnmounted(() => stopFromHost());

    const callSave = async () => {
      try {
        const result = await (props.value.save as (payload: unknown) => Promise<unknown>)({
          from: "guest",
        });
        calls.value = [...calls.value, { kind: "save", result }];
      } catch (error) {
        calls.value = [...calls.value, { kind: "save", error: (error as Error).message }];
      }
    };

    return () =>
      h(
        "div",
        null,
        h("h1", null, "Frame Vue e2e guest"),
        h(
          "p",
          null,
          "Status: ",
          h(
            "span",
            { "data-testid": "guest-status" },
            isReady.value && sdkAvailable.value ? "ready" : "initializing",
          ),
        ),
        h(
          "button",
          { type: "button", onClick: () => emit("hello", { hello: "world" }) },
          "Emit a hello event to the host",
        ),
        h(
          "button",
          { type: "button", onClick: () => void callSave() },
          "Call the host save function",
        ),
        h(
          "button",
          {
            type: "button",
            onClick: () => emit("navigate", { path: "/next", replace: false, state: {} }),
          },
          "Navigate to /next",
        ),
        h(
          "button",
          {
            type: "button",
            onClick: () => emit("route-change", { route: "home" }),
          },
          "Emit a route-change event",
        ),
        h("p", null, "Loads: ", h("span", { "data-testid": "guest-loads" }, loads)),
        h("h2", null, "Props received from the host"),
        h(
          "pre",
          { "data-testid": "guest-props" },
          JSON.stringify(
            {
              theme: props.value.theme,
              count: props.value.count,
              user: props.value.user,
              save: typeof props.value.save,
              pathname: props.value.pathname,
              enabled: props.value.enabled,
              apiUrl: props.value.apiUrl,
              allow: props.value.allow,
              keys: Object.keys(props.value).sort(),
            },
            null,
            2,
          ),
        ),
        h("h2", null, "Events received from the host"),
        h("pre", { "data-testid": "guest-events" }, JSON.stringify(events.value, null, 2)),
        h("h2", null, "Calls this page made to the host"),
        h("pre", { "data-testid": "guest-calls" }, JSON.stringify(calls.value, null, 2)),
      );
  },
};

createApp(Guest).mount("#root");
