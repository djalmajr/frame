// Angular e2e host: the plain <z-frame> element (this package has no
// host component), with a guest on another port, and the visible lists
// of what it received.
import "@zomme/frame";

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector) as T;

const events: unknown[] = [];
const calls: unknown[] = [];
const errors: unknown[] = [];
let frame: HTMLElement | null = null;

const render = (id: string, value: unknown) => {
  const el = document.getElementById(id);
  if (el) el.textContent = JSON.stringify(value, null, 2);
};

const setStatus = (text: string) => {
  const el = document.getElementById("angular-status");
  if (el) el.textContent = text;
};

const recordEvent = (name: string, data: unknown) => {
  events.push({ name, data });
  render("angular-events", events);
};

const attach = (el: HTMLElement) => {
  el.addEventListener("ready", () => setStatus("ready"));
  el.addEventListener("error", (event) => {
    const detail = (event as CustomEvent).detail as { message?: string } | undefined;
    errors.push({ message: detail?.message ?? String(detail) });
    render("angular-errors", errors);
    setStatus("error");
  });
  for (const name of ["navigate", "hello", "route-change"]) {
    el.addEventListener(name, (event) => recordEvent(name, (event as CustomEvent).detail));
  }
};

const setProp = (name: string, value: unknown) => {
  if (frame) (frame as unknown as Record<string, unknown>)[name] = value;
};

const saveV1 = async (payload: unknown) => {
  calls.push({ kind: "save", version: 1, payload });
  render("angular-calls", calls);
  return { ok: true, from: "host", version: 1 };
};

const saveV2 = async (payload: unknown) => {
  calls.push({ kind: "save", version: 2, payload });
  render("angular-calls", calls);
  return { ok: true, from: "host", version: 2 };
};

const createFrame = (src: string): HTMLElement => {
  const el = document.createElement("z-frame");
  el.id = "the-frame";
  el.setAttribute("name", "angular-guest");
  el.setAttribute("src", src);
  el.setAttribute("pathname", "/angular-guest.html");
  el.setAttribute("theme", "light");
  el.setAttribute("api-url", "https://api.example.com");
  attach(el);
  document.querySelector("#slot")?.append(el);
  // Properties go on before the element is connected, so they ride INIT.
  (el as unknown as Record<string, unknown>).count = 2;
  (el as unknown as Record<string, unknown>).user = { name: "Ada", role: "admin" };
  (el as unknown as Record<string, unknown>).save = saveV1;
  (el as unknown as Record<string, unknown>).enabled = true;
  (el as unknown as Record<string, unknown>).allow = "microphone";
  (el as unknown as Record<string, unknown>).apiUrl = "https://api.example.com";
  return el;
};

const mount = (src = "http://127.0.0.1:4322") => {
  if (frame) frame.remove();
  frame = createFrame(src);
  setStatus("loading");
};

const callGuest = async () => {
  try {
    const value = await (frame as unknown as Record<string, (v: unknown) => Promise<unknown>>).echo(
      "hello",
    );
    calls.push({ kind: "echo", result: value });
    render("angular-calls", calls);
  } catch (error) {
    calls.push({ kind: "echo", error: (error as Error).message });
    render("angular-calls", calls);
  }
};

const emitToGuest = () => {
  (frame as unknown as { emit: (n: string, d?: unknown) => void }).emit("from-host", {
    hello: "world",
  });
};

const build = () => {
  const root = document.createElement("div");
  root.innerHTML = `
    <h1>Frame Angular e2e host</h1>
    <p>Status: <span data-testid="angular-status" id="angular-status">loading</span></p>
    <button type="button" id="btn-theme">Change the theme to dark</button>
    <button type="button" id="btn-user">Change the user and the save function</button>
    <button type="button" id="btn-echo">Call the guest echo function</button>
    <button type="button" id="btn-emit">Emit an event to the guest</button>
    <button type="button" id="btn-remove-user">Remove the user</button>
    <button type="button" id="btn-unmount">Unmount the frame</button>
    <button type="button" id="btn-remount">Mount the frame again</button>
    <button type="button" id="btn-reload">Load the guest again</button>
    <button type="button" id="btn-missing">Load a missing page</button>
    <div id="slot"></div>
    <h2>Events from the guest</h2>
    <pre data-testid="angular-events" id="angular-events">[]</pre>
    <h2>Calls this page answered or made</h2>
    <pre data-testid="angular-calls" id="angular-calls">[]</pre>
    <h2>Errors</h2>
    <pre data-testid="angular-errors" id="angular-errors">[]</pre>
  `;
  document.body.append(root);
  $("#btn-theme")?.addEventListener("click", () => setProp("theme", "dark"));
  $("#btn-user")?.addEventListener("click", () => {
    setProp("user", { name: "Bob", role: "editor" });
    setProp("save", saveV2);
  });
  $("#btn-echo")?.addEventListener("click", () => void callGuest());
  $("#btn-emit")?.addEventListener("click", emitToGuest);
  $("#btn-remove-user")?.addEventListener("click", () => setProp("user", undefined));
  $("#btn-unmount")?.addEventListener("click", () => {
    frame?.remove();
    frame = null;
  });
  $("#btn-remount")?.addEventListener("click", () => mount());
  $("#btn-reload")?.addEventListener("click", () => mount());
  $("#btn-missing")?.addEventListener("click", () =>
    mount("http://127.0.0.1:4322/no-such-page.html"),
  );
  mount();
};

build();

(window as unknown as Record<string, unknown>).__angularHost = {
  get element() {
    return document.querySelector("z-frame");
  },
};
