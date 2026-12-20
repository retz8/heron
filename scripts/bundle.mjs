// Builds each action's entry into one file committed beside its action.yml, Heron's dependencies
// inside it, and the licenses of the dependencies it carries into licenses.txt beside it.
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";

const ACTIONS = [
  { entry: "src/actions/before-entry.ts", out: "actions/before" },
  { entry: "src/actions/after-entry.ts", out: "actions/after" },
];

const BANNER =
  'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);';

for (const { entry, out } of ACTIONS) {
  const result = await build({
    entryPoints: [entry],
    outfile: join(out, "index.js"),
    bundle: true,
    platform: "node",
    target: "node22",
    format: "esm",
    // jsonc-parser's main entry is a UMD build that cannot be bundled; its ES module build can.
    mainFields: ["module", "main"],
    // Dependencies written as CommonJS call require, which an ES module does not have.
    banner: { js: BANNER },
    legalComments: "none",
    metafile: true,
    logLevel: "warning",
  });
  await writeFile(join(out, "licenses.txt"), await licenses(result.metafile), "utf8");
}

/** The name, version and license text of every package the bundle carries, by name. */
async function licenses(metafile) {
  const packages = new Map();
  for (const input of Object.keys(metafile.inputs)) {
    const at = input.lastIndexOf("node_modules/");
    if (at === -1) continue;
    const rest = input.slice(at + "node_modules/".length).split("/");
    const name = rest[0]?.startsWith("@") ? `${rest[0]}/${rest[1]}` : rest[0];
    const dir = `${input.slice(0, at)}node_modules/${name}`;
    packages.set(name, dir);
  }
  const sections = [];
  for (const name of [...packages.keys()].sort()) {
    const dir = packages.get(name);
    const manifest = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
    const files = (await readdir(dir)).filter((file) => /^(licen[cs]e|copying)/i.test(file)).sort();
    const texts = await Promise.all(files.map((file) => readFile(join(dir, file), "utf8")));
    const text = texts.map((t) => t.trim()).join("\n\n") || `License: ${manifest.license}`;
    sections.push(`${name}@${manifest.version} (${manifest.license})\n\n${text}`);
  }
  const rule = `\n\n${"-".repeat(72)}\n\n`;
  return `The packages this bundle carries, and their licenses.${rule}${sections.join(rule)}\n`;
}
