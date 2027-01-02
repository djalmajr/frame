import { test } from "@e2e-dev/web";
import { describe, expect } from "e2e";
import { expectGuestReady, expectReady, guestFrame, hostCall, namedGuestFrame } from "./helpers";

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

describe("life", () => {
  test(
    "the page reloads itself and answers again",
    {
      tags: ["known-defect"],
      fail: "reload: _sendInit returns early once ready, so the new guest never gets INIT",
    },
    async ({ app, browser, screen }) => {
      await openReady(app, browser, screen);
      await guestFrame(browser).getByRole("button", "Reload this page").tap();
      await expect(guestFrame(browser).getByTestId("guest-status")).toHaveText("ready", {
        timeout: 20_000,
      });
    },
  );

  test("src changes", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await hostCall(browser, `window.__host.setSrc("http://127.0.0.1:4322")`);
    // Setting the same src is a no-op; change to the same-origin address and back.
    await hostCall(browser, `window.__host.setSrc("http://127.0.0.1:4321")`);
    await expectReady(screen);
    await expectGuestReady(browser);
    const props = await guestFrame(browser).getByTestId("guest-props").textContent();
    expect(props).toContain('"src": "http://127.0.0.1:4321"');
  });

  test(
    "the element leaves the document and comes back",
    {
      tags: ["known-defect"],
      fail: "reattach: _cleanup removes the iframe but keeps the private field, so connectedCallback does not re-initialize",
    },
    async ({ app, browser, screen }) => {
      await openReady(app, browser, screen);
      await hostCall(browser, `window.__host.remove()`);
      await hostCall(browser, `window.__host.reattach()`);
      await expect(guestFrame(browser).getByTestId("guest-status")).toHaveText("ready", {
        timeout: 20_000,
      });
    },
  );

  test(
    "the element moves to another parent",
    { tags: ["known-defect"], fail: "move: same reattach gap as leaving the document" },
    async ({ app, browser, screen }) => {
      await openReady(app, browser, screen);
      await hostCall(browser, `window.__host.move()`);
      await expect(guestFrame(browser).getByTestId("guest-status")).toHaveText("ready", {
        timeout: 20_000,
      });
    },
  );

  test("two frames with the same page do not hear each other", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await hostCall(browser, `window.__host.mountSecond()`);
    // Wait for the second guest to be ready, then emit only to the first.
    await expect(namedGuestFrame(browser, "frame-b").getByTestId("guest-status")).toHaveText(
      "ready",
      {
        timeout: 20_000,
      },
    );
    await hostCall(browser, `window.__host.emitEvent("from-host", { only: "first" })`);
    await expect(namedGuestFrame(browser, "frame-a").getByTestId("guest-events")).toContainText(
      '"only": "first"',
      { timeout: 10_000 },
    );
    const secondEvents = await namedGuestFrame(browser, "frame-b")
      .getByTestId("guest-events")
      .textContent();
    expect(secondEvents).not.toContain('"only": "first"');
  });

  test("the page goes away with a call on its way", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    const result = await hostCall<{ status: string; error?: string }>(
      browser,
      `(async () => {
        const p = window.__host.callGuest("slow");
        setTimeout(() => window.__host.remove(), 10);
        return await p;
      })()`,
    );
    expect(result.status).toBe("error");
    expect(result.error).toContain("destroyed");
    // The host goes on: mount again and become ready.
    await hostCall(
      browser,
      `window.__host.mount({ src: "http://127.0.0.1:4322", pathname: "/guest.html" })`,
    );
    await expectReady(screen);
  });

  test(
    "a mailto link does not break the conversation",
    {
      tags: ["known-defect"],
      fail: "mailto navigation unloads the guest document; the host keeps ready=true and never re-sends INIT",
    },
    async ({ app, browser, screen }) => {
      await openReady(app, browser, screen);
      await guestFrame(browser).getByRole("link", "Email the host").tap();
      await guestFrame(browser).getByRole("button", "Emit a hello event to the host").tap();
      await expect(screen.getByTestId("host-events")).toContainText('"hello": "world"', {
        timeout: 10_000,
      });
    },
  );

  test("a download does not break the conversation", async ({ app, browser, screen }) => {
    await app.open("/host.html");
    await hostCall(
      browser,
      `window.__host.mount({ src: "http://127.0.0.1:4322", pathname: "/guest.html", sandbox: "allow-scripts allow-same-origin allow-downloads" })`,
    );
    await expectReady(screen);
    await expectGuestReady(browser);
    const download = await browser.waitForDownload(() =>
      guestFrame(browser).getByRole("link", "Download a note").tap(),
    );
    expect(download.path).toBeTruthy();
    await guestFrame(browser).getByRole("button", "Emit a hello event to the host").tap();
    await expect(screen.getByTestId("host-events")).toContainText('"hello": "world"', {
      timeout: 10_000,
    });
  });
});
