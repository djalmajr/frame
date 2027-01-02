// Serves the built e2e pages on two ports: 4321 for the host pages and 4322
// for the guest pages, so the guest has another origin. Both ports serve the
// same build directory.
import { join } from "node:path";

const root = join(import.meta.dir, "..", ".e2e", "dist");

const types: Record<string, string> = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".json": "application/json",
  ".svg": "image/svg+xml",
};

const fetch = async (request: Request) => {
  const url = new URL(request.url);
  const path = url.pathname === "/" ? "/host.html" : url.pathname;
  // An image that takes `ms` to come: it holds the load event of its page.
  if (path === "/slow.svg") {
    await Bun.sleep(Number(url.searchParams.get("ms") ?? 0));
    return new Response(`<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>`, {
      headers: { "Cache-Control": "no-store", "Content-Type": "image/svg+xml" },
    });
  }
  const file = join(root, path.replace(/^\/+/, ""));
  if (!file.startsWith(root)) {
    return new Response("Not found", { status: 404 });
  }
  const contents = await Bun.file(file)
    .exists()
    .then((exists) => (exists ? Bun.file(file) : null));
  if (!contents) {
    return new Response("Not found", { status: 404 });
  }
  const extension = path.slice(path.lastIndexOf("."));
  return new Response(contents, {
    headers: { "Content-Type": types[extension] ?? "application/octet-stream" },
  });
};

Bun.serve({ fetch, port: 4321, hostname: "127.0.0.1" });
Bun.serve({ fetch, port: 4322, hostname: "127.0.0.1" });
console.log("frame e2e host on http://127.0.0.1:4321, guest on http://127.0.0.1:4322");
