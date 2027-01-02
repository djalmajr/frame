import { test } from "@e2e-dev/web";
import { describe, expect } from "e2e";

// The real page of the drawing, in a real <z-frame> (e2e/host.ts): what the person does
// gets to the host, and what the host gives does not come back. `sync.test.ts` and
// `changes.tear.ts` have the order of things; here is what only the editor can prove.

interface Saved {
  background: string;
  shapes: { id: string; x: number }[];
}
type Browser = { evaluate<T>(fn: string): Promise<T> };

const saves = (browser: Browser) =>
  browser.evaluate<Saved[]>(
    `window.__host.saves.map((scene) => ({
      background: scene.appState.viewBackgroundColor,
      shapes: scene.elements.map(({ id, x }) => ({ id, x })),
    }))`,
  );
// Fields that are `undefined` arrive as they are, and only JSON leaves the page.
const rawSaves = (browser: Browser) =>
  browser.evaluate(`JSON.parse(JSON.stringify(window.__host.saves))`);
const DRAWING = `(document.querySelector("z-frame").shadowRoot ?? document).querySelector("iframe") ?? document.querySelector("iframe")`;

describe("the drawing tells every change of the person", () => {
  test.beforeEach(async ({ app, screen }) => {
    await app.open("/e2e/host.html");
    // Later than a scene that comes back by mistake.
    await expect(screen.getByTestId("idle-checked")).toHaveText("idle-checked", {
      timeout: 20_000,
    });
  });

  test("a drawing that only opens tells nothing, also with a pan and a zoom", async ({
    browser,
  }) => {
    await browser.mouse.move(700, 500);
    await browser.mouse.wheel(0, 200);
    const zoom = await browser.evaluate<string>(`(async () => {
      const page = (${DRAWING}).contentDocument;
      page.querySelector(".zoom-in-button").click();
      const label = () => page.querySelector(".reset-zoom-button").textContent;
      for (let i = 0; i < 100 && label() === "100%"; i += 1) await new Promise((done) => setTimeout(done, 20));
      // Nothing comes: only the time that a change waits, with a lot of room, can tell it.
      await new Promise((done) => setTimeout(done, 500));
      return label();
    })()`);
    expect(zoom).toBe("110%");
    expect(await saves(browser as never)).toEqual([]);
  });

  test("the background alone gets to the host", async ({ browser }) => {
    await browser.evaluate(`(async () => {
      const page = (${DRAWING}).contentDocument;
      const get = async (selector) => {
        for (let i = 0; i < 100; i += 1) {
          const found = [...page.querySelectorAll(selector)].at(-1);
          if (found) return found;
          await new Promise((done) => setTimeout(done, 20));
        }
        throw new Error("not there: " + selector);
      };
      (await get('[data-testid="main-menu-trigger"]')).click();
      (await get('[data-testid^="color-top-pick-"]')).click();
      return null;
    })()`);
    await expect
      .poll(async () => (await saves(browser as never)).length, { timeout: 5_000 })
      .toBeGreaterThan(0);
    const last = (await saves(browser as never)).at(-1)!;
    expect(last.background).not.toBe("#ffffff");
    expect(last.shapes.map(({ id }) => id)).toEqual(["original"]);
  });

  test("a shape moved right before a scene without it stays, and gets to the host", async ({
    browser,
  }) => {
    // Draw one, which stays selected. The pointer of the engine makes no shape in the frame.
    await browser.evaluate(`(async () => {
      const { contentDocument: page, contentWindow: { PointerEvent: Pointer } } = (${DRAWING});
      const canvas = page.querySelector("canvas.interactive");
      // The browser does not know this pointer.
      canvas.setPointerCapture = canvas.releasePointerCapture = () => {};
      const fire = async (type, x, y, buttons) => {
        canvas.dispatchEvent(new Pointer(type, {
          pointerId: 1, pointerType: "mouse", isPrimary: true, button: type === "pointermove" ? -1 : 0,
          buttons, clientX: x, clientY: y, bubbles: true, cancelable: true,
        }));
        await new Promise((done) => setTimeout(done, 60));
      };
      page.querySelector('[data-testid="toolbar-rectangle"]').click();
      await fire("pointermove", 600, 400, 0);
      await fire("pointerdown", 600, 400, 1);
      await fire("pointermove", 660, 440, 1);
      await fire("pointermove", 720, 480, 1);
      await fire("pointerup", 720, 480, 0);
      return null;
    })()`);
    await expect
      .poll(async () => (await saves(browser as never)).at(-1)?.shapes.length, { timeout: 5_000 })
      .toBe(2);
    // The page takes what it sent in the last 300 ms as not known by the host, and keeps it
    // for that reason alone.
    await browser.evaluate(`new Promise((done) => setTimeout(done, 500))`);
    const mine = (await saves(browser as never))
      .at(-1)!
      .shapes.find(({ id }) => id !== "original")!;
    const count = (await saves(browser as never)).length;
    // Move it with the keyboard, and in the same moment comes a scene without it.
    const sent = await browser.evaluate<number>(`(() => {
      const frame = (${DRAWING});
      const { KeyboardEvent: Key } = frame.contentWindow;
      for (const type of ["keydown", "keyup"]) {
        frame.contentDocument.querySelector(".excalidraw-container").dispatchEvent(
          new Key(type, { key: "ArrowRight", code: "ArrowRight", bubbles: true, cancelable: true }),
        );
      }
      window.__host.push(window.__host.initial);
      return window.__host.saves.length;
    })()`);
    expect(sent).toBe(count);
    await expect
      .poll(async () => (await saves(browser as never)).length, { timeout: 5_000 })
      .toBeGreaterThan(count);
    const last = (await saves(browser as never)).at(-1)!;
    expect(last.shapes.map(({ id }) => id).sort()).toEqual(["original", mine.id].sort());
    expect(last.shapes.find(({ id }) => id === mine.id)!.x).toBeGreaterThan(mine.x);
  });

  // Two shapes with the same `index` go in the order of their names, and the new ones have
  // names by chance: `~` comes after all of them. The middle one comes before the first one.
  test("three shapes, the middle one deleted, a new diagram and two undos: it is in the middle again", async ({
    browser,
  }) => {
    const [a, b, c] = ["~3", "~1", "~2"];
    const run = (body: string) =>
      browser.evaluate(`(async () => {
      const frame = (${DRAWING});
      const wait = (ms) => new Promise((done) => setTimeout(done, ms));
      ${body}
      await wait(300);
      const { elements } = await document.querySelector("z-frame").getScene();
      return elements.map(({ id }) => id);
    })()`);
    const press = (init: object) =>
      run(`
      for (const type of ["keydown", "keyup"]) {
        const event = new frame.contentWindow.KeyboardEvent(type, { bubbles: true, cancelable: true, ...${JSON.stringify(init)} });
        frame.contentDocument.querySelector(".excalidraw-container").dispatchEvent(event);
      }`);
    const undo = () => press({ key: "z", code: "KeyZ", ctrlKey: true });
    expect(
      await run(`
      const original = window.__host.initial.elements[0];
      const shape = (id, x, index) => ({ ...original, id, x, y: 100, index, backgroundColor: "#ffc9c9", version: 3 });
      window.__host.push({ appState: {}, elements: [shape("${a}", 100, "a0"), shape("${b}", 300, "a1"), shape("${c}", 500, "a2")], files: {} });
    `),
    ).toEqual([a, b, c]);
    // A drag around the middle one selects it.
    await run(`
      const canvas = frame.contentDocument.querySelector("canvas.interactive");
      canvas.setPointerCapture = canvas.releasePointerCapture = () => {};
      for (const [type, x, y, buttons] of [["down", 290, 90, 1], ["move", 340, 120, 1], ["move", 370, 150, 1], ["up", 370, 150, 0]]) {
        canvas.dispatchEvent(new frame.contentWindow.PointerEvent("pointer" + type, {
          pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons, clientX: x, clientY: y, bubbles: true, cancelable: true,
        }));
        await wait(60);
      }`);
    expect(await press({ key: "Delete", code: "Delete" })).toEqual([a, c]);
    const diagram = await run(
      `await document.querySelector("z-frame").applyMermaid({ mermaid: "graph TD\\n  A --> B", mode: "replace-all" });`,
    );
    expect(diagram).toHaveLength(5);
    expect(diagram).not.toContain(a);
    expect(await undo()).toEqual([a, c]);
    expect(await undo()).toEqual([a, b, c]);
    // And the host gets them in this order.
    await expect
      .poll(async () => (await saves(browser as never)).at(-1)?.shapes.map(({ id }) => id))
      .toEqual([a, b, c]);
  });

  test("a scene from the assistant is one step of the undo, and the same shapes from the disk are none", async ({
    browser,
  }) => {
    const run = (body: string) =>
      browser.evaluate(`(async () => {
      const frame = (${DRAWING});
      const wait = (ms) => new Promise((done) => setTimeout(done, ms));
      ${body}
      await wait(300);
      const { elements } = await document.querySelector("z-frame").getScene();
      return elements.map(({ id, x }) => \`\${id} at \${x}\`);
    })()`);
    const undo = () =>
      run(`
      for (const type of ["keydown", "keyup"]) {
        const event = new frame.contentWindow.KeyboardEvent(type, { bubbles: true, cancelable: true, key: "z", code: "KeyZ", ctrlKey: true });
        frame.contentDocument.querySelector(".excalidraw-container").dispatchEvent(event);
      }`);
    const generated = (from: string, x: number) =>
      run(`
      const original = window.__host.initial.elements[0];
      const shape = (id, x, nonce) => ({ ...original, id, x, y: 100, index: undefined, version: 1, versionNonce: nonce });
      window.__host.push({ appState: {}, elements: [shape("el-1", ${x}, 1), shape("el-2", ${x + 200}, 2)], files: {}, from: ${JSON.stringify(from)} });
    `);
    const start = await run("");
    const first = ["el-1 at 100", "el-2 at 300"];
    const second = ["el-1 at 500", "el-2 at 700"];
    // Each diagram begins again at the same ids.
    expect(await generated("assistant", 100)).toEqual(first);
    expect(await generated("assistant", 500)).toEqual(second);
    expect(await undo()).toEqual(first);
    expect(await undo()).toEqual(start);
    expect(await generated("disk", 500)).toEqual(second);
    expect(await undo()).toEqual(second);
  });

  test("the report of a diagram says it was the assistant", async ({ browser }) => {
    await browser.evaluate(`(async () => {
      await document.querySelector("z-frame").applyMermaid({ mermaid: "graph TD\\n  A --> B", mode: "append" });
      await new Promise((done) => setTimeout(done, 300));
      return null;
    })()`);
    const all = (await rawSaves(browser as never)) as { by?: string }[];
    const last = all.at(-1);
    expect(last?.by).toBe("assistant");
  });

  test("an old drawing that the canvas corrects on opening tells nothing", async ({ browser }) => {
    await browser.evaluate(`(async () => {
      const original = window.__host.initial.elements[0];
      window.__host.push({
        appState: { viewBackgroundColor: "#ffffff" },
        elements: [
          { ...original, id: "old-rect", width: 0, height: 0, index: "a0" },
          { ...original, id: "old-line", type: "line", x: 50, y: 60, width: 80, height: 60, points: [[10, 10], [80, 60]], index: "a1" },
        ],
        files: {},
        from: "disk",
      });
      await new Promise((done) => setTimeout(done, 500));
      return null;
    })()`);
    expect(await saves(browser as never)).toEqual([]);
  });
});
