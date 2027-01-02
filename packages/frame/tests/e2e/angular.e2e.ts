import { test } from "@e2e-dev/web";
import { describe, expect } from "e2e";
import { guestFrame } from "./helpers";

const openReady = async (app: any, browser: any, screen: any) => {
  await app.open("/angular-host.html");
  await expect(screen.getByTestId("angular-status")).toHaveText("ready", { timeout: 20_000 });
  await expect(guestFrame(browser).getByTestId("guest-status")).toHaveText("ready", {
    timeout: 20_000,
  });
};

const pollGuestProps = (browser: any) =>
  expect.poll(async () => guestFrame(browser).getByTestId("guest-props").textContent(), {
    timeout: 10_000,
  });

describe("angular host and guest", () => {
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
    expect(props).toContain('"enabled": true');
    expect(props).toContain('"apiUrl": "https://api.example.com"');
    expect(props).toContain('"allow": "microphone"');
  });

  test("changing the theme arrives in the default component, the computed and the OnPush one", async ({
    app,
    browser,
    screen,
  }) => {
    await openReady(app, browser, screen);
    await screen.getByRole("button", "Change the theme to dark").tap();
    await pollGuestProps(browser).toContain('"theme": "dark"');
    await expect
      .poll(async () => guestFrame(browser).getByTestId("guest-computed").textContent(), {
        timeout: 10_000,
      })
      .toContain('"theme": "dark"');
    await expect
      .poll(async () => guestFrame(browser).getByTestId("onpush-props").textContent(), {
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
    await pollGuestProps(browser).toContain('"name": "Bob"');
    await expect
      .poll(async () => guestFrame(browser).getByTestId("onpush-props").textContent(), {
        timeout: 10_000,
      })
      .toContain('"name": "Bob"');
    await guestFrame(browser).getByRole("button", "Call the host save function").tap();
    await expect(screen.getByTestId("angular-calls")).toContainText('"version": 2', {
      timeout: 10_000,
    });
  });

  test("the host calls the guest echo function", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await screen.getByRole("button", "Call the guest echo function").tap();
    await expect(screen.getByTestId("angular-calls")).toContainText('"result": "hello"', {
      timeout: 10_000,
    });
  });

  test("the guest calls the host save function", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await guestFrame(browser).getByRole("button", "Call the host save function").tap();
    await expect(screen.getByTestId("angular-calls")).toContainText('"kind": "save"', {
      timeout: 10_000,
    });
  });

  test("an event in each direction", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await guestFrame(browser).getByRole("button", "Emit a hello event to the host").tap();
    await expect(screen.getByTestId("angular-events")).toContainText('"hello": "world"', {
      timeout: 10_000,
    });
    await screen.getByRole("button", "Emit an event to the guest").tap();
    await expect(guestFrame(browser).getByTestId("guest-events")).toContainText(
      '"hello": "world"',
      {
        timeout: 10_000,
      },
    );
  });

  test("FrameSDKService.props$ and props change after a host change", async ({
    app,
    browser,
    screen,
  }) => {
    await openReady(app, browser, screen);
    const before = await guestFrame(browser).getByTestId("sdk-props").textContent();
    expect(before).toContain('"theme": "light"');
    await screen.getByRole("button", "Change the theme to dark").tap();
    await expect
      .poll(async () => guestFrame(browser).getByTestId("sdk-props").textContent(), {
        timeout: 10_000,
      })
      .toContain('"theme": "dark"');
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
    await expect(screen.getByTestId("angular-status")).toHaveText("ready", {
      timeout: 20_000,
    });
    await expect(guestFrame(browser).getByTestId("guest-status")).toHaveText("ready", {
      timeout: 20_000,
    });
  });

  test("the first load happens once", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await expect(guestFrame(browser).getByTestId("guest-loads")).toHaveText("1", {
      timeout: 10_000,
    });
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
