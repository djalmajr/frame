// Unit tests for the Angular services with a real injector in happy-dom.
// frameSDK is stubbed at its watch/emit/on/initialize edges; the props
// object is mutated in place, as the SDK does on PROPS_UPDATE.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import "@angular/compiler";
import { Component, computed, provideZonelessChangeDetection } from "@angular/core";
import { bootstrapApplication } from "@angular/platform-browser";
import { provideRouter, withHashLocation } from "@angular/router";
import { frameSDK } from "@zomme/frame/sdk";
import { FramePropsService } from "../src/frame-props.service";
import { FrameSDKService } from "../src/frame-sdk.service";
import { provideFrameSDK } from "../src/provide-frame-sdk";

@Component({
  selector: "services-root",
  standalone: true,
  template: "<p>services</p>",
})
class RootComponent {}

type WatchHandler = (changes: Record<string, unknown>) => void;

let watchHandlers: WatchHandler[] = [];
let onHandlers = new Map<string, (data: unknown) => void>();
let initializeImpl: () => Promise<void> = async () => {};

const originalWatch = frameSDK.watch.bind(frameSDK);
const originalEmit = frameSDK.emit.bind(frameSDK);
const originalOn = frameSDK.on.bind(frameSDK);
const originalInitialize = frameSDK.initialize.bind(frameSDK);
const originalProps = frameSDK.props;

let refs: { destroy: () => void }[] = [];
let hosts: HTMLElement[] = [];

const startApp = async (extraProviders: unknown[] = []) => {
  const host = document.createElement("services-root");
  document.body.append(host);
  hosts.push(host);
  const ref = await bootstrapApplication(RootComponent, {
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([{ path: "", component: RootComponent }], withHashLocation()),
      ...extraProviders,
    ],
  });
  refs.push(ref);
  return ref;
};

beforeEach(() => {
  watchHandlers = [];
  onHandlers = new Map();
  initializeImpl = async () => {};
  // As the SDK: with a list of names before the handler, or only the handler.
  (frameSDK as unknown as Record<string, unknown>).watch = (
    ...args: [WatchHandler] | [string[], WatchHandler]
  ) => {
    const handler = args[args.length - 1] as WatchHandler;
    watchHandlers.push(handler);
    return () => {
      watchHandlers = watchHandlers.filter((item) => item !== handler);
    };
  };
  (frameSDK as unknown as Record<string, unknown>).emit = () => {};
  (frameSDK as unknown as Record<string, unknown>).on = (
    name: string,
    handler: (data: unknown) => void,
  ) => {
    onHandlers.set(name, handler);
    return () => {
      onHandlers.delete(name);
    };
  };
  (frameSDK as unknown as Record<string, unknown>).initialize = () => initializeImpl();
  (frameSDK as unknown as Record<string, unknown>).props = { theme: "light", count: 1 };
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
  (frameSDK as unknown as Record<string, unknown>).initialize = originalInitialize;
  (frameSDK as unknown as Record<string, unknown>).props = originalProps;
});

const fireWatch = (changes: Record<string, unknown>) => {
  for (const handler of [...watchHandlers]) handler(changes);
};

describe("FramePropsService", () => {
  test("a computed() over asSignal() sees an in-place prop change", async () => {
    const ref = await startApp();
    const service = ref.injector.get(FramePropsService);
    const props = service.asSignal<Record<string, unknown>>();
    const theme = computed(() => props().theme as string);
    expect(theme()).toBe("light");
    const before = props();
    // The SDK mutates frameSDK.props in place on PROPS_UPDATE.
    (frameSDK.props as Record<string, unknown>).theme = "dark";
    fireWatch({ theme: ["dark", "light"] });
    expect(props()).not.toBe(before);
    expect(theme()).toBe("dark");
    expect(props().theme).toBe("dark");
  });
});

describe("FrameSDKService", () => {
  test("props$ and props change without subscribing to watch$ or watchProps$", async () => {
    const ref = await startApp();
    const service = ref.injector.get(FrameSDKService);
    const seen: unknown[] = [];
    service.props$.subscribe((value) => seen.push(value));
    expect(service.props.theme).toBeUndefined();
    // initialize() sets the first values from frameSDK.props.
    await service.initialize();
    expect(service.props.theme).toBe("light");
    // A copy, so what somebody kept does not change under them.
    expect(service.props).not.toBe(frameSDK.props);
    const count = watchHandlers.length;
    expect(count).toBeGreaterThan(0);
    (frameSDK.props as Record<string, unknown>).theme = "dark";
    (frameSDK.props as Record<string, unknown>).count = 2;
    fireWatch({ theme: ["dark", "light"], count: [2, 1] });
    expect(service.props).toEqual({ theme: "dark", count: 2 });
    expect(seen[seen.length - 1]).toEqual({ theme: "dark", count: 2 });
    expect(service.props).not.toBe(frameSDK.props);
  });

  test("one change is one value of props$, also while watch$ and watchProps$ have listeners", async () => {
    const ref = await startApp();
    const service = ref.injector.get(FrameSDKService);
    await service.initialize();
    const seen: unknown[] = [];
    const atChange: unknown[] = [];
    service.props$.subscribe((value) => seen.push(value.theme));
    const all = service.watch$().subscribe(() => atChange.push(service.props.theme));
    const some = service.watchProps$(["theme"]).subscribe(() => atChange.push(service.props.theme));
    (frameSDK.props as Record<string, unknown>).theme = "dark";
    fireWatch({ theme: ["dark", "light"] });
    expect(seen).toEqual(["light", "dark"]);
    expect(atChange[0]).toBe("dark");
    all.unsubscribe();
    some.unsubscribe();
  });
});

describe("provideFrameSDK", () => {
  test("onStandalone is called and routerSync is not set up when initialize fails", async () => {
    let standalone = 0;
    let ready = 0;
    initializeImpl = () => Promise.reject(new Error("no INIT"));
    await startApp([
      provideFrameSDK({
        routerSync: true,
        onStandalone: () => {
          standalone += 1;
        },
        onReady: () => {
          ready += 1;
        },
      }),
    ]);
    expect(standalone).toBe(1);
    expect(ready).toBe(0);
    expect(onHandlers.has("route-change")).toBe(false);
  });

  test("onReady is called and routerSync is set up when initialize succeeds", async () => {
    let standalone = 0;
    let ready = 0;
    initializeImpl = async () => {};
    await startApp([
      provideFrameSDK({
        routerSync: true,
        onStandalone: () => {
          standalone += 1;
        },
        onReady: () => {
          ready += 1;
        },
      }),
    ]);
    expect(ready).toBe(1);
    expect(standalone).toBe(0);
    expect(onHandlers.has("route-change")).toBe(true);
  });

  test("an onStandalone that throws is called once", async () => {
    let standalone = 0;
    initializeImpl = () => Promise.reject(new Error("no INIT"));
    const started = startApp([
      provideFrameSDK({
        onStandalone: () => {
          standalone += 1;
          throw new Error("of the application");
        },
      }),
    ]);
    await expect(started).rejects.toThrow("of the application");
    expect(standalone).toBe(1);
  });
});
