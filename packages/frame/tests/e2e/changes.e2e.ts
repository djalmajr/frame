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
    `window.__host.mount({ src: "http://127.0.0.1:4322", pathname: "/guest.html", theme: "light", count: 1 })`,
  );
  await expectReady(screen as never);
  await expectGuestReady(browser as never);
};

describe("changes after ready", () => {
  test("an attribute, a value, and a function after ready; watch sees the new and the old value", async ({
    app,
    browser,
    screen,
  }) => {
    await openReady(app, browser, screen);
    await hostCall(browser, `window.__host.setAttribute("theme", "dark")`);
    await hostCall(browser, `window.__host.setProp("count", 42)`);
    await hostCall(
      browser,
      `window.__host.setProp("onSave", async (payload) => ({ ok: true, kind: "updated", payload }))`,
    );
    await expect(guestFrame(browser).getByTestId("guest-watch")).toContainText('"key": "theme"', {
      timeout: 10_000,
    });
    const watch = await guestFrame(browser).getByTestId("guest-watch").textContent();
    expect(watch).toContain('"oldValue": "light"');
    expect(watch).toContain('"newValue": "dark"');
    expect(watch).toContain('"key": "count"');
    expect(watch).toContain('"newValue": 42');
    // The replaced function is the one the guest calls.
    await guestFrame(browser).getByRole("button", "Call the host onSave function").tap();
    await expect(guestFrame(browser).getByTestId("guest-calls")).toContainText(
      '"kind": "updated"',
      {
        timeout: 10_000,
      },
    );
  });

  test("changes made before ready, right at the opening, arrive with the init", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open("/host.html");
    // The guest takes 3 seconds to initialize; change props at once, before ready.
    await hostCall(
      browser,
      `window.__host.mount({ src: "http://127.0.0.1:4322", pathname: "/guest.html?delay=3000", theme: "early", count: 9 })`,
    );
    await hostCall(browser, `window.__host.setAttribute("theme", "earlier")`);
    await hostCall(browser, `window.__host.setProp("count", 10)`);
    await expectReady(screen);
    await expectGuestReady(browser);
    const props = await guestFrame(browser).getByTestId("guest-props").textContent();
    expect(props).toContain('"theme": "earlier"');
    expect(props).toContain('"count": 10');
  });

  test("changes made after the guest loads but before ready arrive", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open("/host.html");
    await hostCall(
      browser,
      `window.__host.mount({ src: "http://127.0.0.1:4322", pathname: "/guest.html?delay=3000", theme: "light", count: 1 })`,
    );
    // Wait until the guest is loaded but still initializing, and give the
    // host time to have sent INIT, then change props before ready.
    const started = Date.now();
    await expect
      .poll(
        async () => {
          const text = await guestFrame(browser).getByTestId("guest-status").textContent();
          return text === "initializing" && Date.now() - started >= 1_200;
        },
        { timeout: 10_000 },
      )
      .toBe(true);
    await hostCall(browser, `window.__host.setAttribute("theme", "during")`);
    await hostCall(browser, `window.__host.setProp("count", 5)`);
    await expectReady(screen);
    await expectGuestReady(browser);
    const props = await guestFrame(browser).getByTestId("guest-props").textContent();
    expect(props).toContain('"theme": "during"');
    expect(props).toContain('"count": 5');
  });
});
