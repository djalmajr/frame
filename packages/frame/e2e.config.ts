import { web } from "@e2e-dev/web";
import { defineConfig } from "e2e";

// E2E_BROWSER=webkit or firefox; each one clones messages and runs frames in
// its own way, and desktop applications on Linux and macOS use WebKit.
const browser = (process.env.E2E_BROWSER || "chromium") as "chromium" | "firefox" | "webkit";

// The host pages on port 4321, with the guest pages on 4322 (another origin),
// both served by e2e/serve.sh after building the packages as published.
export default defineConfig({
  retries: 0,
  timeout: 90_000,
  actionTimeout: 10_000,
  assertionTimeout: 10_000,
  targets: [
    {
      name: "host",
      engine: web({ browser, viewport: { width: 1280, height: 900 } }),
      app: {
        url: "http://127.0.0.1:4321",
        command: {
          executable: "bash",
          args: ["e2e/serve.sh"],
          log: ".e2e/logs/host.log",
          startupTimeout: 240_000,
        },
      },
    },
  ],
});
