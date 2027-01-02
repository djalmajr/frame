import { test } from "@e2e-dev/web";
import { describe, expect } from "e2e";
import { guestFrame } from "./helpers";

const openReady = async (app: any, browser: any, screen: any) => {
  await app.open("/vue-host.html");
  await expect(screen.getByTestId("vue-status")).toHaveText("ready", { timeout: 20_000 });
  await expect(guestFrame(browser).getByTestId("guest-status")).toHaveText("ready", {
    timeout: 20_000,
  });
};

describe("vue host and guest", () => {
  test("opening brings the props, with an object and a function among them", async ({
    app,
    browser,
    screen,
  }) => {
    await openReady(app, browser, screen);
    const props = await guestFrame(browser).getByTestId("guest-props").textContent();
    expect(props).toContain('"theme": "light"');
    expect(props).toContain('"count": 2');
    expect(props).toContain('"name": "Ada"');
    expect(props).toContain('"save": "function"');
  });

  test("changing the theme arrives", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await screen.getByRole("button", "Change the theme to dark").tap();
    await expect
      .poll(async () => guestFrame(browser).getByTestId("guest-props").textContent(), {
        timeout: 10_000,
      })
      .toContain('"theme": "dark"');
  });

  test("a change of a property, with an object and a function among them", async ({
    app,
    browser,
    screen,
  }) => {
    await openReady(app, browser, screen);
    await screen.getByRole("button", "Change the user and the save function").tap();
    await expect
      .poll(async () => guestFrame(browser).getByTestId("guest-props").textContent(), {
        timeout: 10_000,
      })
      .toContain('"name": "Bob"');
    await guestFrame(browser).getByRole("button", "Call the host save function").tap();
    await expect(screen.getByTestId("vue-calls")).toContainText('"version": 2', {
      timeout: 10_000,
    });
  });

  test("the host calls the guest echo function", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await screen.getByRole("button", "Call the guest echo function").tap();
    await expect(screen.getByTestId("vue-calls")).toContainText('"result": "hello"', {
      timeout: 10_000,
    });
  });

  test("the guest calls the host save function", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await guestFrame(browser).getByRole("button", "Call the host save function").tap();
    await expect(screen.getByTestId("vue-calls")).toContainText('"kind": "save"', {
      timeout: 10_000,
    });
  });

  test("an event in each direction", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await guestFrame(browser).getByRole("button", "Emit a hello event to the host").tap();
    await expect(screen.getByTestId("vue-events")).toContainText('"hello": "world"', {
      timeout: 10_000,
    });
    await screen.getByRole("button", "Emit an event to the guest").tap();
    await expect(guestFrame(browser).getByTestId("guest-events")).toContainText(
      '"hello": "world"',
      { timeout: 10_000 },
    );
  });

  test("ready, navigate and error of the component", async ({ app, browser, screen }) => {
    await app.open("/vue-host.html");
    await expect(screen.getByTestId("vue-status")).toHaveText("ready", { timeout: 20_000 });
    await expect(guestFrame(browser).getByTestId("guest-status")).toHaveText("ready", {
      timeout: 20_000,
    });
    await guestFrame(browser).getByRole("button", "Navigate to /next").tap();
    await expect(screen.getByTestId("vue-events")).toContainText('"/next"', { timeout: 10_000 });
    await screen.getByRole("button", "Load a missing page").tap();
    await expect(screen.getByTestId("vue-status")).toHaveText("error", { timeout: 20_000 });
    await expect(screen.getByTestId("vue-errors")).toContainText("did not become ready", {
      timeout: 5_000,
    });
    await screen.getByRole("button", "Load the guest again").tap();
    await expect(screen.getByTestId("vue-status")).toHaveText("ready", { timeout: 20_000 });
  });

  test("unmount and mount again", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await screen.getByRole("button", "Unmount the frame").tap();
    await expect
      .poll(async () => browser.evaluate<boolean>("!document.querySelector('z-frame')"), {
        timeout: 10_000,
      })
      .toBe(true);
    await screen.getByRole("button", "Mount the frame again").tap();
    await expect(screen.getByTestId("vue-status")).toHaveText("ready", { timeout: 20_000 });
    await expect(guestFrame(browser).getByTestId("guest-status")).toHaveText("ready", {
      timeout: 20_000,
    });
  });

  test("the page goes away while it opens", async ({ app, browser, screen }) => {
    await app.open("/vue-host.html");
    await screen.getByRole("button", "Unmount the frame").tap();
    await expect
      .poll(async () => browser.evaluate<boolean>("!document.querySelector('z-frame')"), {
        timeout: 10_000,
      })
      .toBe(true);
    await screen.getByRole("button", "Mount the frame again").tap();
    await expect(screen.getByTestId("vue-status")).toHaveText("ready", { timeout: 20_000 });
    await expect(guestFrame(browser).getByTestId("guest-status")).toHaveText("ready", {
      timeout: 20_000,
    });
  });

  test("the published dist exports a usable Frame component", async () => {
    const { GlobalRegistrator } = await import("@happy-dom/global-registrator");
    GlobalRegistrator.register();
    try {
      const mod = await import("@zomme/frame-vue");
      expect(typeof mod.Frame).toBe("object");
      expect(mod.Frame).toBeTruthy();
    } finally {
      GlobalRegistrator.unregister();
    }
  });

  test("numbers, booleans and api-url keep their type, and HTML attributes stay on the element", async ({
    app,
    browser,
    screen,
  }) => {
    await openReady(app, browser, screen);
    const props = await guestFrame(browser).getByTestId("guest-props").textContent();
    expect(props).toContain('"count": 2');
    expect(props).toContain('"enabled": true');
    expect(props).toContain('"apiUrl": "https://api.example.com"');
    expect(props).not.toContain('"api-url"');
    // HTML attributes stay on the element as Vue puts them (see report:
    // @zomme/frame 1.3.0 collects every attribute of <z-frame> into the
    // page's props, so the component cannot keep them out of the guest).
    const html = await browser.evaluate<string>(
      `(() => {
        const el = document.querySelector('z-frame');
        return [el.getAttribute('class'), el.getAttribute('id'), el.getAttribute('data-kind'), el.getAttribute('aria-label')].join('|');
      })()`,
    );
    expect(html).toBe("vue-host-frame|the-frame|host|frame");
  });

  test("an event with two words reaches both handlers", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await guestFrame(browser).getByRole("button", "Emit a route-change event").tap();
    await expect(screen.getByTestId("vue-events")).toContainText('"route": "home"', {
      timeout: 10_000,
    });
    await expect(screen.getByTestId("vue-events")).toContainText('"routeChangeSecond"', {
      timeout: 10_000,
    });
  });

  test("the first load happens once, and allow arrives", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await expect(guestFrame(browser).getByTestId("guest-loads")).toHaveText("1", {
      timeout: 10_000,
    });
    const props = await guestFrame(browser).getByTestId("guest-props").textContent();
    expect(props).toContain('"allow": "microphone"');
  });

  test("taking a property out reaches the guest", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await screen.getByRole("button", "Remove the user").tap();
    await expect
      .poll(async () => {
        const props = await guestFrame(browser).getByTestId("guest-props").textContent();
        return props.includes('"name": "Ada"');
      })
      .toBe(false);
  });
});
