import { type Browser, test } from "@e2e-dev/web";
import { describe, expect } from "e2e";

// Found by the exploring agent on the drawing lab (e2e/lab.html), with a file that takes
// 3 seconds to save: once it is calm, the file has what the board shows.

const BOARD = `document.querySelector("z-frame")`;
const onBoard = (browser: Browser) =>
  browser.evaluate<string[]>(
    `${BOARD}.getScene().then(({ elements }) => elements.filter((shape) => !shape.isDeleted).map(({ type, text }) => text ? type + ": " + text : type))`,
  );
const inFile = (browser: Browser) =>
  browser.evaluate<string[]>(
    `[...document.querySelectorAll("#shapes li")].map((item) => item.textContent.replace(/, fill .*/, ""))`,
  );
const undo = (browser: Browser) =>
  browser.evaluate(`(() => {
    const { contentDocument, contentWindow } = document.querySelector("z-frame iframe");
    contentDocument.querySelector(".excalidraw-container").dispatchEvent(
      new contentWindow.KeyboardEvent("keydown", { key: "z", code: "KeyZ", ctrlKey: true, bubbles: true, cancelable: true }),
    );
  })()`);

/** The person draws a rectangle, with the tool and the pointer of the editor. */
const draw = (browser: Browser) =>
  browser.evaluate(`(async () => {
    const { contentDocument: doc, contentWindow: win } = document.querySelector("z-frame iframe");
    const canvas = doc.querySelector("canvas.interactive");
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    const pause = () => new Promise((done) => setTimeout(done, 60));
    doc.querySelector('[data-testid="toolbar-rectangle"]').click();
    await pause();
    const fire = (type, x, y, buttons) => canvas.dispatchEvent(new win.PointerEvent(type, {
      pointerId: 1, pointerType: "mouse", isPrimary: true, button: type === "pointermove" ? -1 : 0,
      buttons, clientX: x, clientY: y, bubbles: true, cancelable: true, view: win,
    }));
    for (const [type, x, y, buttons] of [
      ["pointermove", 400, 400, 0], ["pointerdown", 400, 400, 1], ["pointermove", 450, 440, 1],
      ["pointermove", 500, 480, 1], ["pointerup", 500, 480, 0],
    ]) {
      fire(type, x, y, buttons);
      await pause();
    }
  })()`);

/** The board and the file have `shapes`, and still do after two slow saves. */
async function expectCalm(browser: Browser, shapes: string[]) {
  const both = async () => ({ board: await onBoard(browser), file: await inFile(browser) });
  const expected = { board: shapes, file: shapes };
  await expect.poll(both, { timeout: 20_000 }).toEqual(expected);
  for (let i = 0; i < 2; i += 1) {
    await browser.evaluate("new Promise((done) => setTimeout(done, 3500))");
  }
  expect(await both()).toEqual(expected);
}

describe("the drawing lab", () => {
  for (const { button, theirs } of [
    {
      button: "Another program replaces the file with two circles",
      theirs: ["ellipse", "ellipse"],
    },
    { button: "Another program empties the file", theirs: [] },
  ]) {
    // The save takes 3 seconds. After it, the stroke is in the file that they replace.
    for (const wait of [0, 1000, 2000]) {
      test(`${button}, ${wait} ms after a stroke that is still being saved: the board has the file and the stroke`, async ({
        app,
        browser,
        screen,
      }) => {
        await app.open("/e2e/lab.html");
        await expect(screen.getByTestId("last")).toHaveText("The board is open", {
          timeout: 30_000,
        });
        await expect
          .poll(() => onBoard(browser), { timeout: 10_000 })
          .toEqual(["rectangle", "ellipse"]);
        await screen.getByLabel("Saving").selectOption({ value: "slow" });
        await draw(browser);
        await expect.poll(() => onBoard(browser)).toHaveLength(3);
        await browser.evaluate(`new Promise((done) => setTimeout(done, ${wait}))`);
        await screen.getByRole("button", button).tap();
        await expectCalm(browser, [...theirs, "rectangle"]);
        const reopen = screen.getByRole("button", "Close the board and open the file again");
        await reopen.tap();
        await reopen.tap();
        await expect(screen.getByTestId("last")).toHaveText("The board is open", {
          timeout: 30_000,
        });
        await expectCalm(browser, [...theirs, "rectangle"]);
      });
    }
  }

  for (const wait of [0, 500, 1500, 3500]) {
    test(`a diagram in place of the whole drawing, and an undo ${wait} ms after it, with a slow file`, async ({
      app,
      browser,
      screen,
    }) => {
      await app.open("/e2e/lab.html");
      await expect(screen.getByTestId("last")).toHaveText("The board is open", { timeout: 30_000 });
      await expect
        .poll(() => onBoard(browser), { timeout: 10_000 })
        .toEqual(["rectangle", "ellipse"]);
      await screen.getByRole("button", "The assistant adds a diagram").tap();
      await expect.poll(async () => (await inFile(browser)).length).toBeGreaterThan(2);
      const before = await inFile(browser);
      await screen.getByLabel("Saving").selectOption({ value: "slow" });
      await screen.getByRole("button", "The assistant replaces the whole drawing").tap();
      await expect.poll(() => onBoard(browser)).toContain("text: Start 2");
      await browser.evaluate(`new Promise((done) => setTimeout(done, ${wait}))`);
      await undo(browser);
      await expect.poll(() => onBoard(browser)).toEqual(before);
      await expect.poll(() => inFile(browser), { timeout: 20_000 }).toEqual(before);
      // Longer than two saves: nothing comes after it.
      for (let i = 0; i < 2; i += 1) {
        await browser.evaluate("new Promise((done) => setTimeout(done, 3500))");
      }
      expect(await inFile(browser)).toEqual(before);
      expect(await onBoard(browser)).toEqual(before);
    });
  }
});
