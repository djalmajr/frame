// Small host page for the e2e of this app: a real <z-frame> (from
// @zomme/frame, as Markdraw's excalidraw-frame.tsx uses it), a scene it
// pushes, and what `save` received. No product logic lives here.
import "@zomme/frame";

interface Scene {
  appState?: Record<string, unknown>;
  elements?: unknown[];
  files?: Record<string, unknown>;
}

const original = {
  id: "original",
  type: "rectangle",
  x: 20,
  y: 20,
  width: 60,
  height: 40,
  angle: 0,
  strokeColor: "#1e1e1e",
  backgroundColor: "transparent",
  fillStyle: "solid",
  strokeWidth: 2,
  strokeStyle: "solid",
  roughness: 1,
  opacity: 100,
  groupIds: [],
  frameId: null,
  index: "a0",
  roundness: null,
  seed: 1,
  version: 1,
  versionNonce: 1,
  isDeleted: false,
  boundElements: [],
  updated: 1,
  link: null,
  locked: false,
};

const initial: Scene = {
  appState: { viewBackgroundColor: "#ffffff" },
  elements: [original],
  files: {},
};

const saves: Scene[] = [];
const status = document.querySelector<HTMLElement>('[data-testid="status"]')!;
const savesEl = document.querySelector<HTMLElement>('[data-testid="saves"]')!;
const idleEl = document.querySelector<HTMLElement>('[data-testid="idle-checked"]')!;

const render = () => {
  savesEl.textContent = JSON.stringify(saves);
  status.textContent = `saves=${saves.length} ready`;
};

const frameEl = document.createElement("z-frame");
frameEl.setAttribute("name", "excalidraw");
frameEl.setAttribute("sandbox", "allow-scripts allow-same-origin");
frameEl.setAttribute("src", window.location.origin);
frameEl.setAttribute("pathname", "/index.html");
frameEl.style.cssText = "width:100%;height:100%;border:0;display:block";
(document.querySelector("#frame") as HTMLElement).append(frameEl);

(frameEl as unknown as Record<string, unknown>).save = async (scene: Scene) => {
  saves.push(scene);
  render();
  return { ok: true };
};

frameEl.addEventListener("ready", () => {
  (frameEl as unknown as Record<string, unknown>).drawingData = initial;
  // Past the 80 ms send delay and the 1 s repeat after a load: a load that
  // is told back would already be in `saves`.
  setTimeout(() => {
    idleEl.textContent = "idle-checked";
  }, 1600);
});

(window as unknown as Record<string, unknown>).__host = {
  push: (scene: Scene) => {
    (frameEl as unknown as Record<string, unknown>).drawingData = scene;
  },
  saves,
  initial,
};

render();
