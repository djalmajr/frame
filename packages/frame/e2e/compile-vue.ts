// Compiles the real packages/frame-vue/src/Frame.vue to a plain module the
// e2e pages can import. The published dist cannot be used for this: `bun
// build` copies the .vue file as an asset and exports its path as a string.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc";

const root = join(import.meta.dir, "..");
const source = readFileSync(join(root, "..", "frame-vue", "src", "Frame.vue"), "utf8");
const { descriptor, errors } = parse(source, { filename: "Frame.vue" });
if (errors.length > 0 || !descriptor.scriptSetup || !descriptor.template) {
  throw new Error(`Frame.vue parse failed: ${errors.map((e) => e.message).join("; ")}`);
}

const id = "frame-vue-e2e";
const script = compileScript(descriptor, { id });
const template = compileTemplate({
  source: descriptor.template.content,
  filename: "Frame.vue",
  id,
  compilerOptions: { mode: "module", bindingMetadata: script.bindings },
});

const body = script.content.replace(/export default/, "const __sfc__ =");
const render = template.code.replace(/export function render/, "function render");
const outDir = join(root, ".e2e", "vue");
mkdirSync(outDir, { recursive: true });
writeFileSync(
  join(outDir, "Frame.ts"),
  `${body}\n${render}\n__sfc__.render = render;\nexport default __sfc__;\n`,
);
console.log("compiled Frame.vue to .e2e/vue/Frame.ts");
