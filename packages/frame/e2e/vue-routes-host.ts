// Vue routes host: the <Frame> component (compiled from source, see
// vue-host.ts), with the pathname under the host's control and every
// navigate event shown in order.

import { createApp, h, ref } from "vue";
import Frame from "../.e2e/vue/Frame";

const App = {
  setup() {
    const pathname = ref("/vue-routes-guest.html");
    const status = ref("loading");
    const mounted = ref(true);
    const navigations = ref<unknown[]>([]);

    const setPathname = (path: string) => {
      pathname.value = path;
    };

    return () =>
      h(
        "div",
        null,
        h("h1", null, "Frame Vue routes e2e host"),
        h("p", null, "Status: ", h("span", { "data-testid": "vue-routes-status" }, status.value)),
        h(
          "p",
          null,
          "Pathname: ",
          h("span", { "data-testid": "vue-routes-pathname" }, pathname.value),
        ),
        h("button", { type: "button", onClick: () => setPathname("/about") }, "Go to /about"),
        h("button", { type: "button", onClick: () => setPathname("/settings") }, "Go to /settings"),
        h("button", { type: "button", onClick: () => setPathname("/blocked") }, "Go to /blocked"),
        h("button", { type: "button", onClick: () => setPathname("/refused") }, "Go to /refused"),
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
        mounted.value &&
          h(Frame, {
            src: "http://127.0.0.1:4322",
            pathname: pathname.value,
            onReady: () => {
              status.value = "ready";
            },
            onError: () => {
              status.value = "error";
            },
            onNavigate: (event: CustomEvent) => {
              const detail = event.detail as { path?: string };
              navigations.value = [...navigations.value, detail];
              // The host sends the path back, as a real shell would.
              if (detail.path) setPathname(detail.path);
            },
          }),
        h("h2", null, "Navigate events from the guest"),
        h(
          "pre",
          { "data-testid": "vue-routes-navigations" },
          JSON.stringify(navigations.value, null, 2),
        ),
      );
  },
};

(window as unknown as Record<string, unknown>).__vueRoutesHost = {
  setPathname: (path: string) => {
    const el = document.querySelector("z-frame");
    if (el) el.setAttribute("pathname", path);
  },
  get pathname() {
    return document.querySelector("z-frame")?.getAttribute("pathname");
  },
  get navigations() {
    return document.querySelector('[data-testid="vue-routes-navigations"]')?.textContent;
  },
};

createApp(App).mount("#root");
