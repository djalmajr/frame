// Unit tests for setupRouterSync with a real vue-router on memory
// history. The guards decide when a navigation ends, so the cases the
// browser cannot do reliably are decided here.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { frameSDK } from "@zomme/frame/sdk";
import { createApp, h } from "vue";
import { createMemoryHistory, createRouter, RouterView } from "vue-router";
import { setupRouterSync } from "../src/setupRouterSync";

type WatchHandler = (changes: Record<string, unknown>) => void;

const deferred = () => {
  let resolve!: (value: boolean) => void;
  const promise = new Promise<boolean>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

let captured: WatchHandler | undefined;
let unsubscribed = false;
let emitted: { name: string; data?: unknown }[] = [];
let deferredGuards = new Map<string, ReturnType<typeof deferred>>();

const originalWatch = frameSDK.watch.bind(frameSDK);
const originalEmit = frameSDK.emit.bind(frameSDK);
const originalProps = frameSDK.props;

const sendPathname = (path: string) => {
  captured?.({ pathname: [path, undefined] });
};

const settle = async () => {
  for (let i = 0; i < 8; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

const makeRouter = () =>
  createRouter({
    history: createMemoryHistory(),
    routes: [
      "/",
      "/about",
      "/settings",
      "/blocked",
      "/refused",
      "/slow",
      "/first",
      "/second",
      "/person",
    ].map((path) => ({ path, component: { render: () => h("p") } })),
  });

// The initial navigation only runs once the router is installed.
const startApp = (router: ReturnType<typeof makeRouter>) => {
  const host = document.createElement("div");
  document.body.append(host);
  const app = createApp({ render: () => h(RouterView) });
  app.use(router);
  app.mount(host);
  return app;
};

const installGuard = (router: ReturnType<typeof makeRouter>) => {
  router.beforeEach((to) => {
    const pending = deferredGuards.get(to.path);
    if (pending) return pending.promise;
    if (to.path === "/refused") return false;
    if (to.path === "/blocked") return "/about";
    return true;
  });
};

beforeEach(() => {
  captured = undefined;
  unsubscribed = false;
  emitted = [];
  deferredGuards = new Map();
  (frameSDK as unknown as Record<string, unknown>).watch = (handler: WatchHandler) => {
    captured = handler;
    return () => {
      unsubscribed = true;
      captured = undefined;
    };
  };
  (frameSDK as unknown as Record<string, unknown>).emit = (name: string, data?: unknown) => {
    emitted.push({ name, data });
  };
  (frameSDK as unknown as Record<string, unknown>).props = {};
});

afterEach(() => {
  (frameSDK as unknown as Record<string, unknown>).watch = originalWatch;
  (frameSDK as unknown as Record<string, unknown>).emit = originalEmit;
  (frameSDK as unknown as Record<string, unknown>).props = originalProps;
});

describe("setupRouterSync", () => {
  test("the initial navigation tells nothing", async () => {
    const router = makeRouter();
    installGuard(router);
    setupRouterSync(router);
    startApp(router);
    await router.isReady();
    expect(emitted).toEqual([]);
  });

  test("a person navigation is told once", async () => {
    const router = makeRouter();
    installGuard(router);
    setupRouterSync(router);
    startApp(router);
    await router.isReady();
    await router.push("/about");
    expect(emitted).toEqual([
      { name: "navigate", data: { path: "/about", replace: false, state: {} } },
    ]);
  });

  test("(a) two host paths in a row, the first cancelled: neither is told back", async () => {
    const router = makeRouter();
    installGuard(router);
    const first = deferred();
    deferredGuards.set("/first", first);
    setupRouterSync(router);
    startApp(router);
    await router.isReady();
    sendPathname("/first");
    sendPathname("/second");
    first.resolve(true);
    await settle();
    expect(router.currentRoute.value.path).toBe("/second");
    expect(emitted).toEqual([]);
    await router.push("/settings");
    expect(emitted).toEqual([
      { name: "navigate", data: { path: "/settings", replace: false, state: {} } },
    ]);
  });

  test("(b) a person navigation that ends while the host navigation is pending is told", async () => {
    const router = makeRouter();
    installGuard(router);
    const slow = deferred();
    deferredGuards.set("/slow", slow);
    setupRouterSync(router);
    startApp(router);
    await router.isReady();
    sendPathname("/slow");
    await router.push("/person").catch(() => undefined);
    slow.resolve(true);
    await settle();
    expect(router.currentRoute.value.path).toBe("/person");
    expect(emitted).toEqual([
      { name: "navigate", data: { path: "/person", replace: false, state: {} } },
    ]);
  });

  test("(c) a person navigation a guard refuses is not told, and the page did not move", async () => {
    const router = makeRouter();
    installGuard(router);
    setupRouterSync(router);
    startApp(router);
    await router.isReady();
    await router.push("/refused").catch(() => undefined);
    expect(router.currentRoute.value.path).toBe("/");
    expect(emitted).toEqual([]);
    await router.push("/settings");
    expect(emitted).toEqual([
      { name: "navigate", data: { path: "/settings", replace: false, state: {} } },
    ]);
  });

  test("a host path the router redirects to is not told back", async () => {
    const router = makeRouter();
    installGuard(router);
    setupRouterSync(router);
    startApp(router);
    await router.isReady();
    sendPathname("/blocked");
    await settle();
    expect(router.currentRoute.value.path).toBe("/about");
    expect(emitted).toEqual([]);
    await router.push("/settings");
    expect(emitted).toEqual([
      { name: "navigate", data: { path: "/settings", replace: false, state: {} } },
    ]);
  });

  test("a host path the router refuses settles, and the next person navigation is told", async () => {
    const router = makeRouter();
    installGuard(router);
    setupRouterSync(router);
    startApp(router);
    await router.isReady();
    sendPathname("/refused");
    await settle();
    expect(router.currentRoute.value.path).toBe("/");
    expect(emitted).toEqual([]);
    await router.push("/settings");
    expect(emitted).toEqual([
      { name: "navigate", data: { path: "/settings", replace: false, state: {} } },
    ]);
  });

  test("cleanup unsubscribes from the SDK and from the router", async () => {
    const router = makeRouter();
    installGuard(router);
    const cleanup = setupRouterSync(router);
    startApp(router);
    await router.isReady();
    cleanup();
    expect(unsubscribed).toBe(true);
    sendPathname("/settings");
    await router.push("/about");
    expect(emitted).toEqual([]);
  });
});
