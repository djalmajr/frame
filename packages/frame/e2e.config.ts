import { web } from "@e2e-dev/web";
import { defineConfig } from "e2e";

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
      engine: web({ viewport: { width: 1280, height: 900 } }),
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
