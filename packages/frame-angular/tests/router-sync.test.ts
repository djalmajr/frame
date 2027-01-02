// Unit tests for setupRouterSync with a real Angular Router in happy-dom.
// The guards decide when a navigation ends, so the cases the browser
// cannot do reliably are decided here.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import "@angular/compiler";
import { Component, inject, provideZonelessChangeDetection } from "@angular/core";
import { bootstrapApplication } from "@angular/platform-browser";
import {
  type CanActivateFn,
  provideRouter,
  Router,
  type Routes,
  withHashLocation,
} from "@angular/router";
import { frameSDK } from "@zomme/frame/sdk";
import { setupRouterSync } from "../src/setup-router-sync";

@Component({
  selector: "router-sync-root",
  standalone: true,
  template: "<p>router-sync</p>",
})
class RootComponent {}

type WatchHandler = (changes: Record<string, unknown>) => void;
type EventHandler = (data: unknown) => void;

const deferred = () => {
  let resolve!: (value: boolean) => void;
  const promise = new Promise<boolean>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

let capturedWatch: WatchHandler | undefined;
let capturedOn = new Map<string, EventHandler>();
let unwatchCalled = false;
let emitted: { name: string; data?: unknown }[] = [];
let deferredGuards = new Map<string, ReturnType<typeof deferred>>();
let entered: string[] = [];

const originalWatch = frameSDK.watch.bind(frameSDK);
const originalEmit = frameSDK.emit.bind(frameSDK);
const originalOn = frameSDK.on.bind(frameSDK);
const originalOff = frameSDK.off.bind(frameSDK);
const originalProps = frameSDK.props;

const sendPathname = (path: string) => {
  capturedWatch?.({ pathname: [path, undefined] });
};

const sendRouteChange = (data: unknown) => {
  capturedOn.get("route-change")?.(data);
};

const settle = async () => {
  for (let i = 0; i < 10; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

const guard: CanActivateFn = (_to, state) => {
  const path = state.url.split(/[?#]/)[0];
  entered.push(path);
  const pending = deferredGuards.get(path);
  if (pending) return pending.promise;
  if (path === "/refused") return false;
  if (path === "/old") return inject(Router).createUrlTree(["/blocked"]);
  if (path === "/blocked") {
    const router = inject(Router);
    return router.createUrlTree(["/about"]);
  }
  return true;
};

const makeRoutes = (): Routes =>
  [
    "/",
    "/old",
    "/about",
    "/settings",
    "/blocked",
    "/refused",
    "/slow",
    "/first",
    "/second",
    "/person",
  ].map((path) => ({
    path: path.replace(/^\//, ""),
    component: RootComponent,
    canActivate: [guard],
  }));

let refs: { destroy: () => void }[] = [];
let hosts: HTMLElement[] = [];

const startApp = async () => {
  const host = document.createElement("router-sync-root");
  document.body.append(host);
  hosts.push(host);
  const ref = await bootstrapApplication(RootComponent, {
    providers: [provideZonelessChangeDetection(), provideRouter(makeRoutes(), withHashLocation())],
  });
  refs.push(ref);
  return ref.injector.get(Router);
};

beforeEach(() => {
  capturedWatch = undefined;
  capturedOn = new Map();
  unwatchCalled = false;
  emitted = [];
  deferredGuards = new Map();
  entered = [];
  (frameSDK as unknown as Record<string, unknown>).watch = (handler: WatchHandler) => {
    capturedWatch = handler;
    return () => {
      unwatchCalled = true;
      capturedWatch = undefined;
    };
  };
  (frameSDK as unknown as Record<string, unknown>).emit = (name: string, data?: unknown) => {
    emitted.push({ name, data });
  };
  (frameSDK as unknown as Record<string, unknown>).on = (name: string, handler: EventHandler) => {
    capturedOn.set(name, handler);
    return () => {
      capturedOn.delete(name);
    };
  };
  (frameSDK as unknown as Record<string, unknown>).off = (name: string, handler: EventHandler) => {
    if (capturedOn.get(name) === handler) capturedOn.delete(name);
  };
  (frameSDK as unknown as Record<string, unknown>).props = {};
});

afterEach(() => {
  try {
    window.location.hash = "";
  } catch {
    // happy-dom may refuse; the next test resets its own state.
  }
  for (const ref of refs) ref.destroy();
  refs = [];
  for (const host of hosts) host.remove();
  hosts = [];
  (frameSDK as unknown as Record<string, unknown>).watch = originalWatch;
  (frameSDK as unknown as Record<string, unknown>).emit = originalEmit;
  (frameSDK as unknown as Record<string, unknown>).on = originalOn;
  (frameSDK as unknown as Record<string, unknown>).off = originalOff;
  (frameSDK as unknown as Record<string, unknown>).props = originalProps;
});

const told = (path: string) => ({
  name: "navigate",
  data: { path, replace: false, state: {} },
});

describe("setupRouterSync", () => {
  test("setup before the initial navigation tells nothing for it", async () => {
    // A root component that sets up the sync in its constructor sees the
    // initial NavigationEnd (id 1) before any person navigation.
    @Component({
      selector: "router-sync-ctor-root",
      standalone: true,
      template: "<p>ctor</p>",
    })
    class CtorRootComponent {
      constructor() {
        const router = inject(Router);
        (window as unknown as Record<string, unknown>).__ctorCleanup = setupRouterSync(router);
      }
    }
    const host = document.createElement("router-sync-ctor-root");
    document.body.append(host);
    hosts.push(host);
    const ref = await bootstrapApplication(CtorRootComponent, {
      providers: [
        provideZonelessChangeDetection(),
        provideRouter(makeRoutes(), withHashLocation()),
      ],
    });
    refs.push(ref);
    await settle();
    expect(emitted).toEqual([]);
    const router = ref.injector.get(Router);
    await router.navigateByUrl("/about");
    expect(emitted).toEqual([told("/about")]);
    (window as unknown as Record<string, unknown>).__ctorCleanup?.();
  });

  test("a first navigation that a guard sends elsewhere tells nothing, and the next one of the person is told", async () => {
    @Component({
      selector: "router-sync-guarded-root",
      standalone: true,
      template: "<p>guarded</p>",
    })
    class GuardedRootComponent {
      constructor() {
        setupRouterSync(inject(Router));
      }
    }
    window.location.hash = "#/blocked";
    const host = document.createElement("router-sync-guarded-root");
    document.body.append(host);
    hosts.push(host);
    const ref = await bootstrapApplication(GuardedRootComponent, {
      providers: [
        provideZonelessChangeDetection(),
        provideRouter(makeRoutes(), withHashLocation()),
      ],
    });
    refs.push(ref);
    await settle();
    const router = ref.injector.get(Router);
    expect(router.url).toBe("/about");
    expect(emitted).toEqual([]);
    await router.navigateByUrl("/settings");
    expect(emitted).toEqual([told("/settings")]);
  });

  test("the initial navigation tells nothing, and a person navigation is told once", async () => {
    const router = await startApp();
    const cleanup = setupRouterSync(router);
    await settle();
    expect(emitted).toEqual([]);
    await router.navigateByUrl("/about");
    expect(emitted).toEqual([told("/about")]);
    cleanup();
  });

  test("a pathname the host sends is followed, and not told back", async () => {
    const router = await startApp();
    const cleanup = setupRouterSync(router);
    sendPathname("/settings");
    await settle();
    expect(router.url).toBe("/settings");
    expect(emitted).toEqual([]);
    cleanup();
  });

  test("a pathname already in props when setup runs is followed", async () => {
    const router = await startApp();
    (frameSDK as unknown as Record<string, unknown>).props = { pathname: "/about" };
    const cleanup = setupRouterSync(router);
    await settle();
    expect(router.url).toBe("/about");
    expect(emitted).toEqual([]);
    cleanup();
  });

  test("an empty or non-string pathname is ignored", async () => {
    const router = await startApp();
    const cleanup = setupRouterSync(router);
    sendPathname("");
    capturedWatch?.({ pathname: [42, undefined] });
    await settle();
    expect(router.url).toBe("/");
    expect(emitted).toEqual([]);
    cleanup();
  });

  test("a person navigation is told with the query of urlAfterRedirects", async () => {
    const router = await startApp();
    const cleanup = setupRouterSync(router);
    await router.navigateByUrl("/about?tab=1");
    expect(emitted).toEqual([told("/about?tab=1")]);
    cleanup();
  });

  test("the host sends back the path of the person, and the query of the page stays", async () => {
    const router = await startApp();
    const cleanup = setupRouterSync(router);
    await router.navigateByUrl("/about?tab=1");
    expect(emitted).toEqual([told("/about?tab=1")]);
    sendPathname("/about");
    await settle();
    expect(router.url).toBe("/about?tab=1");
    expect(emitted).toEqual([told("/about?tab=1")]);
    cleanup();
  });

  test("the host sends a different path only: the page goes there without the query", async () => {
    const router = await startApp();
    const cleanup = setupRouterSync(router);
    await router.navigateByUrl("/about?tab=1");
    expect(emitted).toEqual([told("/about?tab=1")]);
    sendPathname("/settings");
    await settle();
    expect(router.url).toBe("/settings");
    expect(emitted).toEqual([told("/about?tab=1")]);
    cleanup();
  });

  test("a host path with a query and a hash is followed, and not told back", async () => {
    const router = await startApp();
    const cleanup = setupRouterSync(router);
    sendPathname("/about?tab=1#top");
    await settle();
    expect(router.url).toBe("/about?tab=1#top");
    sendPathname("/about?tab=2");
    await settle();
    expect(router.url).toBe("/about?tab=2");
    expect(emitted).toEqual([]);
    await router.navigateByUrl("/settings");
    expect(emitted).toEqual([told("/settings")]);
    cleanup();
  });

  test("(a) two host paths in a row, the first cancelled: neither is told back", async () => {
    const router = await startApp();
    const cleanup = setupRouterSync(router);
    const first = deferred();
    deferredGuards.set("/first", first);
    sendPathname("/first");
    sendPathname("/second");
    first.resolve(true);
    await settle();
    expect(router.url).toBe("/second");
    expect(emitted).toEqual([]);
    await router.navigateByUrl("/settings");
    expect(emitted).toEqual([told("/settings")]);
    cleanup();
  });

  test("(b) a person navigation that ends while the host navigation is pending is told", async () => {
    const router = await startApp();
    const cleanup = setupRouterSync(router);
    const slow = deferred();
    deferredGuards.set("/slow", slow);
    sendPathname("/slow");
    await settle();
    expect(entered).toContain("/slow");
    await router.navigateByUrl("/person").catch(() => undefined);
    slow.resolve(true);
    await settle();
    expect(router.url).toBe("/person");
    expect(emitted).toEqual([told("/person")]);
    cleanup();
  });

  test("(c) a person navigation a guard refuses is not told, and the page did not move", async () => {
    const router = await startApp();
    const cleanup = setupRouterSync(router);
    await router.navigateByUrl("/refused").catch(() => undefined);
    expect(router.url).toBe("/");
    expect(emitted).toEqual([]);
    await router.navigateByUrl("/settings");
    expect(emitted).toEqual([told("/settings")]);
    cleanup();
  });

  test("a host path the router redirects to is not told back", async () => {
    const router = await startApp();
    const cleanup = setupRouterSync(router);
    sendPathname("/blocked");
    await settle();
    expect(router.url).toBe("/about");
    expect(emitted).toEqual([]);
    await router.navigateByUrl("/settings");
    expect(emitted).toEqual([told("/settings")]);
    cleanup();
  });

  test("a host path that two guards send elsewhere is not told back", async () => {
    const router = await startApp();
    setupRouterSync(router);
    await settle();
    sendPathname("/old");
    await settle();
    expect(entered.slice(-3)).toEqual(["/old", "/blocked", "/about"]);
    expect(router.url).toBe("/about");
    expect(emitted).toEqual([]);
    await router.navigateByUrl("/settings");
    expect(emitted).toEqual([told("/settings")]);
  });

  test("connected when the page is open: to come back to where it was is told once, and to stay is not", async () => {
    const router = await startApp();
    await settle();
    await router.navigateByUrl("/about");
    setupRouterSync(router);
    await router.navigateByUrl("/about", { onSameUrlNavigation: "reload" });
    expect(emitted).toEqual([]);
    await router.navigateByUrl("/settings");
    await router.navigateByUrl("/about");
    expect(emitted).toEqual([told("/settings"), told("/about")]);
  });

  test("a host path the router refuses settles, and the next person navigation is told", async () => {
    const router = await startApp();
    const cleanup = setupRouterSync(router);
    sendPathname("/refused");
    await settle();
    expect(router.url).toBe("/");
    expect(emitted).toEqual([]);
    await router.navigateByUrl("/settings");
    expect(emitted).toEqual([told("/settings")]);
    cleanup();
  });

  test("route-change still works, and is not told back", async () => {
    const router = await startApp();
    const cleanup = setupRouterSync(router);
    sendRouteChange({ path: "/settings" });
    await settle();
    expect(router.url).toBe("/settings");
    expect(emitted).toEqual([]);
    sendRouteChange({ path: "/about", replace: true });
    await settle();
    expect(router.url).toBe("/about");
    expect(emitted).toEqual([]);
    await router.navigateByUrl("/settings");
    expect(emitted).toEqual([told("/settings")]);
    cleanup();
  });

  test("a route-change without a path is ignored", async () => {
    const router = await startApp();
    const cleanup = setupRouterSync(router);
    sendRouteChange({});
    sendRouteChange(null);
    await settle();
    expect(router.url).toBe("/");
    expect(emitted).toEqual([]);
    cleanup();
  });

  test("cleanup unsubscribes from the SDK and from the router", async () => {
    const router = await startApp();
    const cleanup = setupRouterSync(router);
    cleanup();
    expect(unwatchCalled).toBe(true);
    expect(capturedOn.has("route-change")).toBe(false);
    sendPathname("/settings");
    await router.navigateByUrl("/about");
    await settle();
    expect(router.url).toBe("/about");
    expect(emitted).toEqual([]);
  });
});
