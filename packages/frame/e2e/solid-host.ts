// Solid host page: the <Frame> wrapper from @zomme/frame-solid, a guest on
// another port, and the visible lists of what it received.
import { Frame } from "@zomme/frame-solid";
import { createSignal } from "solid-js";
import { render } from "solid-js/web";

const events: unknown[] = [];
const calls: unknown[] = [];
const [theme, setTheme] = createSignal("light");
let frameEl: HTMLElement | null = null;
let statusEl: HTMLElement | null = null;

const renderLists = () => {
  const eventsEl = document.querySelector<HTMLElement>('[data-testid="solid-events"]');
  if (eventsEl) eventsEl.textContent = JSON.stringify(events, null, 2);
  const callsEl = document.querySelector<HTMLElement>('[data-testid="solid-calls"]');
  if (callsEl) callsEl.textContent = JSON.stringify(calls, null, 2);
};

const setStatus = (text: string) => {
  if (statusEl) statusEl.textContent = text;
};

const mountFrame = () => {
  setStatus("loading");
  frameEl = Frame({
    get name() {
      return "guest";
    },
    get src() {
      return "http://127.0.0.1:4322";
    },
    get pathname() {
      return "/solid-guest.html";
    },
    get theme() {
      return theme();
    },
    get count() {
      return 3;
    },
    get save() {
      return async (payload: unknown) => {
        calls.push({ kind: "save", payload });
        renderLists();
        return { ok: true, from: "host" };
      };
    },
    onReady: () => setStatus("ready"),
    onError: () => setStatus("error"),
    onHello: (event: Event) => {
      events.push((event as CustomEvent).detail);
      renderLists();
    },
  });
  holder.append(frameEl);
};

const holder = document.createElement("div");

function App() {
  const title = document.createElement("h1");
  title.textContent = "Frame Solid e2e host";
  statusEl = document.createElement("span");
  statusEl.dataset.testid = "solid-status";
  statusEl.textContent = "loading";
  const statusLine = document.createElement("p");
  statusLine.textContent = "Status: ";
  statusLine.append(statusEl);

  const themeButton = document.createElement("button");
  themeButton.type = "button";
  themeButton.dataset.testid = "change-theme";
  themeButton.textContent = "Change the theme to dark";
  themeButton.addEventListener("click", () => setTheme("dark"));

  const callButton = document.createElement("button");
  callButton.type = "button";
  callButton.dataset.testid = "call-guest";
  callButton.textContent = "Call the guest echo function";
  callButton.addEventListener("click", () => {
    void (frameEl as unknown as Record<string, (v: unknown) => Promise<unknown>>)
      .echo("hello")
      .then((value) => {
        calls.push({ kind: "echo", result: value });
        renderLists();
      })
      .catch((error: Error) => {
        calls.push({ kind: "echo", error: error.message });
        renderLists();
      });
  });

  const unmountButton = document.createElement("button");
  unmountButton.type = "button";
  unmountButton.dataset.testid = "unmount";
  unmountButton.textContent = "Unmount the frame";
  unmountButton.addEventListener("click", () => {
    frameEl?.remove();
    frameEl = null;
  });

  const remountButton = document.createElement("button");
  remountButton.type = "button";
  remountButton.dataset.testid = "remount";
  remountButton.textContent = "Mount the frame again";
  remountButton.addEventListener("click", () => {
    if (!frameEl) mountFrame();
  });

  const eventsTitle = document.createElement("h2");
  eventsTitle.textContent = "Events from the guest";
  const eventsPre = document.createElement("pre");
  eventsPre.dataset.testid = "solid-events";
  const callsTitle = document.createElement("h2");
  callsTitle.textContent = "Calls this page answered or made";
  const callsPre = document.createElement("pre");
  callsPre.dataset.testid = "solid-calls";

  mountFrame();
  const root = document.createElement("div");
  root.append(
    title,
    statusLine,
    themeButton,
    callButton,
    unmountButton,
    remountButton,
    holder,
    eventsTitle,
    eventsPre,
    callsTitle,
    callsPre,
  );
  return root;
}

render(App, document.getElementById("root") as HTMLElement);
