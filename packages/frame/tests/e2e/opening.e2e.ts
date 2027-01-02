import { test } from "@e2e-dev/web";
import { describe, expect } from "e2e";
import { expectGuestReady, expectReady, guestFrame, hostCall } from "./helpers";

describe("opening", () => {
  test("ready, and the guest receives the attributes, the properties, and the pathname", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open("/host.html");
    await hostCall(
      browser,
      `window.__host.mount({ src: "http://127.0.0.1:4322", pathname: "/guest.html", theme: "light", count: 7 })`,
    );
    await expectReady(screen);
    await expectGuestReady(browser);
    const props = await guestFrame(browser).getByTestId("guest-props").textContent();
    expect(props).toContain('"theme": "light"');
    expect(props).toContain('"count": 7');
    expect(props).toContain('"pathname": "/guest.html"');
    expect(props).toContain('"src": "http://127.0.0.1:4322"');
  });

  test("one test uses the same origin", async ({ app, browser, screen }) => {
    await app.open("/host.html");
    await hostCall(
      browser,
      `window.__host.mount({ src: "http://127.0.0.1:4321", pathname: "/guest.html", theme: "same", count: 3 })`,
    );
    await expectReady(screen);
    await expectGuestReady(browser);
    const props = await guestFrame(browser).getByTestId("guest-props").textContent();
    expect(props).toContain('"theme": "same"');
    expect(props).toContain('"src": "http://127.0.0.1:4321"');
  });
});
