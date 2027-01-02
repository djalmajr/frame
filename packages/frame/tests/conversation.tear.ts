// The conversation between the host and the page of a frame, in any order.
//
// One local host: a real `<z-frame>` and a real `FrameSDK` for each page
// that loads in it. Only the browser between them is a stand-in: the iframe
// `contentWindow.postMessage`, the `message` event on the window, the ports
// and the timers, all on the test clock. INIT messages are captured when the
// host sends them and delivered only when an action says so; CHILD_HELLO
// reaches the host through the fake parent window. The MessageChannel ports
// themselves are the real ones Bun makes.
//
// Invariants, once all is quiet and the page is ready (see `check`):
// prop-lost, change-not-told, event-lost, event-twice, event-order,
// call-lost, wrong-answer, never-ready, old-page-heard, leak,
// functions-pile-up. Pre-ready operations are documented as ignored
// (docs/concepts/lifecycle.md, "Before Ready"), so the oracle only counts
// actions taken while ready.
//
// A document loads once. Its script runs before its load event, so a page is
// often ready before it loads; a reload brings another document, with another
// id in its hello and READY (none, for a page with the SDK of 1.3.0).

import { assert, type Choice, choice, host, test, type VirtualHostClock } from "@anomaly/tear/mbt";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

GlobalRegistrator.register({ settings: { disableIframePageLoading: true } });

// happy-dom's MessagePort is an empty stub; align it with the constructor
// MessageChannel really produces, as tests/test-setup.ts does.
const probeChannel = new MessageChannel();
(globalThis as { MessagePort: unknown }).MessagePort = probeChannel.port1.constructor;
probeChannel.port1.close();
probeChannel.port2.close();
(globalThis as { __TEST_ENV__?: boolean }).__TEST_ENV__ = true;

const { Frame } = await import("../src/frame");
const { FrameSDK } = await import("../src/sdk");

type FrameType = InstanceType<typeof Frame>;
type SdkType = InstanceType<typeof FrameSDK>;

const SRCS = ["http://localhost:3000", "http://localhost:3001", "http://localhost:3002"];
const EVENT_NAMES = ["user-action", "route-change", "state-change", "ping"];
const FN_KEYS = ["onSave", "onUpdate", "onFail"];
const VALUE_KEYS = ["theme", "apiUrl", "dataX"];
const ATTR_KEYS = ["theme", "api-url", "data-x"];
const CHILD_FN_NAMES = ["refresh", "export", "boomFn", "neverFn"];
const VALUES: Record<string, string[]> = {
  theme: ["light", "dark", "solarized"],
  apiUrl: ["https://api.example.com", "https://api2.example.com"],
  api: ["https://api.example.com", "https://api2.example.com"],
  dataX: ["one", "two", "three"],
};

interface PropSet {
  key: string;
  kind: "value" | "fn" | "buffer" | "attr";
  value: unknown;
  phase: "pre-init" | "in-flight" | "ready";
  /** Page epoch the set happened in; the current epoch is the one that must see it. */
  epoch: number;
}

interface CallRecord {
  dir: "child" | "parent";
  name: string;
  arg: string;
  expected: { kind: "ok"; value: unknown } | { kind: "error"; message: string; or?: string };
  status: "pending" | "settled";
  actual: { kind: "ok"; value: unknown } | { kind: "error"; message: string } | null;
}

interface EventRecord {
  name: string;
  seq: number;
  withFn: boolean;
  fnKind: "function" | "token" | "none";
  fnResult: unknown;
}

interface Slot {
  index: number;
  frame: FrameType;
  iframe: HTMLIFrameElement | null;
  fakeCW: { postMessage: (m: unknown, o: string, t?: Transferable[]) => void };
  pendingInits: Array<{ message: unknown; transfer: Transferable[] }>;
  sdk: SdkType | null;
  oldSdk: SdkType | null;
  oldChildLog: EventRecord[] | null;
  connected: boolean;
  ready: boolean;
  initOutcome: "none" | "pending" | "ok" | "error";
  propSets: PropSet[];
  watchLog: Array<Record<string, [unknown, unknown]>>;
  hostLog: EventRecord[];
  childLog: EventRecord[];
  /** Sequences expected in hostLog (page emits while the page is live). */
  expectedHostSeqs: number[];
  /** Sequences expected in childLog (host emits while the frame is ready). */
  expectedChildSeqs: number[];
  oldChildLogLength: number | null;
  /** Index into propSets where the current page epoch's sets begin. */
  propSetsStart: number;
  epoch: number;
  /** The id of the document, and whether its load event came. */
  page: string;
  /** Who listens to the messages of the window of this page. */
  listeners: Set<(event: MessageEvent) => void>;
  pageLoaded: boolean;
  /** The document has the SDK of 1.3.0, whose hello has no id. */
  oldPage: boolean;
  /** The SDK's port is still the one the frame listens to. */
  sdkLive: boolean;
  /** Epoch whose READY set `ready`; stale after a reload. */
  readyEpoch: number;
  calls: CallRecord[];
  registered: Set<string>;
  unregisters: Map<string, () => void>;
  parentFns: Map<string, { kind: "ok" | "throw" }>;
  eventSeq: number;
  valueIndex: Map<string, number>;
  fnIndex: Map<string, number>;
  bufferTransfers: Array<{ buf: ArrayBuffer; count: number }>;
  bufferSet: boolean;
  burstDelta: number | null;
  srcChanged: boolean;
  lastSrc: string;
  settleDone: boolean;
  tornDown: boolean;
  /** The frame's port does not reach the SDK (probe in settle). */
  channelDead: boolean;
  /** The settle probe has run for this slot. */
  probed: boolean;
}

interface Rig {
  clock: VirtualHostClock;
  slots: Slot[];
}

type Act =
  | { op: "load"; f: number }
  | { op: "hello"; f: number }
  | { op: "initPage"; f: number }
  | { op: "deliverInit"; f: number; late: boolean }
  | { op: "dropInit"; f: number }
  | { op: "setAttr"; f: number; key: string }
  | { op: "setProp"; f: number; key: string; kind: "value" | "fn" | "buffer" }
  | { op: "burst"; f: number }
  | { op: "hostEmit"; f: number; name: string; withFn: boolean }
  | { op: "pageEmit"; f: number; name: string; withFn: boolean }
  | { op: "register"; f: number; name: string }
  | { op: "unregister"; f: number; name: string }
  | { op: "callChild"; f: number; name: string; arg: string }
  | { op: "callParent"; f: number; key: string; arg: string }
  | { op: "callGhost"; f: number }
  | { op: "pageReload"; f: number; old: boolean }
  | { op: "plainPage"; f: number }
  | { op: "srcChange"; f: number; src: string }
  | { op: "disconnect"; f: number }
  | { op: "teardown"; f: number }
  | { op: "reconnect"; f: number }
  | { op: "move"; f: number }
  | { op: "wait"; ms: number }
  | { op: "settle" };

