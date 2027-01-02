// Angular routes host: the plain <z-frame> element, with the pathname
// under the host's control and every navigate event shown in order.
import "@zomme/frame";

let frame: HTMLElement | null = null;
const navigations: unknown[] = [];
let pathname = "/angular-routes-guest.html";

const render = (id: string, value: unknown) => {
  const el = document.getElementById(id);
  if (el) el.textContent = JSON.stringify(value, null, 2);
};

const setStatus = (text: string) => {
  const el = document.getElementById("angular-routes-status");
  if (el) el.textContent = text;
};

const setPathname = (path: string) => {
  pathname = path;
  const el = document.getElementById("angular-routes-pathname");
  if (el) el.textContent = path;
  frame?.setAttribute("pathname", path);
};

const mount = () => {
  if (frame) frame.remove();
  frame = document.createElement("z-frame");
  frame.setAttribute("name", "angular-routes-guest");
  frame.setAttribute("src", "http://127.0.0.1:4322");
  frame.setAttribute("pathname", pathname);
  frame.addEventListener("ready", () => setStatus("ready"));
  frame.addEventListener("error", () => setStatus("error"));
  frame.addEventListener("navigate", (event) => {
    const detail = (event as CustomEvent).detail as { path?: string };
    navigations.push(detail);
    render("angular-routes-navigations", navigations);
    // The host sends the path back, as a real shell would.
    if (detail.path) setPathname(detail.path);
  });
  document.querySelector("#slot")?.append(frame);
  setStatus("loading");
};

const build = () => {
  const root = document.createElement("div");
  root.innerHTML = `
    <h1>Frame Angular routes e2e host</h1>
    <p>Status: <span data-testid="angular-routes-status" id="angular-routes-status">loading</span></p>
    <p>Pathname: <span data-testid="angular-routes-pathname" id="angular-routes-pathname">${pathname}</span></p>
    <button type="button" id="btn-about">Go to /about</button>
    <button type="button" id="btn-settings">Go to /settings</button>
    <button type="button" id="btn-blocked">Go to /blocked</button>
    <button type="button" id="btn-refused">Go to /refused</button>
    <button type="button" id="btn-unmount">Unmount the frame</button>
    <button type="button" id="btn-remount">Mount the frame again</button>
    <div id="slot"></div>
    <h2>Navigate events from the guest</h2>
    <pre data-testid="angular-routes-navigations" id="angular-routes-navigations">[]</pre>
  `;
  document.body.append(root);
  document.getElementById("btn-about")?.addEventListener("click", () => setPathname("/about"));
  document
    .getElementById("btn-settings")
    ?.addEventListener("click", () => setPathname("/settings"));
  document.getElementById("btn-blocked")?.addEventListener("click", () => setPathname("/blocked"));
  document.getElementById("btn-refused")?.addEventListener("click", () => setPathname("/refused"));
  document.getElementById("btn-unmount")?.addEventListener("click", () => {
    frame?.remove();
    frame = null;
  });
  document.getElementById("btn-remount")?.addEventListener("click", mount);
  mount();
};

build();

(window as unknown as Record<string, unknown>).__angularRoutesHost = {
  setPathname: (path: string) => {
    const el = document.querySelector("z-frame");
    if (el) el.setAttribute("pathname", path);
  },
  get pathname() {
    return document.querySelector("z-frame")?.getAttribute("pathname");
  },
  get navigations() {
    return document.querySelector('[data-testid="angular-routes-navigations"]')?.textContent;
  },
};
