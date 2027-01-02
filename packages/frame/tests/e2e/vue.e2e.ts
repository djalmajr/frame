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
  test(
    "opening brings the props, with an object and a function among them",
    { tags: ["known-defect"], fail: "Frame.vue drops props that are not src or sandbox" },
    async ({ app, browser, screen }) => {
      await openReady(app, browser, screen);
      const props = await guestFrame(browser).getByTestId("guest-props").textContent();
      expect(props).toContain('"theme": "light"');
      expect(props).toContain('"count": 2');
      expect(props).toContain('"name": "Ada"');
      expect(props).toContain('"save": "function"');
    },
  );

  test("changing the theme arrives", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await screen.getByRole("button", "Change the theme to dark").tap();
    await expect
      .poll(async () => guestFrame(browser).getByTestId("guest-props").textContent(), {
        timeout: 10_000,
      })
      .toContain('"theme": "dark"');
  });

  test(
    "a change of a property, with an object and a function among them",
    { tags: ["known-defect"], fail: "Frame.vue drops props that are not src or sandbox" },
    async ({ app, browser, screen }) => {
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
    },
  );

  test("the host calls the guest echo function", async ({ app, browser, screen }) => {
    await openReady(app, browser, screen);
    await screen.getByRole("button", "Call the guest echo function").tap();
    await expect(screen.getByTestId("vue-calls")).toContainText('"result": "hello"', {
      timeout: 10_000,
    });
  });

  test(
    "the guest calls the host save function",
    { tags: ["known-defect"], fail: "Frame.vue drops props that are not src or sandbox" },
    async ({ app, browser, screen }) => {
      await openReady(app, browser, screen);
      await guestFrame(browser).getByRole("button", "Call the host save function").tap();
      await expect(screen.getByTestId("vue-calls")).toContainText('"kind": "save"', {
        timeout: 10_000,
      });
    },
  );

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

  test(
    "the published dist exports a usable Frame component",
    { tags: ["known-defect"], fail: "bun build copies Frame.vue as an asset and exports its path" },
    async () => {
      const mod = await import("@zomme/frame-vue");
      expect(typeof mod.Frame).not.toBe("string");
      expect(mod.Frame).toBeTruthy();
    },
  );
});
