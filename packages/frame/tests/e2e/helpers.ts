import type { Browser } from "@e2e-dev/web";
import { expect } from "e2e";

export interface AppFixture {
  open: (path: string) => Promise<void>;
}

// The iframe inside the first <z-frame> (light DOM child of the element).
export const guestFrame = (browser: Browser) => browser.frameLocator("z-frame iframe");
export const namedGuestFrame = (browser: Browser, id: string) =>
  browser.frameLocator(`z-frame#${id} iframe`);

export const expectReady = async (screen: { getByTestId: (id: string) => unknown }) => {
  await expect(screen.getByTestId("status")).toHaveText("ready", { timeout: 20_000 });
};

export const expectGuestReady = async (browser: Browser) => {
  await expect(guestFrame(browser).getByTestId("guest-status")).toHaveText("ready", {
    timeout: 20_000,
  });
};

// Runs a __host method and returns its result, typed as the page returns it.
export const hostCall = <T>(browser: Browser, expression: string): Promise<T> =>
  browser.evaluate<T>(`(${expression})`);

export const expectGuestPath = async (browser: Browser, path: string) => {
  await expect(guestFrame(browser).getByTestId("guest-path")).toHaveText(path, {
    timeout: 10_000,
  });
};
