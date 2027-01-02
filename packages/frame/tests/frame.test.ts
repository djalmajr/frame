import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { MessageEvent as MessageType } from "../src/constants";
import type { Frame } from "../src/frame";

const SRC = "http://localhost:3000";

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

interface PostedMessage {
  message: any;
  origin: string;
  transfer: Transferable[];
}

/** Mock iframe whose contentWindow captures INIT posts (window.postMessage path) */
const createMockIframe = () => {
  const posted: PostedMessage[] = [];
  const iframe = {
    contentWindow: {
      postMessage: (message: any, origin: string, transfer: Transferable[] = []) => {
        posted.push({ message, origin, transfer });
      },
    },
    remove: mock(() => {}),
    src: "",
    setAttribute: mock(() => {}),
    style: { cssText: "" },
  };
  return { iframe, posted };
};

describe("Frame", () => {
  let frame: Frame;
  let childPorts: MessagePort[];

  /**
   * Complete the real handshake: _sendInit() posts INIT carrying port2 of the
   * channel the frame just created; the "child" answers READY on that port,
   * which makes the frame adopt port1. All later traffic flows over the real
   * (Bun) MessageChannel.
   */
  const connectChild = async () => {
    const { iframe, posted } = createMockIframe();
    frame.__origin = SRC;
    frame.__iframe = iframe as any;
    (frame as any)._sendInit();

    const init = posted[0];
    const childPort = init.transfer[0] as MessagePort;
    childPorts.push(childPort);

    const received: any[] = [];
    childPort.onmessage = (event: any) => received.push(event.data);
    childPort.postMessage({ type: MessageType.READY });
    await tick(); // Bun MessagePort delivery is a macrotask

    return { iframe, posted, childPort, received, init };
  };

  beforeEach(() => {
    childPorts = [];
    frame = document.createElement("z-frame") as Frame;
    frame.setAttribute("src", SRC);

    // happy-dom probes `on<type>` on dispatchEvent (real browsers never
    // consult arbitrary on* props); the prototype proxy would fabricate a
    // rejecting RPC method for it. Predefine inert own props so the probe
    // sees undefined. `undefined` values are also skipped by _collectAllProps.
    (frame as any).onready = undefined;
  });

  afterEach(() => {
    frame.disconnectedCallback();
    for (const port of childPorts) {
      port.close();
    }
  });

  describe("attributes and getters", () => {
    it("should default pathname to /", () => {
      expect(frame.pathname).toBe("/");
    });

    it("should normalize pathname to start with /", () => {
      frame.setAttribute("pathname", "settings");
      expect(frame.pathname).toBe("/settings");
    });

    it("should sync pathname property to attribute and remove on null", () => {
      frame.pathname = "/dashboard";
      expect(frame.getAttribute("pathname")).toBe("/dashboard");

      frame.pathname = null;
      expect(frame.hasAttribute("pathname")).toBe(false);
      expect(frame.pathname).toBe("/");
    });

    it("should default sandbox to the permissive baseline", () => {
      expect(frame.sandbox).toBe(
        "allow-scripts allow-same-origin allow-forms allow-popups allow-modals",
      );
    });

    it("should sync sandbox property to attribute", () => {
      frame.sandbox = "allow-scripts";
      expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    });

    it("should expose src via getter/setter", () => {
      expect(frame.src).toBe(SRC);
      frame.src = "http://localhost:4000";
      expect(frame.getAttribute("src")).toBe("http://localhost:4000");
    });

    it("should not be ready before the handshake", () => {
      expect(frame.isReady).toBe(false);
    });
  });

  describe("allow (Permissions Policy)", () => {
    it("should default to empty string", () => {
      expect(frame.allow).toBe("");
    });

    it("should sync allow property to attribute and remove on null", () => {
      frame.allow = "camera; microphone";
      expect(frame.getAttribute("allow")).toBe("camera; microphone");

      frame.allow = null;
      expect(frame.hasAttribute("allow")).toBe(false);
      expect(frame.allow).toBe("");
    });

    it("should create the iframe with the allow attribute when set beforehand", () => {
      frame.setAttribute("allow", "camera; geolocation");
      (frame as any)._setupIframe();

      const iframe = frame.__iframe;
      expect(iframe.getAttribute("allow")).toBe("camera; geolocation");
    });

    it("should create the iframe without allow when not set", () => {
      (frame as any)._setupIframe();

      expect(frame.__iframe.hasAttribute("allow")).toBe(false);
    });

    it("should recreate the iframe when allow changes after creation", () => {
      (frame as any)._setupIframe();
      const first = frame.__iframe;
      expect(first.hasAttribute("allow")).toBe(false);

      frame.allow = "camera *";

      const second = frame.__iframe;
      expect(second).not.toBe(first);
      expect(second.getAttribute("allow")).toBe("camera *");
      expect(first.parentNode).toBe(null); // old iframe was removed
    });

    it("should recreate the iframe without allow when the attribute is removed", () => {
      frame.setAttribute("allow", "camera");
      (frame as any)._setupIframe();
      const first = frame.__iframe;

      frame.allow = null;

      const second = frame.__iframe;
      expect(second).not.toBe(first);
      expect(second.hasAttribute("allow")).toBe(false);
    });

    it("should include allow in the collected props", () => {
      expect((frame as any)._collectAllProps().allow).toBe("");

      frame.setAttribute("allow", "camera");
      expect((frame as any)._collectAllProps().allow).toBe("camera");
    });

    it("should send allow in the INIT payload", async () => {
      frame.setAttribute("allow", "fullscreen");
      const { init } = await connectChild();

      expect(init.message.type).toBe(MessageType.INIT);
      expect(init.message.payload.allow).toBe("fullscreen");
    });
  });

  describe("iframe recreation for sandbox and src", () => {
    it("should recreate the iframe when sandbox changes", () => {
      (frame as any)._setupIframe();
      const first = frame.__iframe;

      frame.sandbox = "allow-scripts";

      const second = frame.__iframe;
      expect(second).not.toBe(first);
      expect(second.getAttribute("sandbox")).toBe("allow-scripts");
    });

    it("says error when src changes to what is not an address, and opens the next one", async () => {
      const errors: string[] = [];
      frame.addEventListener("error", (event) =>
        errors.push((event as CustomEvent).detail.message),
      );
      frame.setAttribute("src", SRC);
      document.body.append(frame);
      await tick();
      expect(frame.querySelector("iframe")).not.toBeNull();

      frame.setAttribute("src", "not an address");
      expect(frame.querySelector("iframe")).toBeNull();
      expect(errors).toHaveLength(1);

      frame.setAttribute("src", "http://localhost:4000");
      expect(frame.querySelector("iframe")?.src).toBe("http://localhost:4000/");
      expect(errors).toHaveLength(1);
    });

    it("should recreate the iframe when src changes", () => {
      (frame as any)._setupIframe();
      const first = frame.__iframe;

      frame.src = "http://localhost:4000";

      const second = frame.__iframe;
      expect(second).not.toBe(first);
      expect(second.src).toContain("http://localhost:4000");
      expect(frame.__origin).toBe("http://localhost:4000");
    });
  });

  describe("initialization (_sendInit)", () => {
    it("should post INIT to the frame origin with a MessagePort", async () => {
      const { init } = await connectChild();

      expect(init.message.type).toBe(MessageType.INIT);
      expect(init.origin).toBe(SRC);
      expect(init.transfer[0]).toBeInstanceOf(MessagePort);
    });

    it("should include special and custom attributes in the INIT payload", async () => {
      frame.setAttribute("api-url", "https://api.example.com");
      const { init } = await connectChild();

      const payload = init.message.payload;
      expect(payload.src).toBe(SRC);
      expect(payload.pathname).toBe("/");
      expect(payload.sandbox).toBe(frame.sandbox);
      expect(payload.allow).toBe("");
      expect(payload["api-url"]).toBe("https://api.example.com");
    });

    it("should include dynamic properties in the INIT payload", async () => {
      (frame as any).theme = "dark";
      const { init } = await connectChild();

      expect(init.message.payload.theme).toBe("dark");
    });

    it("should become ready when the child answers READY", async () => {
      const readyHandler = mock(() => {});
      frame.addEventListener("ready", readyHandler);

      await connectChild();

      expect(frame.isReady).toBe(true);
      expect(readyHandler).toHaveBeenCalledTimes(1);
    });

    it("should not resend INIT after the handshake completed", async () => {
      const { posted } = await connectChild();

      (frame as any)._sendInit();

      expect(posted).toHaveLength(1);
    });

    it("should do nothing without an iframe", () => {
      const bare = document.createElement("z-frame") as Frame;
      expect(() => (bare as any)._sendInit()).not.toThrow();
    });
  });

  describe("CHILD_HELLO handshake", () => {
    it("should (re)send INIT when the child announces itself", () => {
      frame.__origin = SRC;
      (frame as any)._initialize();

      // Swap in a capturing iframe; the hello handler reads #iframe dynamically
      const { iframe, posted } = createMockIframe();
      frame.__iframe = iframe as any;

      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: MessageType.CHILD_HELLO },
          source: iframe.contentWindow,
        } as any),
      );

      expect(posted).toHaveLength(1);
      expect(posted[0].message.type).toBe(MessageType.INIT);

      // A second hello re-sends INIT while the handshake is still open
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: MessageType.CHILD_HELLO },
          source: iframe.contentWindow,
        } as any),
      );
      expect(posted).toHaveLength(2);
    });

    it("should ignore CHILD_HELLO from foreign sources", () => {
      frame.__origin = SRC;
      (frame as any)._initialize();

      const { iframe, posted } = createMockIframe();
      frame.__iframe = iframe as any;

      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: MessageType.CHILD_HELLO },
          source: { postMessage: () => {} },
        } as any),
      );

      expect(posted).toHaveLength(0);
    });
  });

  describe("message handling", () => {
    it("should handle READY message", () => {
      const readyHandler = mock(() => {});
      frame.addEventListener("ready", readyHandler);

      (frame as any)._handleMessageFromIframe({ type: MessageType.READY });

      expect(frame.isReady).toBe(true);
      expect(readyHandler).toHaveBeenCalledTimes(1);
    });

    it("should dispatch CUSTOM_EVENT as DOM event with detail", () => {
      const eventHandler = mock(() => {});
      frame.addEventListener("user-action", eventHandler);

      (frame as any)._handleMessageFromIframe({
        type: MessageType.CUSTOM_EVENT,
        payload: { name: "user-action", data: { type: "click", id: 123 } },
      });

      expect(eventHandler).toHaveBeenCalledTimes(1);
      expect((eventHandler.mock.calls[0][0] as CustomEvent).detail).toEqual({
        type: "click",
        id: 123,
      });
    });

    it("should ignore CUSTOM_EVENT without a valid name", () => {
      expect(() =>
        (frame as any)._handleMessageFromIframe({
          type: MessageType.CUSTOM_EVENT,
          payload: { data: {} },
        }),
      ).not.toThrow();
    });

    it("should intercept register events and store child functions", () => {
      (frame as any)._handleMessageFromIframe({
        type: MessageType.CUSTOM_EVENT,
        payload: {
          name: "register",
          data: { refresh: { __fn: "fn-1", __meta: { name: "refresh" } } },
        },
      });

      expect(frame._registeredFunctions.has("refresh")).toBe(true);
      expect(typeof frame._registeredFunctions.get("refresh")).toBe("function");
    });

    it("should intercept unregister events and drop child functions", () => {
      frame._registeredFunctions.set("refresh", () => {});

      (frame as any)._handleMessageFromIframe({
        type: MessageType.CUSTOM_EVENT,
        payload: { name: "unregister", data: { functions: ["refresh"] } },
      });

      expect(frame._registeredFunctions.has("refresh")).toBe(false);
    });

    it("should call property handlers with normalized event name", () => {
      const handler = mock(() => {});
      (frame as any).statechange = handler;

      (frame as any)._handleMessageFromIframe({
        type: MessageType.CUSTOM_EVENT,
        payload: { name: "state:change", data: { value: 1 } },
      });

      expect(handler).toHaveBeenCalledTimes(1);
    });

    it("should release functions on FUNCTION_RELEASE", () => {
      const fnId = "test-fn-id";
      frame.__manager.__functionRegistry.set(fnId, () => {});
      frame.__manager.__trackedFunctions.add(fnId);

      (frame as any)._handleMessageFromIframe({ type: MessageType.FUNCTION_RELEASE, fnId });

      expect(frame.__manager.__functionRegistry.has(fnId)).toBe(false);
      expect(frame.__manager.__trackedFunctions.has(fnId)).toBe(false);
    });

    it("should release functions on FUNCTION_RELEASE_BATCH", () => {
      for (const fnId of ["fn-1", "fn-2"]) {
        frame.__manager.__functionRegistry.set(fnId, () => {});
        frame.__manager.__trackedFunctions.add(fnId);
      }

      (frame as any)._handleMessageFromIframe({
        type: MessageType.FUNCTION_RELEASE_BATCH,
        fnIds: ["fn-1", "fn-2"],
      });

      expect(frame.__manager.__functionRegistry.size).toBe(0);
    });

    it("should ignore malformed and unknown messages", () => {
      expect(() => (frame as any)._handleMessageFromIframe(null)).not.toThrow();
      expect(() => (frame as any)._handleMessageFromIframe("string")).not.toThrow();
      expect(() => (frame as any)._handleMessageFromIframe({ type: "__EVIL__" })).not.toThrow();
    });
  });

  describe("dynamic RPC methods", () => {
    it("should call a registered child function through the dynamic method", async () => {
      const refresh = mock(() => "refreshed");
      frame._registeredFunctions.set("refresh", refresh);

      const result = await (frame as any).refresh();

      expect(refresh).toHaveBeenCalledTimes(1);
      expect(result).toBe("refreshed");
    });

    it("should reject when the function was not registered", async () => {
      await expect((frame as any).ghostFunction()).rejects.toThrow(
        "Function 'ghostFunction' not registered",
      );
    });

    it("should not fabricate methods for the Promise protocol", async () => {
      expect((frame as any).then).toBeUndefined();
      expect((frame as any).catch).toBeUndefined();
      expect((frame as any).finally).toBeUndefined();

      // The element must not behave as a thenable
      const resolved = await Promise.resolve(frame);
      expect(resolved).toBe(frame);
    });
  });

  describe("events to child (emit)", () => {
    it("should send EVENT messages over the adopted port", async () => {
      const { received } = await connectChild();

      frame.emit("route-change", { path: "/settings" });
      await tick();

      const eventMessage = received.find((message) => message.type === MessageType.EVENT);
      expect(eventMessage).toBeDefined();
      expect(eventMessage.name).toBe("route-change");
      expect(eventMessage.data).toEqual({ path: "/settings" });
    });

    it("should reject invalid event names", async () => {
      const { received } = await connectChild();
      const before = received.length;

      frame.emit("invalid name!");
      await tick();

      expect(received).toHaveLength(before);
    });

    it("should not throw when the port is not ready yet", () => {
      expect(() => frame.emit("too-early", {})).not.toThrow();
    });
  });

  describe("dynamic properties", () => {
    it("should store values locally before the handshake", () => {
      (frame as any).theme = "dark";

      expect((frame as any).theme).toBe("dark");
      expect((frame as any)._collectAllProps().theme).toBe("dark");
    });

    it("should send PROPS_UPDATE when a property changes after ready", async () => {
      const { received } = await connectChild();

      (frame as any).theme = "dark";
      await tick();

      const update = received.find((message) => message.type === MessageType.PROPS_UPDATE);
      expect(update).toBeDefined();
      expect(update.payload.theme).toBe("dark");
    });

    it("should serialize function properties into tokens", async () => {
      const { received } = await connectChild();

      (frame as any).onSuccess = () => "ok";
      await tick();

      const update = received.find((message) => message.type === MessageType.PROPS_UPDATE);
      expect(update.payload.onSuccess).toHaveProperty("__fn");
    });

    it("should not intercept private properties", async () => {
      const { received } = await connectChild();
      const before = received.length;

      (frame as any)._privateProperty = "test";
      await tick();

      expect((frame as any)._privateProperty).toBe("test");
      expect(received).toHaveLength(before);
    });

    it("should sync non-observed attribute changes after ready", async () => {
      const { received } = await connectChild();
      (frame as any)._setupAttributeObserver();

      frame.setAttribute("theme", "dark");
      await tick(10); // MutationObserver microtask + port macrotask

      const update = received.find((message) => message.type === MessageType.PROPS_UPDATE);
      expect(update).toBeDefined();
      expect(update.payload.theme).toBe("dark");
    });
  });

  describe("pathname behavior after initialization", () => {
    it("should navigate the iframe directly when no child is connected", () => {
      const { iframe } = createMockIframe();
      frame.__origin = SRC;
      frame.__iframe = iframe as any;

      frame.setAttribute("pathname", "/dashboard");

      expect(iframe.src).toBe(`${SRC}/dashboard`);
    });

    it("should send PROPS_UPDATE instead when the child completed the handshake", async () => {
      const { iframe, received } = await connectChild();

      frame.setAttribute("pathname", "/dashboard");
      await tick();

      expect(iframe.src).toBe(""); // no hard navigation
      const update = received.find((message) => message.type === MessageType.PROPS_UPDATE);
      expect(update).toBeDefined();
      expect(update.payload.pathname).toBe("/dashboard");
    });
  });

  describe("reload (L1)", () => {
    it("should send INIT again on a second load and drop the old page", async () => {
      const readyHandler = mock(() => {});
      frame.addEventListener("ready", readyHandler);
      (frame as any)._initialize();
      const realIframe = frame.__iframe;
      const { iframe, posted } = createMockIframe();
      frame.__iframe = iframe as any;

      realIframe.dispatchEvent(new Event("load"));
      expect(posted).toHaveLength(1);
      const childPort = posted[0].transfer[0] as MessagePort;
      childPorts.push(childPort);
      childPort.postMessage({ type: MessageType.READY });
      await tick();
      expect(frame.isReady).toBe(true);
      expect(readyHandler).toHaveBeenCalledTimes(1);

      const resolver = {
        resolve: mock(() => {}),
        reject: mock(() => {}),
        timeout: setTimeout(() => {}, 1000),
      };
      frame.__manager.__pendingFunctionCalls.set("call-1", resolver);

      // The page reloads: same iframe, second load.
      realIframe.dispatchEvent(new Event("load"));
      await tick();

      expect(frame.isReady).toBe(false);
      expect(resolver.reject).toHaveBeenCalled();
      expect(posted).toHaveLength(2);
      expect(posted[1].message.type).toBe(MessageType.INIT);
      expect(posted[1].message.payload.src).toBe(SRC);
    });

    const hello = (source: unknown, page?: string) =>
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { page, type: MessageType.CHILD_HELLO },
          source,
        } as any),
      );
    /** A page that is ready by its hello, before the load event of the iframe. */
    const readyBeforeLoad = async () => {
      const readyHandler = mock(() => {});
      frame.addEventListener("ready", readyHandler);
      (frame as any)._initialize();
      const realIframe = frame.__iframe;
      const { iframe, posted } = createMockIframe();
      frame.__iframe = iframe as any;
      hello(iframe.contentWindow, "page-1");
      const port = posted[0].transfer[0] as MessagePort;
      childPorts.push(port);
      const received: any[] = [];
      port.onmessage = (event: any) => received.push(event.data);
      port.postMessage({ loaded: false, page: "page-1", type: MessageType.READY });
      await tick();
      expect(frame.isReady).toBe(true);
      return {
        iframe,
        load: () => realIframe.dispatchEvent(new Event("load")),
        posted,
        readyHandler,
        received,
      };
    };

    it("keeps the page that was ready before its own load", async () => {
      const { load, posted, readyHandler, received } = await readyBeforeLoad();
      load();
      expect(frame.isReady).toBe(true);
      frame.emit("still-here");
      await tick();
      expect(received.at(-1)).toMatchObject({ name: "still-here", type: MessageType.EVENT });
      expect(posted).toHaveLength(1);
      expect(readyHandler).toHaveBeenCalledTimes(1);
      // The next load is of another page.
      load();
      expect(frame.isReady).toBe(false);
      expect(posted).toHaveLength(2);
    });

    it("answers the hello of another page at once, and its load after it changes nothing", async () => {
      const { iframe, load, posted, readyHandler } = await readyBeforeLoad();
      load();
      hello(iframe.contentWindow, "page-1");
      expect(posted).toHaveLength(1);

      hello(iframe.contentWindow, "page-2");
      expect(frame.isReady).toBe(false);
      expect(posted).toHaveLength(2);
      const port = posted[1].transfer[0] as MessagePort;
      childPorts.push(port);
      port.postMessage({ loaded: false, page: "page-2", type: MessageType.READY });
      await tick();
      load();
      expect(frame.isReady).toBe(true);
      expect(posted).toHaveLength(2);
      expect(readyHandler).toHaveBeenCalledTimes(2);
    });

    it("stays with the last page when the one before answers late", async () => {
      const { iframe, load, posted } = await readyBeforeLoad();
      load();
      (frame as any).onSave = () => "saved";
      hello(iframe.contentWindow, "page-2");
      hello(iframe.contentWindow, "page-3");
      expect(posted).toHaveLength(3);
      const answer = (index: number) => {
        const port = posted[index].transfer[0] as MessagePort;
        childPorts.push(port);
        const received: any[] = [];
        port.onmessage = (event: any) => received.push(event.data);
        port.postMessage({ loaded: false, page: `page-${index + 1}`, type: MessageType.READY });
        return received;
      };
      // The page in the middle had answered before it went away.
      const middle = answer(1);
      await tick();
      (frame as any).theme = "dark";
      const last = answer(2);
      await tick();
      await tick();
      expect(frame.isReady).toBe(true);
      // The change that went to the page in the middle goes to the last one too.
      expect(last).toEqual([{ payload: { theme: "dark" }, type: MessageType.PROPS_UPDATE }]);
      // The function in the INIT of the last page still answers.
      const { __fn } = posted[2].message.payload.onSave;
      expect(frame.__manager.__functionRegistry.has(__fn)).toBe(true);
      expect(frame.__manager.__functionRegistry.has(posted[1].message.payload.onSave.__fn)).toBe(
        false,
      );
      const count = middle.length;
      frame.emit("for-the-last");
      await tick();
      expect(last.at(-1)).toMatchObject({ name: "for-the-last" });
      expect(middle).toHaveLength(count);
    });

    it("keeps the functions of one INIT only, however many were sent", async () => {
      (frame as any)._initialize();
      const { iframe, posted } = createMockIframe();
      frame.__iframe = iframe as any;
      (frame as any).onSave = () => "saved";
      for (let i = 0; i < 9; i += 1) hello(iframe.contentWindow, "page-1");
      const port = posted[8].transfer[0] as MessagePort;
      childPorts.push(port);
      port.postMessage({ loaded: false, page: "page-1", type: MessageType.READY });
      await tick();
      expect(frame.__manager.__functionRegistry.size).toBe(1);
    });

    it("keeps a page that came after one without the SDK, through its own load", async () => {
      (frame as any)._initialize();
      const realIframe = frame.__iframe;
      const { iframe, posted } = createMockIframe();
      frame.__iframe = iframe as any;
      // A page to sign in: it loads, and never answers.
      realIframe.dispatchEvent(new Event("load"));
      hello(iframe.contentWindow, "page-2");
      const port = posted[1].transfer[0] as MessagePort;
      childPorts.push(port);
      port.postMessage({ loaded: false, page: "page-2", type: MessageType.READY });
      await tick();
      realIframe.dispatchEvent(new Event("load"));
      expect(frame.isReady).toBe(true);
      expect(posted).toHaveLength(2);
    });

    it("notices another page with the SDK of 1.3.0, which gives no id", async () => {
      (frame as any)._initialize();
      const { iframe, posted } = createMockIframe();
      frame.__iframe = iframe as any;
      hello(iframe.contentWindow);
      const port = posted[0].transfer[0] as MessagePort;
      childPorts.push(port);
      port.postMessage({ type: MessageType.READY });
      await tick();
      // One of the same page, still on its way.
      hello(iframe.contentWindow);
      expect(frame.isReady).toBe(true);
      expect(posted).toHaveLength(1);

      const now = Date.now;
      Date.now = () => now() + 700;
      try {
        hello(iframe.contentWindow);
      } finally {
        Date.now = now;
      }
      expect(frame.isReady).toBe(false);
      expect(posted).toHaveLength(2);
    });

    it("says null for an attribute taken out after the INIT, and nothing for one put back", async () => {
      (frame as any)._initialize();
      const { iframe, posted } = createMockIframe();
      frame.__iframe = iframe as any;
      frame.setAttribute("api-url", "https://api.example.com");
      frame.setAttribute("theme", "light");
      hello(iframe.contentWindow, "page-1");
      frame.removeAttribute("api-url");
      frame.removeAttribute("theme");
      frame.setAttribute("theme", "light");
      const port = posted[0].transfer[0] as MessagePort;
      childPorts.push(port);
      const received: any[] = [];
      port.onmessage = (event: any) => received.push(event.data);
      port.postMessage({ loaded: false, page: "page-1", type: MessageType.READY });
      await tick();
      expect(Object.keys(posted[0].message.payload)).toContain("theme");
      const updates = received.filter((item) => item.type === MessageType.PROPS_UPDATE);
      expect(updates).toHaveLength(1);
      expect(Object.values(updates[0].payload)).toEqual([null]);
    });

    it("keeps a change made between the hello and the load", async () => {
      (frame as any)._initialize();
      const realIframe = frame.__iframe;
      const { iframe, posted } = createMockIframe();
      frame.__iframe = iframe as any;
      hello(iframe.contentWindow, "page-1");
      (frame as any).theme = "dark";
      realIframe.dispatchEvent(new Event("load"));
      // The page takes the first INIT, which does not have the change.
      const port = posted[0].transfer[0] as MessagePort;
      childPorts.push(port);
      const received: any[] = [];
      port.onmessage = (event: any) => received.push(event.data);
      port.postMessage({ loaded: false, page: "page-1", type: MessageType.READY });
      await tick();
      expect(received).toEqual([{ payload: { theme: "dark" }, type: MessageType.PROPS_UPDATE }]);
    });

    it("should ignore a CHILD_HELLO after ready", () => {
      (frame as any)._initialize();
      const { iframe, posted } = createMockIframe();
      frame.__iframe = iframe as any;
      frame.__ready = true;
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: MessageType.CHILD_HELLO },
          source: iframe.contentWindow,
        } as any),
      );
      expect(posted).toHaveLength(0);
    });
  });

  describe("reattach and move (L2)", () => {
    it("should re-initialize when the element comes back, keeping props set while out", async () => {
      document.body.append(frame);
      await tick();
      const first = frame.__iframe;
      expect(first).toBeDefined();
      (frame as any).theme = "dark";

      frame.remove();
      await tick();

      document.body.append(frame);
      await tick();

      const second = frame.__iframe;
      expect(second).not.toBe(first);
      // A property set before leaving the document survives.
      expect((frame as any)._collectAllProps().theme).toBe("dark");
      expect(frame.isReady).toBe(false);

      // And one set while out rides the next INIT.
      frame.remove();
      await tick();
      (frame as any).theme = "while-out";
      document.body.append(frame);
      await tick();
      expect((frame as any)._collectAllProps().theme).toBe("while-out");
    });
  });

  describe("src change keeps props (L3)", () => {
    it("should include dynamic properties in the new iframe INIT", () => {
      (frame as any)._setupIframe();
      (frame as any).theme = "dark";
      frame.setAttribute("api-url", "https://api.example.com");
      const first = frame.__iframe;

      frame.src = "http://localhost:4000";

      expect(frame.__iframe).not.toBe(first);
      expect((frame as any)._collectAllProps().theme).toBe("dark");
      expect((frame as any)._collectAllProps()["api-url"]).toBe("https://api.example.com");
    });
  });

  describe("changes before READY (L4)", () => {
    it("should flush a change made after INIT but before READY, once", async () => {
      const { iframe, posted } = createMockIframe();
      frame.__origin = SRC;
      frame.__iframe = iframe as any;
      (frame as any).theme = "light";
      (frame as any)._sendInit();

      expect(posted[0].message.payload.theme).toBe("light");

      (frame as any).theme = "dark";
      (frame as any)._setupAttributeObserver();
      frame.setAttribute("api-url", "https://api.example.com");
      await tick();

      const childPort = posted[0].transfer[0] as MessagePort;
      childPorts.push(childPort);
      const received: any[] = [];
      childPort.onmessage = (event: any) => received.push(event.data);
      childPort.postMessage({ type: MessageType.READY });
      await tick();

      expect(frame.isReady).toBe(true);
      const updates = received.filter((m) => m.type === MessageType.PROPS_UPDATE);
      expect(updates).toHaveLength(1);
      expect(updates[0].payload.theme).toBe("dark");
      expect(updates[0].payload["api-url"]).toBe("https://api.example.com");
    });
  });

  describe("ready timeout (L6)", () => {
    it("says nothing for an element that left before the time was over", () => {
      const { clearTimeout: clear, setTimeout: set } = globalThis;
      const waiting = new Map<number, () => void>();
      let last = 0;
      globalThis.setTimeout = ((callback: () => void) => {
        waiting.set(++last, callback);
        return last;
      }) as never;
      globalThis.clearTimeout = ((id: number) => waiting.delete(id)) as never;
      try {
        const handler = mock(() => {});
        frame.addEventListener("error", handler);
        (frame as any)._initialize();
        frame.__iframe.dispatchEvent(new Event("load"));
        expect(waiting.size).toBeGreaterThan(0);
        frame.disconnectedCallback();
        for (const callback of waiting.values()) callback();
        expect(handler).not.toHaveBeenCalled();
      } finally {
        Object.assign(globalThis, { clearTimeout: clear, setTimeout: set });
      }
    });

    it("should emit error once when no READY comes within 10s of load", () => {
      const originalSet = globalThis.setTimeout;
      const originalClear = globalThis.clearTimeout;
      let readyCallback: (() => void) | undefined;
      globalThis.setTimeout = ((cb: (...args: unknown[]) => void, ms?: number) => {
        if (ms === 10000) {
          readyCallback = cb as () => void;
          return 999 as never;
        }
        return originalSet(cb as never, ms as never);
      }) as typeof setTimeout;
      try {
        const { iframe } = createMockIframe();
        frame.__origin = SRC;
        frame.__iframe = iframe as any;
        const handler = mock(() => {});
        frame.addEventListener("error", handler);

        (frame as any)._onIframeLoad();
        expect(readyCallback).toBeDefined();
        readyCallback!();
        expect(handler).toHaveBeenCalledTimes(1);
        expect((handler.mock.calls[0][0] as CustomEvent).detail.message).toContain(
          "did not become ready",
        );
        readyCallback!();
        expect(handler).toHaveBeenCalledTimes(1);
      } finally {
        globalThis.setTimeout = originalSet;
        globalThis.clearTimeout = originalClear;
      }
    });
  });

  describe("cleanup", () => {
    it("should clean up manager, iframe, and ready state on disconnect", async () => {
      const { iframe } = await connectChild();
      frame.__manager.__functionRegistry.set("fn-1", () => {});
      frame.__manager.__trackedFunctions.add("fn-1");

      frame.disconnectedCallback();

      expect(frame.__manager.__functionRegistry.size).toBe(0);
      expect(frame.__manager.__trackedFunctions.size).toBe(0);
      expect(iframe.remove).toHaveBeenCalled();
      expect(frame.isReady).toBe(false);
    });

    it("should reject pending function calls on disconnect", async () => {
      await connectChild();
      const resolver = {
        resolve: mock(() => {}),
        reject: mock(() => {}),
        timeout: setTimeout(() => {}, 1000),
      };
      frame.__manager.__pendingFunctionCalls.set("call-1", resolver);

      frame.disconnectedCallback();

      expect(resolver.reject).toHaveBeenCalled();
      expect(frame.__manager.__pendingFunctionCalls.size).toBe(0);
    });
  });
});
