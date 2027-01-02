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

  test(
    "host to guest with a function in the data",
    {
      tags: ["known-defect"],
      fail: "SDK EVENT path does not deserialize event data, so a function arrives as a raw __fn token",
    },
    async ({ app, browser, screen }) => {
      await openReady(app, browser, screen);
      await hostCall(browser, `window.__host.emitWithCallback("with-callback")`);
      await expect(guestFrame(browser).getByTestId("guest-callback-results")).toContainText(
        "host-saw:from-guest",
        {
          timeout: 10_000,
        },
      );
    },
  );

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
