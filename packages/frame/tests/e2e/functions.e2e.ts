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

describe("functions", () => {
  test("the host calls a function of the guest", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    const result = await hostCall<{ status: string; value?: unknown }>(
      browser,
      `window.__host.callGuest("greet", "Ana")`,
    );
    expect(result).toEqual({ status: "ok", value: "hello Ana" });
  });

  test("the guest calls a function of the host", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await guestFrame(browser).getByRole("button", "Call the host onSave function").tap();
    await expect(guestFrame(browser).getByTestId("guest-calls")).toContainText('"ok": true', {
      timeout: 10_000,
    });
    await guestFrame(browser).getByRole("button", "Call the host hostEcho function").tap();
    await expect(guestFrame(browser).getByTestId("guest-calls")).toContainText("host-echo:guest", {
      timeout: 10_000,
    });
  });

  test("an error on each side", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    const guestError = await hostCall<{ status: string; error?: string }>(
      browser,
      `window.__host.callGuest("fail")`,
    );
    expect(guestError.status).toBe("error");
    expect(guestError.error).toContain("guest boom");
    await guestFrame(browser)
      .getByRole("button", "Call the host hostFail function (it throws)")
      .tap();
    await expect(guestFrame(browser).getByTestId("guest-calls")).toContainText("host boom", {
      timeout: 10_000,
    });
  });

  test("one that never answers times out after five seconds", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    const started = Date.now();
    const result = await hostCall<{ status: string; error?: string }>(
      browser,
      `window.__host.callGuest("never")`,
    );
    expect(result.status).toBe("error");
    expect(result.error).toContain("timeout");
    expect(Date.now() - started).toBeGreaterThanOrEqual(4_500);
  });

  test("one that was unregistered", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    const first = await hostCall<{ status: string }>(
      browser,
      `window.__host.callGuest("echo", "hi")`,
    );
    expect(first.status).toBe("ok");
    await guestFrame(browser).getByRole("button", "Unregister the echo function").tap();
    // Give the unregister a moment to land, then prove it with a second call.
    await expect
      .poll(
        async () => {
          const next = await hostCall<{ status: string }>(
            browser,
            `window.__host.callGuest("echo", "hi")`,
          );
          return next.status;
        },
        { timeout: 10_000 },
      )
      .toBe("error");
  });

  test("two at the same time end in the other order", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    const result = await hostCall<{ status: string; order?: string[] }>(
      browser,
      `window.__host.callConcurrent()`,
    );
    expect(result.order).toEqual(["fast:fast-done", "slow:slow-done"]);
  });

  test("a function the guest never registered", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    const result = await hostCall<{ status: string; error?: string }>(
      browser,
      `window.__host.callGuest("noSuchFunction")`,
    );
    expect(result.status).toBe("error");
    expect(result.error).toContain("not registered");
  });
});
