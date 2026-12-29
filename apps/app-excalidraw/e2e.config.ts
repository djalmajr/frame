import { web } from "@e2e-dev/web";
import { defineConfig } from "e2e";

// The guest (this app) built and served by `vite preview`, with the small
// host page at /e2e/host.html. Port 4311: free, above 4300.
export default defineConfig({
  targets: [
    {
      name: "guest",
      engine: web({ viewport: { width: 1280, height: 800 } }),
      app: {
        url: "http://127.0.0.1:4311",
        command: {
          executable: "bash",
          args: ["e2e/serve.sh"],
          log: ".e2e/logs/guest.log",
          startupTimeout: 240_000,
        },
      },
    },
  ],
});
