import { test } from "@e2e-dev/web";
import { describe, expect } from "e2e";
import { expectGuestPath, guestFrame, hostCall } from "./helpers";

interface RoutesFixture {
  page: string;
  statusId: string;
  navId: string;
  globalName: string;
  initialPath: string;
}

const reactRoutes: RoutesFixture = {
  page: "/react-routes-host.html",
  statusId: "react-routes-status",
  navId: "react-routes-navigations",
  globalName: "__reactRoutesHost",
  initialPath: "/react-routes-guest.html",
};

const vueRoutes: RoutesFixture = {
  page: "/vue-routes-host.html",
  statusId: "vue-routes-status",
  navId: "vue-routes-navigations",
  globalName: "__vueRoutesHost",
  initialPath: "/vue-routes-guest.html",
};

const angularRoutes: RoutesFixture = {
  page: "/angular-routes-host.html",
  statusId: "angular-routes-status",
  navId: "angular-routes-navigations",
  globalName: "__angularRoutesHost",
  initialPath: "/angular-routes-guest.html",
};

const openRoutes = async (fixture: RoutesFixture, { app, browser, screen }: any) => {
  await app.open(fixture.page);
  await expect(screen.getByTestId(fixture.statusId)).toHaveText("ready", { timeout: 20_000 });
  await expect(guestFrame(browser).getByTestId("guest-status")).toHaveText("ready", {
    timeout: 20_000,
  });
};

const setPathname = (fixture: RoutesFixture, browser: any, path: string) =>
  hostCall(browser, `window.${fixture.globalName}.setPathname(${JSON.stringify(path)})`);

const navigationCount = async (screen: any, fixture: RoutesFixture) => {
  const text = await screen.getByTestId(fixture.navId).textContent();
  return (text ?? "").split('"path"').length - 1;
};

const expectNavigations = async (screen: any, fixture: RoutesFixture, count: number) => {
  await expect.poll(async () => navigationCount(screen, fixture), { timeout: 10_000 }).toBe(count);
};

const runRoutes = (name: string, fixture: RoutesFixture) => {
  describe(name, () => {
    test("opening tells no navigate, and the guest opens at the path of the host", async ({
      app,
      browser,
      screen,
    }: any) => {
      await openRoutes(fixture, { app, browser, screen });
      await expectGuestPath(browser, fixture.initialPath);
      expect(await navigationCount(screen, fixture)).toBe(0);
    });

    test("the person navigates in the guest: one navigate, and the host sends the path back", async ({
      app,
      browser,
      screen,
    }: any) => {
      await openRoutes(fixture, { app, browser, screen });
      await guestFrame(browser).getByRole("button", "Navigate to /about").tap();
      await expect(screen.getByTestId(fixture.navId)).toContainText('"/about"', {
        timeout: 10_000,
      });
      await expectGuestPath(browser, "/about");
      // The host echoes the path back; nothing repeats.
      await expect
        .poll(async () => navigationCount(screen, fixture), { timeout: 3_000, intervals: [200] })
        .toBe(1);
    });

    const hostChange = async ({ app, browser, screen }: any) => {
      await openRoutes(fixture, { app, browser, screen });
      await setPathname(fixture, browser, "/settings");
      await expectGuestPath(browser, "/settings");
      expect(await navigationCount(screen, fixture)).toBe(0);
    };
    test("the host changes pathname: the guest goes there and tells nothing back", hostChange);

    test("the host changes it and right after the person navigates: the one of the person is told", async ({
      app,
      browser,
      screen,
    }: any) => {
      await openRoutes(fixture, { app, browser, screen });
      await setPathname(fixture, browser, "/about");
      await guestFrame(browser).getByRole("button", "Navigate to /settings").tap();
      await expect(screen.getByTestId(fixture.navId)).toContainText('"/settings"', {
        timeout: 10_000,
      });
      await expectGuestPath(browser, "/settings");
    });

    test("the host changes it and after a pause the person navigates: the one of the person is told", async ({
      app,
      browser,
      screen,
    }: any) => {
      await openRoutes(fixture, { app, browser, screen });
      await setPathname(fixture, browser, "/about");
      await new Promise((resolve) => setTimeout(resolve, 250));
      await guestFrame(browser).getByRole("button", "Navigate to /settings").tap();
      await expect(screen.getByTestId(fixture.navId)).toContainText('"/settings"', {
        timeout: 10_000,
      });
      await expectGuestPath(browser, "/settings");
    });

    test("the host sends a path the guest refuses, then the person navigates: it is told", async ({
      app,
      browser,
      screen,
    }: any) => {
      await openRoutes(fixture, { app, browser, screen });
      await setPathname(fixture, browser, "/refused");
      await guestFrame(browser).getByRole("button", "Navigate to /settings").tap();
      await expect(screen.getByTestId(fixture.navId)).toContainText('"/settings"', {
        timeout: 10_000,
      });
      await expectGuestPath(browser, "/settings");
    });

    test("the host sends a path the guest redirects, then the person navigates: it is told", async ({
      app,
      browser,
      screen,
    }: any) => {
      await openRoutes(fixture, { app, browser, screen });
      await setPathname(fixture, browser, "/blocked");
      await guestFrame(browser).getByRole("button", "Navigate to /settings").tap();
      await expect(screen.getByTestId(fixture.navId)).toContainText('"/settings"', {
        timeout: 10_000,
      });
      await expectGuestPath(browser, "/settings");
    });

    test("the host sends the path the guest already has, then the person navigates: it is told", async ({
      app,
      browser,
      screen,
    }: any) => {
      await openRoutes(fixture, { app, browser, screen });
      await guestFrame(browser).getByRole("button", "Navigate to /about").tap();
      await expectNavigations(screen, fixture, 1);
      await setPathname(fixture, browser, "/about");
      await guestFrame(browser).getByRole("button", "Navigate to /settings").tap();
      await expect(screen.getByTestId(fixture.navId)).toContainText('"/settings"', {
        timeout: 10_000,
      });
      await expectNavigations(screen, fixture, 2);
    });

    const threeChanges = async ({ app, browser, screen }: any) => {
      await openRoutes(fixture, { app, browser, screen });
      await setPathname(fixture, browser, "/about");
      await setPathname(fixture, browser, "/settings");
      await setPathname(fixture, browser, "/about");
      await expectGuestPath(browser, "/about");
      expect(await navigationCount(screen, fixture)).toBe(0);
    };
    test("three changes of the host in a row: the guest ends in the last one", threeChanges);

    test("back and forward of the browser in the guest", async ({ app, browser, screen }: any) => {
      await openRoutes(fixture, { app, browser, screen });
      await guestFrame(browser).getByRole("button", "Navigate to /about").tap();
      await expectGuestPath(browser, "/about");
      await guestFrame(browser).getByRole("button", "Navigate to /settings").tap();
      await expectGuestPath(browser, "/settings");
      await guestFrame(browser).getByRole("button", "Go back").tap();
      await expectGuestPath(browser, "/about");
      await expectNavigations(screen, fixture, 3);
      await guestFrame(browser).getByRole("button", "Go forward").tap();
      await expectGuestPath(browser, "/settings");
      await expectNavigations(screen, fixture, 4);
    });

    test("unmount, then a change of the host: nothing happens, and no error", async ({
      app,
      browser,
      screen,
    }: any) => {
      await openRoutes(fixture, { app, browser, screen });
      await screen.getByRole("button", "Unmount the frame").tap();
      await expect
        .poll(async () => browser.evaluate<boolean>("!document.querySelector('z-frame')"), {
          timeout: 10_000,
        })
        .toBe(true);
      await setPathname(fixture, browser, "/settings");
      expect(await navigationCount(screen, fixture)).toBe(0);
      await expect(screen.getByTestId(fixture.statusId)).not.toHaveText("error", {
        timeout: 3_000,
      });
      await screen.getByRole("button", "Mount the frame again").tap();
      await expect(screen.getByTestId(fixture.statusId)).toHaveText("ready", { timeout: 20_000 });
    });
  });
};

