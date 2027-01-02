import { test } from "@e2e-dev/web";
import { describe, expect } from "e2e";
import { expectGuestReady, expectReady, guestFrame, hostCall } from "./helpers";

const openReady = async (
  app: { open: (p: string) => Promise<void> },
  browser: unknown,
  screen: unknown,
) => {
  await app.open("/host.html");
  await hostCall(
    browser as never,
    `window.__host.mount({ src: "http://127.0.0.1:4322", pathname: "/guest.html" })`,
  );
  await expectReady(screen as never);
  await expectGuestReady(browser as never);
};

describe("ArrayBuffer", () => {
  test("an ArrayBuffer in an event, host to guest", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await hostCall(browser, `window.__host.emitBuffer()`);
    await expect(guestFrame(browser).getByTestId("guest-events")).toContainText(
      '"bytes": [ 1, 2, 3, 4 ]',
      {
        timeout: 10_000,
      },
    );
  });

  test("an ArrayBuffer in an event, guest to host", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await guestFrame(browser).getByRole("button", "Emit an event with an ArrayBuffer").tap();
    await expect(screen.getByTestId("host-events")).toContainText('"bytes": [ 5, 6, 7 ]', {
      timeout: 10_000,
    });
  });

  test(
    "an ArrayBuffer nested in an event object",
    { tags: ["known-defect"], fail: "nested transferable serializes to {} through flatted" },
    async ({ app, browser, screen }) => {
      await openReady(app, browser, screen);
      await hostCall(browser, `window.__host.emitBufferNested()`);
      await expect(guestFrame(browser).getByTestId("guest-events")).toContainText(
        '"bytes": [ 1, 2, 3, 4 ]',
        {
          timeout: 10_000,
        },
      );
    },
  );

  test(
    "an ArrayBuffer in a property",
    {
      tags: ["known-defect"],
      fail: "a prop value is nested in the props object, so it serializes to {} through flatted",
    },
    async ({ app, browser, screen }) => {
      await openReady(app, browser, screen);
      await hostCall(browser, `window.__host.setProp("binary", new Uint8Array([ 8, 9 ]).buffer)`);
      await expect(guestFrame(browser).getByTestId("guest-props")).toContainText(
        '"bytes": [ 8, 9 ]',
        {
          timeout: 10_000,
        },
      );
    },
  );
});
