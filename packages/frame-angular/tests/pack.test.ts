// The published package must be importable: `bun run build` plus
// `npm pack` has to give a tarball with dist and its types, and importing
// the dist from there gives usable services and helpers.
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

beforeAll(() => {
  try {
    GlobalRegistrator.register();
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
}, 180_000);

describe("npm pack", () => {
  test("the tarball contains dist and its types", () => {
    const listing = run(["tar", "-tzf", tarball], root);
    const entries = listing.split("\n");
    expect(entries.some((entry) => entry.includes("dist/fesm2022/zomme-frame-angular.mjs"))).toBe(
      true,
    );
    expect(entries.some((entry) => entry.includes("dist/types/zomme-frame-angular.d.ts"))).toBe(
      true,
    );
    expect(entries).not.toContain("package/src/frame-sdk.service.ts");
  });

  test("the packed package imports, and the public API is usable", async () => {
    const pkgDir = join(extracted, "package");
    const links: [string, string][] = [
      ["@angular/core", join(root, "node_modules", "@angular", "core")],
      ["@angular/router", join(root, "node_modules", "@angular", "router")],
      ["rxjs", join(root, "node_modules", "rxjs")],
      ["@zomme/frame", join(root, "..", "frame")],
    ];
    run(["mkdir", "-p", join(pkgDir, "node_modules", "@angular")], root);
    run(["mkdir", "-p", join(pkgDir, "node_modules", "@zomme")], root);
    for (const [name, target] of links) {
      const link = join(pkgDir, "node_modules", name);
      if (!existsSync(link)) symlinkSync(target, link, "junction");
    }
    // The packed bundle uses the JIT compiler for partially compiled
    // Angular injectables, so load it before importing the dist.
    await import("@angular/compiler");
    const mod = (await import(
      pathToFileURL(join(pkgDir, "dist", "fesm2022", "zomme-frame-angular.mjs")).href
    )) as Record<string, unknown>;
    expect(typeof mod.FrameSDKService).toBe("function");
    expect(typeof mod.FramePropsService).toBe("function");
    expect(typeof mod.injectFrameProps).toBe("function");
    expect(typeof mod.provideFrameSDK).toBe("function");
    expect(typeof mod.setupRouterSync).toBe("function");
    expect(typeof mod.isStandaloneMode).toBe("function");
    expect(mod.frameSDK).toBeTruthy();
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
    expect(manifest.peerDependencies?.["@zomme/frame"]).toBeTruthy();
  });
});
