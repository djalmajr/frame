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
});
