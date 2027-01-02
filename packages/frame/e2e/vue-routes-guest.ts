// Vue routes guest: a real vue-router, synced with setupRouterSync from
// @zomme/frame-vue (its dist) and useFrameSDK for the status.
import { setupRouterSync, useFrameSDK } from "@zomme/frame-vue";
import { createApp, h } from "vue";
import { createRouter, createWebHistory, RouterView } from "vue-router";

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/vue-routes-guest.html", component: { template: "<p>home</p>" } },
    { path: "/about", component: { template: "<p>about</p>" } },
    { path: "/settings", component: { template: "<p>settings</p>" } },
    { path: "/blocked", component: { template: "<p>blocked</p>" } },
    { path: "/refused", component: { template: "<p>refused</p>" } },
    { path: "/:pathMatch(.*)*", component: { template: "<p>not found</p>" } },
  ],
});

router.beforeEach((to, _from, next) => {
  if (to.path === "/blocked") {
    next("/about");
    return;
  }
  if (to.path === "/refused") {
    next(false);
    return;
  }
  next();
});

setupRouterSync(router);

const App = {
  setup() {
    const { isReady, sdkAvailable } = useFrameSDK();

    return () =>
      h(
        "div",
        null,
        h("h1", null, "Frame Vue routes e2e guest"),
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
          "p",
          null,
          "Path: ",
          h("span", { "data-testid": "guest-path" }, router.currentRoute.value.path),
        ),
        h(
          "button",
          { type: "button", onClick: () => void router.push("/about") },
          "Navigate to /about",
        ),
        h(
          "button",
          { type: "button", onClick: () => void router.push("/settings") },
          "Navigate to /settings",
        ),
        h("button", { type: "button", onClick: () => window.history.back() }, "Go back"),
        h("button", { type: "button", onClick: () => window.history.forward() }, "Go forward"),
        h(RouterView),
      );
  },
};

const app = createApp(App);
app.use(router);
app.mount("#root");
