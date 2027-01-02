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

// After a return, prove both directions still work: a property rides the
// next INIT, the host can call a function of the page, and the page can
// call a function of the host.
const proveConversation = async (browser: unknown, screen: unknown, count = 1) => {
  const props = await guestFrame(browser).getByTestId("guest-props").textContent();
  expect(props).toContain('"theme": "light"');
  expect(props).toContain(`"count": ${count}`);
  const greet = await hostCall<{ status: string; value?: unknown }>(
    browser,
    `window.__host.callGuest("greet", "again")`,
  );
  expect(greet.status).toBe("ok");
  expect(greet.value).toBe("hello again");
  await guestFrame(browser).getByRole("button", "Call the host hostEcho function").tap();
  await expect(guestFrame(browser).getByTestId("guest-calls")).toContainText("host-echo:guest", {
    timeout: 10_000,
  });
  void screen;
};

describe("life", () => {
  test("the page reloads itself and answers again", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await guestFrame(browser).getByRole("button", "Reload this page").tap();
    await expect(guestFrame(browser).getByTestId("guest-status")).toHaveText("ready", {
      timeout: 20_000,
    });
    await expectReady(screen);
    await proveConversation(browser, screen);
  });

  test("a page that is ready before its images goes on after them, and after a reload", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open("/host.html");
    await hostCall(
      browser,
      `window.__host.mount({ src: "http://127.0.0.1:4322", pathname: "/guest.html?slow=2500" })`,
    );
    const loaded = guestFrame(browser).locator("html[data-loaded=yes]");
    await expectReady(screen);
    expect(await loaded.count()).toBe(0);
    await expect(loaded).toHaveCount(1, { timeout: 10_000 });
    await proveConversation(browser, screen);

    await guestFrame(browser).getByRole("button", "Reload this page").tap();
    await expect(loaded).toHaveCount(0, { timeout: 10_000 });
    await expect(guestFrame(browser).getByTestId("guest-status")).toHaveText("ready", {
      timeout: 2_000,
    });
    expect(await loaded.count()).toBe(0);
    await expect(loaded).toHaveCount(1, { timeout: 10_000 });
    await proveConversation(browser, screen);
  });

  test("a page to sign in, without the SDK, and the real one after it", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open("/host.html");
    await hostCall(
      browser,
      `window.__host.mount({ src: "http://127.0.0.1:4322", pathname: "/plain.html" })`,
    );
    await guestFrame(browser).getByRole("link", "Sign in").tap();
    await expectReady(screen);
    await expect(guestFrame(browser).locator("html[data-loaded=yes]")).toHaveCount(1, {
      timeout: 10_000,
    });
    await proveConversation(browser, screen);
  });

  test("src changes", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await hostCall(browser, `window.__host.setSrc("http://127.0.0.1:4322")`);
    // Setting the same src is a no-op; change to the same-origin address and back.
    await hostCall(browser, `window.__host.setSrc("http://127.0.0.1:4321")`);
    await expectReady(screen);
    await expectGuestReady(browser);
    const props = await guestFrame(browser).getByTestId("guest-props").textContent();
    expect(props).toContain('"src": "http://127.0.0.1:4321"');
    await proveConversation(browser, screen);
  });

  test("the element leaves the document and comes back", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await hostCall(browser, `window.__host.remove()`);
    await hostCall(browser, `window.__host.setProp("count", 7)`);
    await hostCall(browser, `window.__host.reattach()`);
    await expect(guestFrame(browser).getByTestId("guest-status")).toHaveText("ready", {
      timeout: 20_000,
    });
    await expectReady(screen);
    await proveConversation(browser, screen, 7);
  });

  test("the element moves to another parent", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await hostCall(browser, `window.__host.move()`);
    await expect(guestFrame(browser).getByTestId("guest-status")).toHaveText("ready", {
      timeout: 20_000,
    });
    await expectReady(screen);
    await proveConversation(browser, screen);
  });

  test("a change made right after the host hears the hello arrives", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open("/host.html");
    await hostCall(
      browser,
      `window.__host.setHelloHook(() => { window.__host.setAttribute("theme", "after-hello"); window.__host.setProp("count", 42); })`,
    );
    await hostCall(
      browser,
      `window.__host.mount({ src: "http://127.0.0.1:4322", pathname: "/guest.html?delay=3000", theme: "light", count: 1 })`,
    );
    await expectReady(screen);
    await expectGuestReady(browser);
    const props = await guestFrame(browser).getByTestId("guest-props").textContent();
    expect(props).toContain('"theme": "after-hello"');
    expect(props).toContain('"count": 42');
    // The flush lands before the guest registers its watch (watch is
    // set up after initialize resolves), so props are the proof here.
  });

  test("a page that never answers raises error, and the host goes on", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open("/host.html");
    await hostCall(
      browser,
      `window.__host.mount({ src: "http://127.0.0.1:4322", pathname: "/plain.html" })`,
    );
    await expect(screen.getByTestId("host-errors")).toContainText("did not become ready", {
      timeout: 15_000,
    });
    await hostCall(
      browser,
      `window.__host.mount({ src: "http://127.0.0.1:4322", pathname: "/guest.html" })`,
    );
    await expectReady(screen);
    await expectGuestReady(browser);
  });

  test("a page that answers after 12 seconds still becomes ready", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open("/host.html");
    await hostCall(
      browser,
      `window.__host.mount({ src: "http://127.0.0.1:4322", pathname: "/guest.html?delay=12000" })`,
    );
    await expect(screen.getByTestId("host-errors")).toContainText("did not become ready", {
      timeout: 15_000,
    });
    await expectReady(screen);
    await expectGuestReady(browser);
  });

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

  test("a mailto link does not break the conversation", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await guestFrame(browser).getByRole("link", "Email the host").tap();
    await expectGuestReady(browser);
    await guestFrame(browser).getByRole("button", "Emit a hello event to the host").tap();
    await expect(screen.getByTestId("host-events")).toContainText('"hello": "world"', {
      timeout: 10_000,
    });
  });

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
