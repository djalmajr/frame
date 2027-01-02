import { test } from "@e2e-dev/web";
import { describe, expect } from "e2e";
import { expectGuestReady, expectReady, guestFrame, hostCall } from "./helpers";

const remountGood = async (browser: unknown, screen: unknown) => {
  await hostCall(
    browser as never,
    `window.__host.mount({ src: "http://127.0.0.1:4322", pathname: "/guest.html" })`,
  );
  await expectReady(screen as never);
  await expectGuestReady(browser as never);
};

describe("errors", () => {
  test(
    "an address that does not exist raises the error event, and the host goes on",
    {
      tags: ["known-defect"],
      fail: "missing address: a 404 loads, so no error event is raised and no ready timeout exists",
    },
    async ({ app, browser, screen }) => {
      await app.open("/host.html");
      await hostCall(
        browser,
        `window.__host.mount({ src: "http://127.0.0.1:4322", pathname: "/no-such-page.html" })`,
      );
      await expect(screen.getByTestId("host-errors")).toContainText("error", { timeout: 10_000 });
      await remountGood(browser, screen);
    },
  );

  test(
    "a page without the SDK raises the error event, and the host goes on",
    {
      tags: ["known-defect"],
      fail: "no-SDK page: INIT is sent once on load, no ready timeout, no error event",
    },
    async ({ app, browser, screen }) => {
      await app.open("/host.html");
      await hostCall(
        browser,
        `window.__host.mount({ src: "http://127.0.0.1:4322", pathname: "/plain.html" })`,
      );
      await expect(screen.getByTestId("host-errors")).toContainText("error", { timeout: 10_000 });
      await remountGood(browser, screen);
    },
  );

  test("sandbox without allow-same-origin does not initialize, and the host recovers", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open("/host.html");
    await hostCall(
      browser,
      `window.__host.mount({ src: "http://127.0.0.1:4322", pathname: "/guest.html", sandbox: "allow-scripts" })`,
    );
    // Poll for a while: if INIT could reach the guest it would be ready by now.
    await expect
      .poll(async () => guestFrame(browser).getByTestId("guest-status").textContent(), {
        timeout: 3_000,
        intervals: [250],
      })
      .toBe("initializing");
    await hostCall(browser, `window.__host.setSandbox("allow-scripts allow-same-origin")`);
    await expectReady(screen);
    await expectGuestReady(browser);
  });

  test("expectedOrigin right", async ({ app, browser, screen }) => {
    await app.open("/host.html");
    await hostCall(
      browser,
      `window.__host.mount({ src: "http://127.0.0.1:4322", pathname: "/guest.html", expectedOrigin: "http://127.0.0.1:4321" })`,
    );
    await expectReady(screen);
    await expectGuestReady(browser);
  });

  test("expectedOrigin wrong, and the host goes on", async ({ app, browser, screen }) => {
    await app.open("/host.html");
    await hostCall(
      browser,
      `window.__host.mount({ src: "http://127.0.0.1:4322", pathname: "/guest.html", expectedOrigin: "http://127.0.0.1:9999" })`,
    );
    await expect(guestFrame(browser).getByTestId("guest-status")).toContainText("Origin mismatch", {
      timeout: 10_000,
    });
    await remountGood(browser, screen);
  });

  test("a page that takes three seconds to call initialize still opens", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open("/host.html");
    await hostCall(
      browser,
      `window.__host.mount({ src: "http://127.0.0.1:4322", pathname: "/guest.html?delay=3000" })`,
    );
    await expectReady(screen);
    await expectGuestReady(browser);
  });
});