runRoutes("react routes", reactRoutes);
runRoutes("vue routes", vueRoutes);
runRoutes("angular routes", angularRoutes);

// Vue only: the host path is followed through the guest's router guards
// before the person navigates.
describe("vue routes guards", () => {
  test("the host sends a path the router redirects, then the person navigates", async ({
    app,
    browser,
    screen,
  }: any) => {
    await openRoutes(vueRoutes, { app, browser, screen });
    await setPathname(vueRoutes, browser, "/blocked");
    await expectGuestPath(browser, "/about");
    expect(await navigationCount(screen, vueRoutes)).toBe(0);
    await guestFrame(browser).getByRole("button", "Navigate to /settings").tap();
    await expect(screen.getByTestId(vueRoutes.navId)).toContainText('"/settings"', {
      timeout: 10_000,
    });
    await expectGuestPath(browser, "/settings");
  });

  test("the host sends a path the router refuses, then the person navigates", async ({
    app,
    browser,
    screen,
  }: any) => {
    await openRoutes(vueRoutes, { app, browser, screen });
    await setPathname(vueRoutes, browser, "/refused");
    await expectGuestPath(browser, vueRoutes.initialPath);
    expect(await navigationCount(screen, vueRoutes)).toBe(0);
    await guestFrame(browser).getByRole("button", "Navigate to /settings").tap();
    await expect(screen.getByTestId(vueRoutes.navId)).toContainText('"/settings"', {
      timeout: 10_000,
    });
    await expectGuestPath(browser, "/settings");
  });
});

// Angular only: the host path is followed through the guest's router guards
// before the person navigates.
describe("angular routes guards", () => {
  test("the host sends a path the router redirects, then the person navigates", async ({
    app,
    browser,
    screen,
  }: any) => {
    await openRoutes(angularRoutes, { app, browser, screen });
    await setPathname(angularRoutes, browser, "/blocked");
    await expectGuestPath(browser, "/about");
    expect(await navigationCount(screen, angularRoutes)).toBe(0);
    await guestFrame(browser).getByRole("button", "Navigate to /settings").tap();
    await expect(screen.getByTestId(angularRoutes.navId)).toContainText('"/settings"', {
      timeout: 10_000,
    });
    await expectGuestPath(browser, "/settings");
  });

  test("the host sends a path the router refuses, then the person navigates", async ({
    app,
    browser,
    screen,
  }: any) => {
    await openRoutes(angularRoutes, { app, browser, screen });
    await setPathname(angularRoutes, browser, "/refused");
    await expectGuestPath(browser, angularRoutes.initialPath);
    expect(await navigationCount(screen, angularRoutes)).toBe(0);
    await guestFrame(browser).getByRole("button", "Navigate to /settings").tap();
    await expect(screen.getByTestId(angularRoutes.navId)).toContainText('"/settings"', {
      timeout: 10_000,
    });
    await expectGuestPath(browser, "/settings");
  });
});
