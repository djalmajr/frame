// Vue host page: the <Frame> component from @zomme/frame-vue (its dist),
// a guest on another port, and the visible lists of what it received.

import { Frame } from "@zomme/frame-vue";
import { createApp, h, ref } from "vue";

const App = {
  setup() {
    const theme = ref("light");
    const user = ref({ name: "Ada", role: "admin" });
    const status = ref("loading");
    const mounted = ref(true);
    const src = ref("http://127.0.0.1:4322");
    const events = ref<unknown[]>([]);
    const calls = ref<unknown[]>([]);
    const errors = ref<unknown[]>([]);
    const frameElement = ref<HTMLElement | null>(null);
    const saveV1 = async (payload: unknown) => {
      calls.value = [...calls.value, { kind: "save", version: 1, payload }];
      return { ok: true, from: "host", version: 1 };
    };
    const saveV2 = async (payload: unknown) => {
      calls.value = [...calls.value, { kind: "save", version: 2, payload }];
      return { ok: true, from: "host", version: 2 };
    };
    const save = ref(saveV1);

    const callGuest = async () => {
      try {
        const value = await (
          frameElement.value as unknown as Record<string, (v: unknown) => Promise<unknown>>
        ).echo("hello");
        calls.value = [...calls.value, { kind: "echo", result: value }];
      } catch (error) {
        calls.value = [...calls.value, { kind: "echo", error: (error as Error).message }];
      }
    };

    const emitToGuest = () => {
      (frameElement.value as unknown as { emit: (n: string, d?: unknown) => void }).emit(
        "from-host",
        { hello: "world" },
      );
    };

    const includeUser = ref(true);
    const onFrame = (instance: unknown) => {
      const exposed = (instance as { elementRef?: HTMLElement | { value?: HTMLElement } } | null)
        ?.elementRef;
      const el =
        exposed && typeof exposed === "object" && "value" in exposed ? exposed.value : exposed;
      frameElement.value = (el as HTMLElement) ?? null;
    };

    return () =>
      h(
        "div",
        null,
        h("h1", null, "Frame Vue e2e host"),
        h("p", null, "Status: ", h("span", { "data-testid": "vue-status" }, status.value)),
        h(
          "button",
          {
            type: "button",
            onClick: () => {
              theme.value = "dark";
            },
          },
          "Change the theme to dark",
        ),
        h(
          "button",
          {
            type: "button",
            onClick: () => {
              user.value = { name: "Bob", role: "editor" };
              save.value = saveV2;
            },
          },
          "Change the user and the save function",
        ),
        h(
          "button",
          { type: "button", onClick: () => void callGuest() },
          "Call the guest echo function",
        ),
        h("button", { type: "button", onClick: emitToGuest }, "Emit an event to the guest"),
        h(
          "button",
          {
            type: "button",
            onClick: () => {
              includeUser.value = false;
            },
          },
          "Remove the user",
        ),
        h(
          "button",
          {
            type: "button",
            onClick: () => {
              mounted.value = false;
            },
          },
          "Unmount the frame",
        ),
        h(
          "button",
          {
            type: "button",
            onClick: () => {
              mounted.value = true;
            },
          },
          "Mount the frame again",
        ),
        h(
          "button",
          {
            type: "button",
            onClick: () => {
              src.value = "http://127.0.0.1:4322";
              status.value = "loading";
            },
          },
          "Load the guest again",
        ),
        h(
          "button",
          {
            type: "button",
            onClick: () => {
              src.value = "http://127.0.0.1:4322/no-such-page.html";
            },
          },
          "Load a missing page",
        ),
        mounted.value &&
          h(Frame, {
            ref: onFrame,
            src: src.value,
            pathname: "/vue-guest.html",
            theme: theme.value,
            count: 2,
            ...(includeUser.value ? { user: user.value } : {}),
            save: save.value,
            enabled: true,
            allow: "microphone",
            "api-url": "https://api.example.com",
            class: "vue-host-frame",
            id: "the-frame",
            style: "height: 260px",
            "data-kind": "host",
            "aria-label": "frame",
            onReady: () => {
              status.value = "ready";
            },
            onError: (event: CustomEvent) => {
              status.value = "error";
              errors.value = [...errors.value, event.detail];
            },
            onNavigate: (event: CustomEvent) => {
              events.value = [...events.value, { navigate: event.detail }];
            },
            onHello: (event: CustomEvent) => {
              events.value = [...events.value, event.detail];
            },
            onRouteChange: [
              (event: CustomEvent) => {
                events.value = [...events.value, { routeChange: event.detail }];
              },
              (event: CustomEvent) => {
                events.value = [...events.value, { routeChangeSecond: event.detail }];
              },
            ],
          }),
        h("h2", null, "Events from the guest"),
        h("pre", { "data-testid": "vue-events" }, JSON.stringify(events.value, null, 2)),
        h("h2", null, "Calls this page answered or made"),
        h("pre", { "data-testid": "vue-calls" }, JSON.stringify(calls.value, null, 2)),
        h("h2", null, "Errors"),
        h("pre", { "data-testid": "vue-errors" }, JSON.stringify(errors.value, null, 2)),
      );
  },
};

(window as unknown as Record<string, unknown>).__vueHost = {
  get element() {
    return document.querySelector("z-frame");
  },
};

createApp(App).mount("#root");
