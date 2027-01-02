import { test } from "@e2e-dev/web";
import { describe, expect } from "e2e";
import { guestFrame } from "./helpers";

describe("react host and guest", () => {
  test("opening, one change, one call in each direction, unmount and mount again", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open("/react-host.html");
    await expect(screen.getByTestId("react-status")).toHaveText("ready", { timeout: 20_000 });
    await expect(guestFrame(browser).getByTestId("guest-status")).toHaveText("ready", {
      timeout: 20_000,
    });
    const props = await guestFrame(browser).getByTestId("guest-props").textContent();
    expect(props).toContain('"theme": "light"');

    await screen.getByRole("button", "Change the theme to dark").tap();
    await expect
      .poll(async () => guestFrame(browser).getByTestId("guest-props").textContent(), {
        timeout: 10_000,
      })
      .toContain('"theme": "dark"');

    await screen.getByRole("button", "Call the guest echo function").tap();
    await expect(screen.getByTestId("react-calls")).toContainText('"result": "hello"', {
      timeout: 10_000,
    });

    await guestFrame(browser).getByRole("button", "Call the host save function").tap();
    await expect(screen.getByTestId("react-calls")).toContainText('"kind": "save"', {
      timeout: 10_000,
    });

    await screen.getByRole("button", "Unmount the frame").tap();
    await expect
      .poll(async () => browser.evaluate<boolean>("!document.querySelector('z-frame')"), {
        timeout: 10_000,
      })
      .toBe(true);
    await screen.getByRole("button", "Mount the frame again").tap();
    await expect(screen.getByTestId("react-status")).toHaveText("ready", { timeout: 20_000 });
  });

  test("a host function called with the synthetic click event answers in under a second", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open("/react-host.html");
    await expect(screen.getByTestId("react-status")).toHaveText("ready", { timeout: 20_000 });
    await expect(guestFrame(browser).getByTestId("guest-status")).toHaveText("ready", {
      timeout: 20_000,
    });
    const before = await guestFrame(browser).getByTestId("guest-registry").textContent();
    await guestFrame(browser).getByRole("button", "Call save with the click event").tap();
    await expect(screen.getByTestId("react-calls")).toContainText('"kind": "save"', {
      timeout: 1000,
    });
    const after = await guestFrame(browser).getByTestId("guest-registry").textContent();
    console.log(`guest registry before=${before} after=${after}`);
    expect(before).toContain("registry: 1");
    expect(after).toContain("registry: 4");
  });

  test("the guest emits an event the host shows", async ({ app, browser, screen }) => {
    await app.open("/react-host.html");
    await expect(screen.getByTestId("react-status")).toHaveText("ready", { timeout: 20_000 });
    await guestFrame(browser).getByRole("button", "Emit a hello event to the host").tap();
    await expect(screen.getByTestId("react-events")).toContainText('"hello": "world"', {
      timeout: 10_000,
    });
  });
});