const flush = async (rig: Rig) => {
  // Four advances: the MutationObserver callback and the port message it
  // posts are timers registered while the clock moves, so each one needs
  // an advance that starts after it was scheduled.
  await rig.clock.advanceMs(20);
  await rig.clock.advanceMs(20);
  await rig.clock.advanceMs(20);
  await rig.clock.advanceMs(20);
};

function recordCall(promise: Promise<unknown>, rec: CallRecord, rig: Rig): void {
  void promise.then(
    (value) => {
      rec.status = "settled";
      rec.actual = { kind: "ok", value };
    },
    (error: unknown) => {
      rec.status = "settled";
      rec.actual = {
        kind: "error",
        message: error instanceof Error ? error.message : String(error),
      };
    },
  );
  void flush(rig);
}

function makeSlot(_rig: Rig, index: number): Slot {
  const frame = document.createElement("z-frame") as FrameType;
  frame.setAttribute("src", SRCS[index % SRCS.length]);
  // happy-dom probes `on<type>` on dispatchEvent; predefine inert own props
  // so the prototype proxy does not fabricate an RPC method for them.
  (frame as unknown as Record<string, unknown>).onready = undefined;
  (frame as unknown as Record<string, unknown>).onregister = undefined;
  (frame as unknown as Record<string, unknown>).onunregister = undefined;
  (frame as unknown as Record<string, unknown>).__origin = new URL(
    SRCS[index % SRCS.length],
  ).origin;

  const slot: Slot = {
    index,
    frame,
    iframe: null,
    fakeCW: { postMessage: () => {} },
    pendingInits: [],
    sdk: null,
    oldSdk: null,
    oldChildLog: null,
    connected: true,
    ready: false,
    initOutcome: "none",
    propSets: [],
    watchLog: [],
    hostLog: [],
    childLog: [],
    expectedHostSeqs: [],
    expectedChildSeqs: [],
    oldChildLogLength: null,
    propSetsStart: 0,
    epoch: 0,
    page: "",
    listeners: new Set(),
    pageLoaded: false,
    oldPage: false,
    sdkLive: false,
    readyEpoch: -1,
    calls: [],
    registered: new Set(),
    unregisters: new Map(),
    parentFns: new Map(),
    eventSeq: 0,
    valueIndex: new Map(),
    fnIndex: new Map(),
    bufferTransfers: [],
    bufferSet: false,
    burstDelta: null,
    srcChanged: false,
    lastSrc: SRCS[index % SRCS.length],
    settleDone: false,
    tornDown: false,
    channelDead: false,
    probed: false,
  };

  const capture = (message: unknown, _origin: string, transfer: Transferable[] = []) => {
    for (const item of transfer) {
      if (item instanceof ArrayBuffer) {
        const found = slot.bufferTransfers.find((entry) => entry.buf === item);
        if (found) found.count += 1;
        else slot.bufferTransfers.push({ buf: item, count: 1 });
      }
    }
    slot.pendingInits.push({ message, transfer: [...transfer] });
  };

  const adoptIframe = () => {
    const iframe = frame.querySelector("iframe") as HTMLIFrameElement | null;
    if (!iframe || iframe === slot.iframe) return;
    slot.iframe = iframe;
    slot.fakeCW = { postMessage: capture };
    Object.defineProperty(iframe, "contentWindow", { value: slot.fakeCW, configurable: true });
  };

  (frame as unknown as { _initialize: () => void })._initialize();
  adoptIframe();

  for (const name of EVENT_NAMES) {
    frame.addEventListener(name, (event) => {
      const detail = (event as CustomEvent).detail as { seq?: number; fn?: unknown } | undefined;
      const entry: EventRecord = {
        name,
        seq: detail?.seq ?? -1,
        withFn:
          typeof detail?.fn === "function" ||
          (detail?.fn !== undefined && typeof detail?.fn !== "function"),
        fnKind:
          typeof detail?.fn === "function"
            ? "function"
            : detail?.fn !== undefined
              ? "token"
              : "none",
        fnResult: undefined,
      };
      slot.hostLog.push(entry);
      if (typeof detail?.fn === "function") {
        void (detail.fn as () => Promise<unknown>)().then(
          (value) => {
            entry.fnResult = value;
          },
          (error: unknown) => {
            entry.fnResult = `error:${error instanceof Error ? error.message : String(error)}`;
          },
        );
      }
    });
  }
  frame.addEventListener("ready", () => {
    slot.ready = true;
    slot.readyEpoch = slot.epoch;
  });

  return slot;
}

const PAGE_KEY = Symbol.for("@zomme/frame/page");

/**
 * The page left with the calls it did not answer: each ends when the host
 * sees the next page, or at its time limit when no page with the SDK comes.
 */
function pageLeft(slot: Slot): void {
  for (const call of slot.calls) {
    if (call.status === "pending" && call.expected.kind === "error")
      call.expected.or = "FunctionManager destroyed";
  }
}

let removeFromWindow: typeof window.removeEventListener | undefined;

/** Gives the page the next INIT that the host sent it. */
function deliverInit(slot: Slot): void {
  const pending = slot.pendingInits.shift();
  if (!pending) return;
  const ports = pending.transfer.filter(
    (item): item is MessagePort =>
      typeof item === "object" &&
      item !== null &&
      !(item instanceof ArrayBuffer) &&
      typeof (item as MessagePort).postMessage === "function",
  );
  const event = new MessageEvent("message", {
    data: pending.message,
    origin: new URL(slot.lastSrc).origin,
    ports,
  });
  // Some environments drop `ports` from the init dict; set it directly.
  (event as unknown as { ports: MessagePort[] }).ports = ports;
  for (const listener of [...slot.listeners]) listener(event);
}

/** The load event of the document in the iframe: once for each document. */
function loadPage(slot: Slot): void {
  if (slot.pageLoaded || !slot.iframe || !slot.connected) return;
  slot.pageLoaded = true;
  slot.iframe.dispatchEvent(new Event("load"));
}

