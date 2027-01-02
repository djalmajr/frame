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

describe("events in both directions", () => {
  test("host to guest with data", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await hostCall(browser, `window.__host.emitEvent("from-host", { hello: "world" })`);
    await expect(guestFrame(browser).getByTestId("guest-events")).toContainText(
      '"hello": "world"',
      {
        timeout: 10_000,
      },
    );
  });

  test("guest to host with data", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await guestFrame(browser).getByRole("button", "Emit a hello event to the host").tap();
    await expect(screen.getByTestId("host-events")).toContainText('"hello": "world"', {
      timeout: 10_000,
    });
  });

  test("host to guest with a function in the data", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await hostCall(browser, `window.__host.emitWithCallback("with-callback")`);
    await expect(guestFrame(browser).getByTestId("guest-callback-results")).toContainText(
      "host-saw:from-guest",
      {
        timeout: 10_000,
      },
    );
  });

  test("host to guest with Date, Map, Set, RegExp and typed arrays", async ({
    app,
    browser,
    screen,
  }) => {
    await openReady(app, browser, screen);
    await hostCall(browser, `window.__host.emitRich()`);
    await expect(guestFrame(browser).getByTestId("guest-events")).toContainText(
      '"date": "2027-01-02T00:00:00.000Z"',
      { timeout: 10_000 },
    );
    await expect(guestFrame(browser).getByTestId("guest-events")).toContainText(
      '"map": [ [ "k", 1 ] ]',
      {
        timeout: 10_000,
      },
    );
    await expect(guestFrame(browser).getByTestId("guest-events")).toContainText(
      '"set": [ "a", "b" ]',
      { timeout: 10_000 },
    );
    await expect(guestFrame(browser).getByTestId("guest-events")).toContainText(
      '"regexp": "ab+c"',
      { timeout: 10_000 },
    );
    await expect(guestFrame(browser).getByTestId("guest-events")).toContainText(
      '"bytes": [ 1, 2, 3 ]',
      { timeout: 10_000 },
    );
  });

  test("host to guest with the error of a cancelled request", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await hostCall(browser, `window.__host.emitCancelled()`);
    const events = guestFrame(browser).getByTestId("guest-events");
    await expect(events).toContainText('"name": "AbortError"', { timeout: 10_000 });
    await expect(events).toContainText('"name": "TypeError"');
    await expect(events).toContainText("beside the error");
  });

  test("host to guest with a function inside a Map", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await hostCall(browser, `window.__host.emitMapCallback()`);
    await expect(guestFrame(browser).getByTestId("guest-callback-results")).toContainText(
      "host-saw:from-guest",
      {
        timeout: 10_000,
      },
    );
  });

  test("guest to host with a function in the data", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await guestFrame(browser)
      .getByRole("button", "Emit an event with a function in the data")
      .tap();
    await expect(screen.getByTestId("host-calls")).toContainText("guest-saw:from-host", {
      timeout: 10_000,
    });
  });
});
