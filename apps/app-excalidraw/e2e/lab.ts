// A page to try the drawing by hand, and for the exploring agent (e2e.explore.config.ts):
// the file is a value in memory, and the panel shows what it has. The host does what an app
// does: it writes what the board tells, and gives the file again when another program
// changed it.
import "@zomme/frame";

interface Shape {
  id: string;
  type: string;
  text?: string;
  [key: string]: unknown;
}
interface Scene {
  appState?: Record<string, unknown>;
  elements?: Shape[];
  files?: Record<string, unknown>;
  by?: "person" | "assistant";
}
type Mode = "append" | "replace-selection" | "replace-all";
type Board = HTMLElement & {
  drawingData?: Scene & { from: "assistant" | "disk" };
  save?: (scene: Scene) => Promise<unknown>;
  applyMermaid(input: { mermaid: string; mode: Mode }): Promise<{
    ok: boolean;
    added: number;
    removed: number;
    error?: string;
  }>;
};

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const shape = (type: string, x: number, y: number, backgroundColor: string): Shape => ({
  id: `${type}-${crypto.randomUUID().slice(0, 8)}`,
  type,
  x,
  y,
  width: 120,
  height: 80,
  angle: 0,
  strokeColor: "#1e1e1e",
  backgroundColor,
  fillStyle: "solid",
  strokeWidth: 2,
  strokeStyle: "solid",
  roughness: 1,
  opacity: 100,
  groupIds: [],
  frameId: null,
  roundness: null,
  seed: 1,
  version: 1,
  versionNonce: 1,
  isDeleted: false,
  boundElements: [],
  updated: 1,
  link: null,
  locked: false,
});

let file: Scene = {
  appState: { viewBackgroundColor: "#ffffff" },
  elements: [shape("rectangle", 100, 100, "#a5d8ff"), shape("ellipse", 320, 100, "#ffc9c9")],
  files: {},
};
let board: Board;
let diagrams = 0;
/** How many times another program wrote the file: a change from before that is of an older one. */
let writes = 0;
let openings = 0;
/** The saves that are on their way, one after the other. */
let saving = Promise.resolve();

const say = (text: string) => {
  byId("last").textContent = text;
};

function showFile() {
  const { appState = {}, elements = [] } = file;
  byId("background").textContent = String(appState.viewBackgroundColor ?? "not set");
  byId("grid").textContent = appState.gridModeEnabled ? `on, size ${appState.gridSize}` : "off";
  byId("count").textContent = `${elements.length} ${elements.length === 1 ? "shape" : "shapes"}`;
  byId("shapes").replaceChildren(
    ...elements.map(({ type, text, backgroundColor }) => {
      const item = document.createElement("li");
      item.textContent = text ? `${type}: ${text}` : `${type}, fill ${backgroundColor}`;
      return item;
    }),
  );
}

function save(scene: Scene) {
  const speed = byId<HTMLSelectElement>("saving").value;
  const before = writes;
  const answer = saving.then(async () => {
    if (speed === "slow") await new Promise((done) => setTimeout(done, 3000));
    return write(scene, speed === "refuses" || before !== writes);
  });
  saving = answer.then(() => undefined);
  return answer;
}

/** As the app does: what was drawn over an older file is not written, and the board,
 *  which is told so, sends it again on top of the new one. */
function write({ by, ...scene }: Scene, isDropped: boolean) {
  if (isDropped) {
    say("The file did not take a change");
    return { ok: true, dropped: true };
  }
  file = scene;
  showFile();
  say(by === "assistant" ? "The assistant wrote the file" : "Your change is in the file");
  return { ok: true, dropped: false };
}

/** The file is read after the saves that are on their way. */
async function open() {
  board?.remove();
  openings += 1;
  const mine = openings;
  await saving;
  // Pressed again meanwhile: one board for one file.
  if (mine !== openings) return;
  board = document.createElement("z-frame") as Board;
  board.setAttribute("name", "excalidraw");
  board.setAttribute("sandbox", "allow-scripts allow-same-origin allow-popups allow-downloads");
  board.setAttribute("src", window.location.origin);
  board.setAttribute("pathname", "/index.html");
  board.style.cssText = "position:absolute;inset:0";
  board.save = save;
  board.drawingData = { ...file, from: "disk" };
  board.addEventListener("ready", () => say("The board is open"));
  byId("board").append(board);
}

/** Another program wrote the file: the board reads it again. */
function otherWrites(elements: Shape[]) {
  writes += 1;
  file = { ...file, elements };
  showFile();
  board.drawingData = { ...file, from: "disk" };
  say("Another program changed the file");
}

async function assistant(mode: Mode, mermaid?: string) {
  diagrams += 1;
  const source = mermaid ?? `flowchart LR\n  A[Start ${diagrams}] --> B[End ${diagrams}]`;
  const result = await board.applyMermaid({ mermaid: source, mode }).catch((error: Error) => ({
    ok: false,
    added: 0,
    removed: 0,
    error: error.message,
  }));
  say(
    result.ok
      ? `The assistant added ${result.added} and removed ${result.removed}`
      : `The assistant could not draw: ${result.error}`,
  );
}

const on = (id: string, action: () => unknown) => byId(id).addEventListener("click", action);

on("assistant-add", () => assistant("append"));
on("assistant-selection", () => assistant("replace-selection"));
on("assistant-all", () => assistant("replace-all"));
on("assistant-wrong", () => assistant("append", "flowchart LR\n  A[Start --> "));
on("other-adds", () =>
  otherWrites([...(file.elements ?? []), shape("rectangle", 100, 260, "#b2f2bb")]),
);
on("other-removes", () => otherWrites((file.elements ?? []).slice(0, -1)));
on("other-replaces", () =>
  otherWrites([shape("ellipse", 120, 120, "#ffec99"), shape("ellipse", 320, 120, "#ffec99")]),
);
on("other-empties", () => otherWrites([]));
on("reopen", open);

showFile();
open();