function startPage(_rig: Rig, slot: Slot): void {
  const sdk = new FrameSDK();
  slot.sdk = sdk;
  slot.sdkLive = true;
  slot.probed = false;
  slot.initOutcome = "pending";
  slot.childLog = [];
  slot.hostLog = [];
  slot.watchLog = [];
  slot.registered = new Set();
  slot.unregisters = new Map();

  slot.expectedHostSeqs = [];
  slot.expectedChildSeqs = [];
  slot.epoch += 1;
  slot.propSetsStart = slot.propSets.length;
  slot.watchLog = [];
  sdk.watch((changes) => {
    slot.watchLog.push(changes as Record<string, [unknown, unknown]>);
  });
  for (const name of EVENT_NAMES) {
    sdk.on(name, (data) => {
      const payload = data as { seq?: number; fn?: unknown } | undefined;
      const entry: EventRecord = {
        name,
        seq: payload?.seq ?? -1,
        withFn: payload?.fn !== undefined,
        fnKind:
          typeof payload?.fn === "function"
            ? "function"
            : payload?.fn !== undefined
              ? "token"
              : "none",
        fnResult: undefined,
      };
      slot.childLog.push(entry);
      if (typeof payload?.fn === "function") {
        void (payload.fn as () => Promise<unknown>)().then(
          (value) => {
            entry.fnResult = value;
          },
          (error: unknown) => {
            entry.fnResult = `error:${error instanceof Error ? error.message : String(error)}`;
          },
        );
      }
    });
  }
  slot.page = `page-${slot.index}-${slot.epoch}`;
  // What READY says of the document: nothing, for a page with the SDK of 1.3.0.
  const wire = sdk as unknown as { _sendToParent: (m: object, t?: Transferable[]) => boolean };
  const send = wire._sendToParent.bind(sdk);
  wire._sendToParent = (message, transfer) => {
    if (!("loaded" in message)) return send(message, transfer);
    return send(
      slot.oldPage ? { type: "__READY__" } : { ...message, loaded: slot.pageLoaded },
      transfer,
    );
  };
  (window as unknown as Record<symbol, string>)[PAGE_KEY] = slot.page;
  // Each page has a window of its own: what it listens to is kept apart.
  slot.listeners = new Set();
  const { addEventListener } = window;
  window.addEventListener = ((type: string, listener: never, ...rest: never[]) => {
    if (type === "message") slot.listeners.add(listener);
    else addEventListener.call(window, type, listener, ...rest);
  }) as never;
  const promise = sdk.initialize();
  window.addEventListener = addEventListener;
  void promise.then(
    () => {
      slot.initOutcome = "ok";
    },
    () => {
      slot.initOutcome = "error";
    },
  );
}

function dispatchHello(_rig: Rig, slot: Slot): void {
  const event = new MessageEvent("message", {
    data: { page: slot.oldPage ? undefined : slot.page, type: "__CHILD_HELLO__" },
    origin: new URL(slot.lastSrc).origin,
  });
  (event as unknown as { source: unknown }).source = slot.fakeCW;
  window.dispatchEvent(event);
  // No flush here: dispatchHello runs inside initialize(), and a
  // floating flush advancing the virtual clock concurrently with the
  // act's own flush delivered port messages twice.
}

/** JSON-safe snapshot form: functions and buffers become markers. */
const safeValue = (value: unknown): unknown =>
  typeof value === "function"
    ? "__function__"
    : value instanceof ArrayBuffer
      ? "__buffer__"
      : value;

