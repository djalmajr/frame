// The published package must be importable: `bun run build` plus
// `npm pack` has to give a tarball with dist and its types, and importing
// dist from there gives a usable Frame component.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

const root = join(import.meta.dir, "..");
mkdirSync(join(root, ".tmp"), { recursive: true });
const work = mkdtempSync(join(root, ".tmp", "pack-"));

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
  if (registeredHere) GlobalRegistrator.unregister();
});

const run = (args: string[], cwd: string) => {
  const result = spawnSync(args[0], args.slice(1), { cwd, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(
      `${args.join(" ")} failed (${result.status})\n${result.stdout}\n${result.stderr}`,
    );
  }
  return result.stdout;
};

let tarball = "";
let extracted = "";

let registeredHere = false;
beforeAll(() => {
  // @zomme/frame registers a custom element at import time. The test
  // preload may already have registered the globals.
  try {
    GlobalRegistrator.register();
    registeredHere = true;
  } catch {
    // Already registered by the preload.
  }
  // A fresh dist, so a stale asset from an earlier build cannot hide a
  // missing one.
  rmSync(join(root, "dist"), { recursive: true, force: true });
  run(["bun", "run", "build"], root);
  const packed = run(["npm", "pack", "--pack-destination", work], root);
  tarball = join(work, packed.trim().split("\n").pop() ?? "");
  expect(existsSync(tarball)).toBe(true);
  extracted = join(work, "extracted");
  run(["mkdir", "-p", extracted], root);
  run(["tar", "-xzf", tarball, "-C", extracted], root);
}, 120_000);

describe("npm pack", () => {
  test("the tarball contains dist and its types", () => {
    const listing = run(["tar", "-tzf", tarball], root);
    const entries = listing.split("\n");
    expect(entries).toContain("package/dist/index.js");
    expect(entries).toContain("package/dist/index.d.ts");
    expect(entries).toContain("package/dist/Frame.d.ts");
    expect(entries).not.toContain("package/src/Frame.vue");
    expect(entries.some((entry) => entry.endsWith(".vue"))).toBe(false);
  });

  test("the packed package imports, and Frame is a component", async () => {
    const pkgDir = join(extracted, "package");
    // Resolve the peer dependencies from this workspace, without writing
    // through the links.
    const links: [string, string][] = [
      ["vue", join(root, "node_modules", "vue")],
      ["vue-router", join(root, "node_modules", "vue-router")],
      ["@zomme/frame", join(root, "..", "frame")],
    ];
    run(["mkdir", "-p", join(pkgDir, "node_modules", "@zomme")], root);
    for (const [name, target] of links) {
      const link = join(pkgDir, "node_modules", name);
      if (!existsSync(link)) symlinkSync(target, link, "junction");
    }
    const mod = (await import(pathToFileURL(join(pkgDir, "dist", "index.js")).href)) as {
      Frame: unknown;
      setupRouterSync: unknown;
      useFrameSDK: unknown;
    };
    expect(typeof mod.Frame).toBe("object");
    expect((mod.Frame as { name?: string }).name).toBe("Frame");
    expect(typeof mod.setupRouterSync).toBe("function");
    expect(typeof mod.useFrameSDK).toBe("function");
    const manifest = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")) as {
      files?: string[];
      dependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
    };
    expect(manifest.files).toContain("dist");
    // npm does not understand workspace: ranges; the packed manifest
    // must only carry ranges npm can install.
    for (const section of [manifest.dependencies, manifest.peerDependencies]) {
      for (const [name, range] of Object.entries(section ?? {})) {
        expect(range, `${name} in ${JSON.stringify(section)}`).not.toContain("workspace:");
      }
    }
    expect(manifest.peerDependencies?.["@zomme/frame"]).toBe("^1.3.0");
  });
});