const conv = host<Rig, Act, void, Record<string, unknown>>({
  clock: "virtual",
  open: (ctx) => {
    const rig: Rig = { clock: ctx.clock!, slots: [] };
    // The port of a test calls `onmessage` and then `dispatchEvent`, which in
    // happy-dom calls `onmessage` too: each message would come twice. The code
    // under test listens with `onmessage` alone.
    const port = new MessageChannel().port1;
    (Object.getPrototypeOf(port) as EventTarget).dispatchEvent = () => true;
    port.close();
    // The page's `window.parent`: a stand-in that answers each pending
    // page's CHILD_HELLO on the host window, with that page's source.
    const dispatcher = {
      postMessage: (message: { page?: string }) => {
        const slot = rig.slots.find((item) => item.page === message.page);
        if (slot?.sdk) dispatchHello(rig, slot);
      },
    };
    removeFromWindow ??= window.removeEventListener;
    window.removeEventListener = ((type: string, listener: never, ...rest: never[]) => {
      if (type === "message") for (const slot of rig.slots) slot.listeners.delete(listener);
      removeFromWindow?.call(window, type, listener, ...rest);
    }) as never;
    Object.defineProperty(window, "parent", { value: dispatcher, configurable: true });
    for (let i = 0; i < 2; i += 1) rig.slots.push(makeSlot(rig, i));
    return rig;
  },
  act: async (rig, act) => {
    const slot = "f" in act ? rig.slots[act.f] : undefined;
    if (act.op !== "settle" && act.op !== "wait") {
      for (const s of rig.slots) s.settleDone = false;
    }
    switch (act.op) {
      case "wait": {
        await rig.clock.advanceMs(act.ms);
        return;
      }
      case "settle": {
        for (const s of rig.slots) {
          if (s.sdk && s.initOutcome === "error" && s.connected) {
            s.sdk.cleanup();
            s.sdk = null;
            startPage(rig, s);
          }
          // Deliver INITs until the frame reports ready, then drop the
          // rest: the SDK processes the first INIT it takes and ignores
          // the others, and a channel the frame never adopted is dead.
          while (s.sdk !== null && s.pendingInits.length > 0 && !s.sdk.isInitialized) {
            deliverInit(s);
            await flush(rig);
          }
          loadPage(s);
          s.settleDone = true;
        }
        await rig.clock.advanceMs(700);
        await flush(rig);
        await rig.clock.advanceMs(6000);
        await flush(rig);
        // A hello fired during the advances can have captured a fresh
        // INIT after the first pass: deliver those too.
        for (const s of rig.slots) {
          while (s.sdk !== null && s.pendingInits.length > 0 && !s.sdk.isInitialized) {
            deliverInit(s);
            await flush(rig);
          }
          s.pendingInits = [];
        }
        // Probe the channel: a PROPS_UPDATE must reach the SDK. If the
        // frame's port points at a channel the SDK did not adopt, every
        // later send is dropped, and that is the stale-port defect, not
        // a lost prop.
        for (const s of rig.slots) {
          s.channelDead = false;
          s.probed = true;
          if (s.sdk?.isInitialized && s.ready) {
            (
              s.frame as unknown as { _sendPropUpdate: (u: Record<string, unknown>) => void }
            )._sendPropUpdate({ __probe__: 1 });
            await flush(rig);
            s.channelDead = (s.sdk.props as Record<string, unknown>).__probe__ !== 1;
          }
        }
        return;
      }
      case "load": {
        if (slot) loadPage(slot);
        await flush(rig);
        return;
      }
      case "hello": {
        if (slot) dispatchHello(rig, slot);
        await flush(rig);
        return;
      }
      case "initPage": {
        if (slot?.connected) {
          if (slot.sdk && slot.initOutcome === "error") {
            slot.sdk.cleanup();
            slot.sdk = null;
          }
          if (!slot.sdk) startPage(rig, slot);
        }
        await flush(rig);
        return;
      }
      case "deliverInit": {
        if (slot?.sdk) deliverInit(slot);
        // "late": the answer is still on its way when the next action comes.
        if (!act.late) await flush(rig);
        return;
      }
      case "dropInit": {
        slot?.pendingInits.shift();
        await flush(rig);
        return;
      }
      case "setAttr": {
        if (!slot) return;
        const values = VALUES[act.key.replace("-", "")] ?? ["v1", "v2"];
        const index = slot.valueIndex.get(act.key) ?? 0;
        slot.valueIndex.set(act.key, index + 1);
        const value = values[index % values.length];
        const phase =
          slot.ready && slot.readyEpoch === slot.epoch
            ? "ready"
            : slot.pendingInits.length > 0
              ? "in-flight"
              : "pre-init";
        slot.propSets.push({ key: act.key, kind: "attr", value, phase, epoch: slot.epoch });
        slot.frame.setAttribute(act.key, value);
        await flush(rig);
        return;
      }
      case "setProp": {
        if (!slot) return;
        const phase =
          slot.ready && slot.readyEpoch === slot.epoch
            ? "ready"
            : slot.pendingInits.length > 0
              ? "in-flight"
              : "pre-init";
        let assigned: unknown;
        if (act.kind === "buffer") {
          const buf = new ArrayBuffer(4);
          new Uint8Array(buf).set([1, 2, 3, 4]);
          slot.bufferSet = true;
          assigned = buf;
          slot.propSets.push({
            key: act.key,
            kind: "buffer",
            value: buf,
            phase,
            epoch: slot.epoch,
          });
        } else if (act.kind === "fn") {
          const kind = slot.parentFns.get(act.key)?.kind ?? "ok";
          const fn = (arg: string) => {
            if (kind === "throw" && arg === "fail") throw new Error(`parent-boom:${act.key}`);
            return `parent-ok:${arg}`;
          };
          slot.parentFns.set(act.key, { kind });
          assigned = fn;
          slot.propSets.push({ key: act.key, kind: "fn", value: fn, phase, epoch: slot.epoch });
        } else {
          const values = VALUES[act.key] ?? ["v1", "v2"];
          const index = slot.valueIndex.get(act.key) ?? 0;
          slot.valueIndex.set(act.key, index + 1);
          assigned = values[index % values.length];
          slot.propSets.push({
            key: act.key,
            kind: "value",
            value: assigned,
            phase,
            epoch: slot.epoch,
          });
        }
        (slot.frame as unknown as Record<string, unknown>)[act.key] = assigned;
        await flush(rig);
        return;
      }
      case "burst": {
        if (!slot) return;
        const before = (
          slot.frame as unknown as { __manager: { __functionRegistry: Map<unknown, unknown> } }
        ).__manager.__functionRegistry.size;
        for (let i = 0; i < 5; i += 1) {
          (slot.frame as unknown as Record<string, unknown>).burstFn = () => `burst-${i}`;
        }
        await flush(rig);
        const after = (
          slot.frame as unknown as { __manager: { __functionRegistry: Map<unknown, unknown> } }
        ).__manager.__functionRegistry.size;
        slot.burstDelta = after - before;
        return;
      }
      case "hostEmit": {
        if (!slot) return;
        const seq = ++slot.eventSeq;

        if (slot.ready && slot.readyEpoch === slot.epoch) slot.expectedChildSeqs.push(seq);
        if (act.withFn) {
          slot.frame.emit(act.name, { seq, fn: () => `host-fn-${seq}` });
        } else {
          slot.frame.emit(act.name, { seq });
        }
        await flush(rig);
        return;
      }
      case "pageEmit": {
        if (!slot?.sdk || !slot.sdk.isInitialized) return;
        const seq = ++slot.eventSeq;
        slot.expectedHostSeqs.push(seq);
        if (act.withFn) {
          slot.sdk.emit(act.name, { seq, fn: () => `page-fn-${seq}` });
        } else {
          slot.sdk.emit(act.name, { seq });
        }
        await flush(rig);
        return;
      }
      case "register": {
        if (!slot?.sdk) return;
        const fn =
          act.name === "boomFn"
            ? () => {
                throw new Error(`boom-${act.name}`);
              }
            : act.name === "neverFn"
              ? () => new Promise(() => {})
              : (arg: string) => `ok-${act.name}-${arg}`;
        slot.unregisters.set(act.name, slot.sdk.register(act.name, fn));
        slot.registered.add(act.name);
        await flush(rig);
        return;
      }
      case "unregister": {
        const unregister = slot?.unregisters.get(act.name);
        unregister?.();
        slot?.unregisters.delete(act.name);
        slot?.registered.delete(act.name);
        await flush(rig);
        return;
      }
      case "callChild": {
        if (!slot) return;
        const expected =
          act.name === "boomFn"
            ? { kind: "error" as const, message: `boom-${act.name}` }
            : act.name === "neverFn"
              ? { kind: "error" as const, message: "Function call timeout" }
              : { kind: "ok" as const, value: `ok-${act.name}-${act.arg}` };
        const rec: CallRecord = {
          dir: "child",
          name: act.name,
          arg: act.arg,
          expected,
          status: "pending",
          actual: null,
        };
        slot.calls.push(rec);
        const promise = (
          slot.frame as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>
        )[act.name](act.arg);
        recordCall(promise, rec, rig);
        await flush(rig);
        return;
      }
      case "callParent": {
        if (!slot?.sdk) return;
        const kind = slot.parentFns.get(act.key)?.kind ?? "ok";
        const expected =
          kind === "throw" && act.arg === "fail"
            ? { kind: "error" as const, message: `parent-boom:${act.key}` }
            : { kind: "ok" as const, value: `parent-ok:${act.arg}` };
        const rec: CallRecord = {
          dir: "parent",
          name: act.key,
          arg: act.arg,
          expected,
          status: "pending",
          actual: null,
        };
        slot.calls.push(rec);
        const fn = (slot.sdk.props as Record<string, unknown>)[act.key] as
          | ((arg: string) => Promise<unknown>)
          | undefined;
        if (fn) recordCall(fn(act.arg), rec, rig);
        else {
          rec.status = "settled";
          rec.actual = { kind: "error", message: "not-a-function" };
        }
        await flush(rig);
        return;
      }
      case "callGhost": {
        if (!slot) return;
        const rec: CallRecord = {
          dir: "child",
          name: "ghostFn",
          arg: "",
          expected: { kind: "error", message: "not registered" },
          status: "pending",
          actual: null,
        };
        slot.calls.push(rec);
        recordCall(
          (
            slot.frame as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>
          ).ghostFn(),
          rec,
          rig,
        );
        await flush(rig);
        return;
      }
      // "plainPage": a document without the SDK comes, as a page to sign in.
      case "plainPage":
      case "pageReload": {
        if (!slot) return;
        if (slot.sdk) {
          slot.oldSdk = slot.sdk;
          slot.oldChildLog = slot.childLog;
          slot.oldChildLogLength = slot.childLog.length;
          slot.sdk.cleanup();
          slot.sdk = null;
        }
        slot.pendingInits = [];
        slot.pageLoaded = false;
        pageLeft(slot);
        slot.oldPage = act.op === "pageReload" && act.old;
        if (act.op === "pageReload") startPage(rig, slot);
        await flush(rig);
        return;
      }
      case "srcChange": {
        if (!slot || act.src === slot.lastSrc) return;
        slot.srcChanged = true;
        pageLeft(slot);
        slot.sdkLive = false;
        slot.ready = false;
        slot.readyEpoch = -1;
        slot.pendingInits = [];
        if (slot.sdk) {
          slot.oldSdk = slot.sdk;
          slot.oldChildLog = slot.childLog;
          slot.oldChildLogLength = slot.childLog.length;
          slot.sdk.cleanup();
          slot.sdk = null;
        }
        slot.frame.setAttribute("src", act.src);
        slot.lastSrc = act.src;
        const iframe = slot.frame.querySelector("iframe") as HTMLIFrameElement | null;
        if (iframe && iframe !== slot.iframe) {
          slot.iframe = iframe;
          slot.pageLoaded = false;
          slot.oldPage = false;
          slot.fakeCW = {
            postMessage: (message: unknown, _origin: string, transfer: Transferable[] = []) => {
              for (const item of transfer) {
                if (item instanceof ArrayBuffer) {
                  const found = slot.bufferTransfers.find((entry) => entry.buf === item);
                  if (found) found.count += 1;
                  else slot.bufferTransfers.push({ buf: item, count: 1 });
                }
              }
              slot.pendingInits.push({ message, transfer: [...transfer] });
            },
          };
          Object.defineProperty(iframe, "contentWindow", {
            value: slot.fakeCW,
            configurable: true,
          });
        }
        startPage(rig, slot);
        await flush(rig);
        return;
      }
      case "teardown": {
        if (!slot) return;
        slot.tornDown = true;
        slot.connected = false;
        slot.ready = false;
        slot.pendingInits = [];
        if (slot.sdk) {
          slot.sdk.cleanup();
          slot.sdk = null;
        }
        slot.frame.disconnectedCallback();
        await flush(rig);
        return;
      }
      case "disconnect": {
        if (!slot || !slot.connected) return;
        slot.connected = false;
        slot.ready = false;
        slot.pendingInits = [];
        if (slot.sdk) {
          slot.oldSdk = slot.sdk;
          slot.oldChildLog = slot.childLog;
          slot.oldChildLogLength = slot.childLog.length;
          slot.sdk.cleanup();
          slot.sdk = null;
        }
        for (const call of slot.calls) {
          if (call.status === "pending") {
            call.expected = { kind: "error", message: "FunctionManager destroyed" };
          }
        }
        slot.frame.disconnectedCallback();
        await flush(rig);
        return;
      }
      case "reconnect": {
        if (!slot || slot.connected) return;
        slot.frame.connectedCallback();
        await Promise.resolve();
        await Promise.resolve();
        const iframe = slot.frame.querySelector("iframe") as HTMLIFrameElement | null;
        if (iframe && iframe !== slot.iframe) {
          slot.iframe = iframe;
          slot.pageLoaded = false;
          slot.oldPage = false;
          slot.fakeCW = {
            postMessage: (message: unknown, _origin: string, transfer: Transferable[] = []) => {
              slot.pendingInits.push({ message, transfer: [...transfer] });
            },
          };
          Object.defineProperty(iframe, "contentWindow", {
            value: slot.fakeCW,
            configurable: true,
          });
        }
        slot.connected = true;
        await flush(rig);
        return;
      }
      case "move": {
        if (!slot || !slot.connected) return;
        slot.connected = false;
        slot.ready = false;
        slot.pendingInits = [];
        if (slot.sdk) {
          slot.oldSdk = slot.sdk;
          slot.oldChildLog = slot.childLog;
          slot.oldChildLogLength = slot.childLog.length;
          slot.sdk.cleanup();
          slot.sdk = null;
        }
        for (const call of slot.calls) {
          if (call.status === "pending") {
            call.expected = { kind: "error", message: "FunctionManager destroyed" };
          }
        }
        slot.frame.disconnectedCallback();
        slot.frame.connectedCallback();
        await Promise.resolve();
        await Promise.resolve();
        const iframe = slot.frame.querySelector("iframe") as HTMLIFrameElement | null;
        if (iframe && iframe !== slot.iframe) {
          slot.iframe = iframe;
          slot.pageLoaded = false;
          slot.oldPage = false;
          slot.fakeCW = {
            postMessage: (message: unknown, _origin: string, transfer: Transferable[] = []) => {
              slot.pendingInits.push({ message, transfer: [...transfer] });
            },
          };
          Object.defineProperty(iframe, "contentWindow", {
            value: slot.fakeCW,
            configurable: true,
          });
        }
        slot.connected = true;
        await flush(rig);
        return;
      }
    }
  },
  observe: (rig) =>
    Object.fromEntries(
      rig.slots.map((slot) => [
        `slot${slot.index}`,
        {
          connected: slot.connected,
          ready: slot.ready,
          hasSdk: slot.sdk !== null,
          pageLoaded: slot.pageLoaded,
          oldPage: slot.oldPage,
          sdkInitialized: slot.sdk?.isInitialized ?? false,
          initOutcome: slot.initOutcome,
          pendingInits: slot.pendingInits.length,
          pendingCalls: slot.calls.filter((c) => c.status === "pending").length,
          registered: [
            ...(
              slot.frame as unknown as { _registeredFunctions: Map<string, unknown> }
            )._registeredFunctions.keys(),
          ],
          propSets: slot.propSets.map((p) => ({
            key: p.key,
            kind: p.kind,
            phase: p.phase,
            epoch: p.epoch,
            value: p.kind === "value" || p.kind === "attr" ? p.value : p.kind,
          })),
          props: slot.sdk?.isInitialized
            ? Object.fromEntries(
                Object.entries(slot.sdk.props)
                  .filter(
                    ([key]) =>
                      VALUE_KEYS.includes(key) ||
                      ATTR_KEYS.includes(key) ||
                      FN_KEYS.includes(key) ||
                      key === "burstFn" ||
                      key === "blob",
                  )
                  .map(([key, value]) => [key, safeValue(value)]),
              )
            : null,
          watchLog: slot.watchLog.map((changes) =>
            Object.fromEntries(
              Object.entries(changes).map(([key, pair]) => [
                key,
                [safeValue(pair[0]), safeValue(pair[1])],
              ]),
            ),
          ),
          hostLog: slot.hostLog,
          childLog: slot.childLog,
          expectedHostSeqs: slot.expectedHostSeqs,
          expectedChildSeqs: slot.expectedChildSeqs,
          oldChildLog: slot.oldChildLog,
          oldChildLogLength: slot.oldChildLogLength,
          propSetsStart: slot.propSetsStart,
          epoch: slot.epoch,
          readyEpoch: slot.readyEpoch,
          sdkLive: slot.sdkLive,
          calls: slot.calls,
          burstDelta: slot.burstDelta,
          srcChanged: slot.srcChanged,
          maxBufferTransfers: slot.bufferTransfers.reduce(
            (max, entry) => Math.max(max, entry.count),
            0,
          ),
          frameRegistry: (
            slot.frame as unknown as { __manager: { __functionRegistry: Map<unknown, unknown> } }
          ).__manager.__functionRegistry.size,
          framePending: (
            slot.frame as unknown as {
              __manager: { __pendingFunctionCalls: Map<unknown, unknown> };
            }
          ).__manager.__pendingFunctionCalls.size,
          sdkRegistry: slot.sdk?.isInitialized
            ? (
                slot.sdk as unknown as {
                  __functionManager: { __functionRegistry: Map<unknown, unknown> };
                }
              ).__functionManager.__functionRegistry.size
            : 0,
          sdkPending: slot.sdk?.isInitialized
            ? (
                slot.sdk as unknown as {
                  __functionManager: { __pendingFunctionCalls: Map<unknown, unknown> };
                }
              ).__functionManager.__pendingFunctionCalls.size
            : 0,
          settleDone: slot.settleDone,
          tornDown: slot.tornDown,
          channelDead: slot.channelDead,
          probed: slot.probed,
        },
      ]),
    ),
  close: (rig) => {
    for (const slot of rig.slots) {
      try {
        slot.sdk?.cleanup();
      } catch {
        // already cleaned
      }
      try {
        slot.frame.disconnectedCallback();
      } catch {
        // already cleaned
      }
    }
    for (const slot of rig.slots) slot.pendingInits = [];
  },
});

interface SlotSnap {
  oldPage: boolean;
  pageLoaded: boolean;
  connected: boolean;
  ready: boolean;
  hasSdk: boolean;
  sdkInitialized: boolean;
  initOutcome: string;
  pendingInits: number;
  pendingCalls: number;
  registered: string[];
  propSets: Array<{ key: string; kind: string; phase: string; epoch: number; value: unknown }>;
  epoch: number;
  props: Record<string, unknown> | null;
  watchLog: Array<Record<string, [unknown, unknown]>>;
  hostLog: EventRecord[];
  childLog: EventRecord[];
  expectedHostSeqs: number[];
  expectedChildSeqs: number[];
  calls: CallRecord[];
  oldChildLog: EventRecord[] | null;
  oldChildLogLength: number | null;
  propSetsStart: number;
  burstDelta: number | null;
  srcChanged: boolean;
  maxBufferTransfers: number;
  frameRegistry: number;
  framePending: number;
  sdkRegistry: number;
  sdkPending: number;
  settleDone: boolean;
  tornDown: boolean;
  channelDead: boolean;
  probed: boolean;
}

export default test<Act, null, { conv: typeof conv }>({
  id: "the conversation between the host and the page of a frame, in any order",
  maxSteps: 40,
  hosts: { conv },
  state: () => null,
  choices(w): Choice<Act>[] {
    const snap = w.snapshots.conv as Record<string, SlotSnap>;
    const choices: Choice<Act>[] = [
      choice<Act>({ op: "wait", ms: 20 }, 3),
      choice<Act>({ op: "wait", ms: 100 }, 3),
      choice<Act>({ op: "wait", ms: 700 }, 3),
      choice<Act>({ op: "wait", ms: 2000 }, 2),
      choice<Act>({ op: "wait", ms: 6000 }, 1),
      choice<Act>({ op: "settle" }, 4),
    ];
    for (let f = 0; f < 2; f += 1) {
      const s = snap[`slot${f}`];
      if (!s || s.tornDown) continue;
      const ready = s.ready && s.sdkInitialized;
      if (!s.pageLoaded && s.connected) choices.push(choice<Act>({ op: "load", f }, 2));
      // One more hello of the page: again while it waits, or still on its way
      // when it was answered, which the host tells by the id.
      if (s.hasSdk && !(s.sdkInitialized && s.oldPage))
        choices.push(choice<Act>({ op: "hello", f }, 3));
      if ((!s.hasSdk || s.initOutcome === "error") && !s.tornDown && s.connected)
        choices.push(choice<Act>({ op: "initPage", f }, 3));
      if (s.pendingInits > 0) {
        choices.push(choice<Act>({ op: "deliverInit", f, late: false }, 4));
        choices.push(choice<Act>({ op: "deliverInit", f, late: true }, 1));
        choices.push(choice<Act>({ op: "dropInit", f }, 1));
      }
      for (const key of [...VALUE_KEYS, ...ATTR_KEYS]) {
        const isAttr = ATTR_KEYS.includes(key);
        choices.push(
          isAttr
            ? choice<Act>({ op: "setAttr", f, key }, 2)
            : choice<Act>({ op: "setProp", f, key, kind: "value" }, 2),
        );
      }
      for (const key of FN_KEYS)
        choices.push(choice<Act>({ op: "setProp", f, key, kind: "fn" }, 2));
      choices.push(choice<Act>({ op: "setProp", f, key: "blob", kind: "buffer" }, 1));
      choices.push(choice<Act>({ op: "burst", f }, 1));
      for (const name of EVENT_NAMES) {
        if (!s.tornDown) {
          choices.push(choice<Act>({ op: "hostEmit", f, name, withFn: false }, 2));
          choices.push(choice<Act>({ op: "hostEmit", f, name, withFn: true }, 1));
        }
        if (s.sdkLive && s.sdkInitialized) {
          choices.push(choice<Act>({ op: "pageEmit", f, name, withFn: false }, 2));
          choices.push(choice<Act>({ op: "pageEmit", f, name, withFn: true }, 1));
        }
      }
      if (s.sdkLive && s.sdkInitialized && s.pendingCalls === 0) {
        for (const name of CHILD_FN_NAMES) {
          if (!s.registered.includes(name))
            choices.push(choice<Act>({ op: "register", f, name }, 2));
          else choices.push(choice<Act>({ op: "unregister", f, name }, 1));
        }
        for (const name of s.registered) {
          choices.push(choice<Act>({ op: "callChild", f, name, arg: "a1" }, 2));
        }
        for (const key of FN_KEYS) {
          if (s.props?.[key] !== "__function__") continue;
          choices.push(choice<Act>({ op: "callParent", f, key, arg: "a1" }, 2));
          choices.push(choice<Act>({ op: "callParent", f, key, arg: "fail" }, 1));
        }
        choices.push(choice<Act>({ op: "callGhost", f }, 1));
      }
      if (s.connected)
        for (const old of [false, true]) choices.push(choice<Act>({ op: "pageReload", f, old }, 1));
      if (s.connected) choices.push(choice<Act>({ op: "plainPage", f }, 1));
      if (s.connected) {
        for (const src of SRCS) {
          if (src !== s.props?.src) choices.push(choice<Act>({ op: "srcChange", f, src }, 1));
        }
        choices.push(choice<Act>({ op: "disconnect", f }, 1));
        choices.push(choice<Act>({ op: "move", f }, 1));
      }
      if (!s.connected && !s.tornDown) choices.push(choice<Act>({ op: "reconnect", f }, 2));
      if (s.connected && !s.tornDown) choices.push(choice<Act>({ op: "teardown", f }, 1));
      void ready;
    }
    return choices;
  },
  act(w, act) {
    w.hosts.conv.send(act);
  },
  check(w) {
    const snap = w.snapshots.conv as Record<string, SlotSnap>;
    // Prop and watch checks run after every step (acts flush, so the
    // snapshot is stable); the rest needs a settle.
    for (const [name, s] of Object.entries(snap)) {
      if (
        !s.probed ||
        s.channelDead ||
        !s.hasSdk ||
        !s.sdkInitialized ||
        !s.ready ||
        s.readyEpoch !== s.epoch
      )
        continue;
      // prop-lost: the page has the last value of each property set while
      // ready. In-flight sets (after INIT was captured, before READY) are
      // a defect of their own and are handled below.
      for (const key of [...VALUE_KEYS, ...ATTR_KEYS, ...FN_KEYS]) {
        const last = [...s.propSets].reverse().find((p) => p.key === key);
        if (
          !last ||
          last.phase !== "ready" ||
          last.epoch !== s.epoch ||
          last.kind === "buffer" ||
          !s.props
        )
          continue;
        if (last.kind === "fn") {
          assert(s.props[key] === "__function__", "prop-lost", `${name} ${key}`);
        } else if (last.kind === "value" || last.kind === "attr") {
          assert(
            s.props[key] === last.value,
            "prop-lost",
            `${name} ${key}: props ${JSON.stringify(s.props)} sets ${JSON.stringify(s.propSets)}`,
          );
        }
      }

      // change-not-told: every post-ready change reaches the watch, in
      // order. In-flight changes may also arrive here (flushed after
      // the taken INIT), so the expected ready changes must appear as a
      // subsequence.
      const epochSets = s.propSets.slice(s.propSetsStart ?? 0);
      const expected = epochSets.filter((p) => p.phase === "ready" && p.kind !== "buffer");
      let cursor = 0;
      for (const set of expected) {
        let found = false;
        while (cursor < s.watchLog.length) {
          const entry = s.watchLog[cursor++];
          const pair = entry[set.key];
          if (pair) {
            if (set.kind === "fn" && pair[0] === "__function__") found = true;
            else if (set.kind === "buffer" && pair[0] === "__buffer__") found = true;
            else if (pair[0] === set.value) found = true;
            if (found) break;
          }
        }
        assert(
          found,
          "change-not-told",
          `${name}: ${set.key} never told in ${JSON.stringify(s.watchLog)}`,
        );
      }
      // change-twice: what the watch says changed did change.
      for (const entry of s.watchLog) {
        for (const [key, [now, before]] of Object.entries(entry)) {
          // The settle sends the same probe each time.
          if (key === "__probe__" || now === "__function__" || now === "__buffer__") continue;
          assert(now !== before, "change-twice", `${name}: ${key} ${JSON.stringify(s.watchLog)}`);
        }
      }
    }

    if (!Object.values(snap).every((s) => s.settleDone)) return;

    // A live page that took an INIT (or should have) becomes ready, on
    // the port of the current page: a reload, a reconnect or a move
    // must not leave the host talking to the previous page.
    for (const [name, s] of Object.entries(snap)) {
      assert(!s.channelDead, "stale-port", `${name} channel dead`);
      if (s.hasSdk && s.connected)
        assert(s.sdkInitialized, "never-ready", `${name} sdk not initialized`);
      if (s.hasSdk && s.sdkInitialized) {
        assert(
          s.readyEpoch === s.epoch,
          "never-ready",
          `${name} epoch ${s.epoch} readyEpoch ${s.readyEpoch}`,
        );
      }
    }

    for (const [name, s] of Object.entries(snap)) {
      if (s.tornDown) {
        assert(s.frameRegistry === 0, "leak", `${name} frame registry ${s.frameRegistry}`);
        assert(s.framePending === 0, "leak", `${name} frame pending ${s.framePending}`);
        assert(s.sdkRegistry === 0, "leak", `${name} sdk registry ${s.sdkRegistry}`);
        assert(s.sdkPending === 0, "leak", `${name} sdk pending ${s.sdkPending}`);
        assert(
          s.registered.length === 0,
          "leak",
          `${name} registered ${JSON.stringify(s.registered)}`,
        );
      }
      if (!s.hasSdk || !s.sdkInitialized || !s.ready) continue;

      // Events, in order: the log's sequence numbers must equal the
      // expected ones, in the order the emitting side sent them.
      // One more or one less fails.
      assert(
        JSON.stringify(s.hostLog.map((e) => e.seq)) === JSON.stringify(s.expectedHostSeqs),
        "event-lost",
        `${name} hostLog ${JSON.stringify(s.hostLog.map((e) => e.seq))} vs ${JSON.stringify(s.expectedHostSeqs)}`,
      );
      assert(
        JSON.stringify(s.childLog.map((e) => e.seq)) === JSON.stringify(s.expectedChildSeqs),
        "event-lost",
        `${name} childLog ${JSON.stringify(s.childLog.map((e) => e.seq))} vs ${JSON.stringify(s.expectedChildSeqs)}`,
      );
      for (const entry of s.hostLog) {
        if (entry.withFn) {
          assert(entry.fnKind === "function", "event-lost", `${name} host fn token`);
          assert(
            entry.fnResult === `page-fn-${entry.seq}`,
            "wrong-answer",
            `${name} host fn result`,
          );
        }
      }

      // Calls end once, with the right answer or error.
      for (const call of s.calls) {
        assert(call.status === "settled", "call-lost", `${name} ${call.dir}:${call.name}`);
        if (call.expected.kind === "ok") {
          assert(
            call.actual?.kind === "ok" && call.actual.value === call.expected.value,
            "wrong-answer",
            `${name} ${call.dir}:${call.name} actual ${JSON.stringify(call.actual)}`,
          );
        } else {
          assert(
            call.actual?.kind === "error" &&
              (call.actual.message.includes(call.expected.message) ||
                (call.expected.or !== undefined && call.actual.message.includes(call.expected.or))),
            "wrong-answer",
            `${name} ${call.dir}:${call.name} actual ${JSON.stringify(call.actual)}`,
          );
        }
      }

      // A page that went away is not heard any more: the old SDK's log
      // must not grow after it was cleaned up.
      if (s.oldChildLog && s.oldChildLogLength !== null) {
        assert(
          s.oldChildLog.length === s.oldChildLogLength,
          "old-page-heard",
          `${name} old log grew from ${s.oldChildLogLength} to ${s.oldChildLogLength && s.oldChildLog.length}`,
        );
      }
    }

    // Defects, pinned so the run stays green until each one is fixed.
    for (const [name, s] of Object.entries(snap)) {
      if (s.tornDown) {
        assert(s.frameRegistry === 0, "leak", `${name} frame registry ${s.frameRegistry}`);
        assert(s.framePending === 0, "leak", `${name} frame pending ${s.framePending}`);
        assert(s.sdkRegistry === 0, "leak", `${name} sdk registry ${s.sdkRegistry}`);
        assert(s.sdkPending === 0, "leak", `${name} sdk pending ${s.sdkPending}`);
        assert(
          s.registered.length === 0,
          "leak",
          `${name} registered ${JSON.stringify(s.registered)}`,
        );
      }
      if (!s.hasSdk || !s.sdkInitialized || !s.ready) continue;
      for (const key of [...VALUE_KEYS, ...ATTR_KEYS, ...FN_KEYS]) {
        const last = [...s.propSets].reverse().find((p) => p.key === key);
        if (!last || !s.props) continue;
        if (last.phase === "in-flight") {
          // A change made after INIT was captured but before READY
          // reaches the page, flushed once READY lands.
          if (last.kind === "fn") {
            assert(s.props[key] === "__function__", "prop-lost-before-ready", `${name} ${key}`);
          } else if (
            (last.kind === "value" || last.kind === "attr") &&
            s.props[key] !== last.value
          ) {
            assert(false, "prop-lost-before-ready", `${name} ${key}`);
          }
        }
        // A set from a previous page epoch whose value the new page
        // never got: the new INIT carries the current values.
        if (last.phase === "ready" && last.epoch !== s.epoch) {
          if ((last.kind === "value" || last.kind === "attr") && s.props[key] !== last.value) {
            assert(false, "prop-lost-after-reload", `${name} ${key}`);
          }
          if (last.kind === "fn" && s.props[key] !== "__function__") {
            assert(false, "prop-lost-after-reload", `${name} ${key}`);
          }
        }
      }
      if (s.srcChanged && s.props) {
        for (const key of [...VALUE_KEYS, ...ATTR_KEYS]) {
          const last = [...s.propSets].reverse().find((p) => p.key === key);
          if (
            last &&
            (last.kind === "value" || last.kind === "attr") &&
            s.props[key] !== last.value
          ) {
            assert(false, "src-change-loses-props", `${name} ${key}`);
          }
        }
      }
      // Host events with a function, nested buffers in props, a burst of
      // re-sets of one function, and a buffer set twice are covered by
      // the unit tests of this brief: the model cannot force a GC, so
      // functions-pile-up is proven there with Bun.gc(true).
      if (s.childLog.some((e) => e.withFn && e.fnKind === "token")) {
        assert(false, "host-event-function-not-deserialized", `${name} child fn token`);
      }
      if (s.props) {
        const bufferSet = [...s.propSets].reverse().find((p) => p.kind === "buffer");
        if (bufferSet && bufferSet.phase === "ready" && s.props.blob !== "__buffer__") {
          assert(false, "arraybuffer-nested-lost", name);
        }
      }
      if (s.maxBufferTransfers >= 2) {
        assert(false, "arraybuffer-sent-twice", name);
      }
    }
  },
});
