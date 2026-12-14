import { baseName, dirName, isInside } from "../paths.js";
import type { RepoContext } from "../scan.js";
import { parseJsonConfig } from "../update-bots/tree.js";

/** Vendor directory names at any depth, lowercase. */
const ANY_DEPTH = new Set([
  "vendor",
  "vendors",
  "vendored",
  "_vendor",
  "_vendored",
  "extern",
  "external",
  "externals",
  ...["third", "3rd"].flatMap((third) => [`${third}_party`, `${third}-party`, `${third}party`]),
]);

/** Vendor directory names at the repo's root only, lowercase. */
const ROOT_ONLY = new Set(["deps", "dependencies"]);

/** Package-manager markers written inside a vendor directory. */
const MARKERS_INSIDE = ["modules.txt", "vendor.json", "autoload.php", "VENDOR.bazel"];

/** Package-manager markers written beside a vendor directory. */
const MARKERS_BESIDE = ["Gopkg.lock", "glide.lock", "jsonnetfile.json"];

/** The children of `vendor/` that Bundler writes. */
const BUNDLER_CHILDREN = ["bundle", "cache"];

/** File names that are not a unit inside a vendor directory, matched at their start. */
const NOT_UNIT_PREFIXES = ["readme", "license", "licence", "copying", "notice"];

/** The tracked directories of the repo, from the listing; the root is not among them. */
export function directoriesOf(files: readonly string[]): string[] {
  const directories = new Set<string>();
  for (const file of files) {
    for (let dir = dirName(file); dir !== "" && !directories.has(dir); dir = dirName(dir)) {
      directories.add(dir);
    }
  }
  return [...directories].sort();
}

/** Whether a directory has a conventional vendor directory name. */
export function isVendorDirectory(dir: string): boolean {
  const name = baseName(dir).toLowerCase();
  return ANY_DEPTH.has(name) || (!dir.includes("/") && ROOT_ONLY.has(name));
}

/**
 * The directories a package manager wrote, told by a marker, and every tracked `node_modules`:
 * nothing inside one is a copied-code item.
 */
export async function packageManagerDirectories(
  context: RepoContext,
  directories: readonly string[],
): Promise<string[]> {
  const written: string[] = [];
  for (const dir of directories) {
    if (baseName(dir) === "node_modules") {
      written.push(dir);
      continue;
    }
    if (!isVendorDirectory(dir)) continue;
    if (baseName(dir).toLowerCase() === "vendor") {
      for (const child of BUNDLER_CHILDREN) {
        if (context.isTrackedDirectory(`${dir}/${child}`)) written.push(`${dir}/${child}`);
      }
    }
    if (await isPackageManagers(context, dir)) written.push(dir);
  }
  return written;
}

async function isPackageManagers(context: RepoContext, dir: string): Promise<boolean> {
  const parent = dirName(dir);
  const beside = (name: string) => (parent === "" ? name : `${parent}/${name}`);
  if (MARKERS_INSIDE.some((name) => context.isTracked(`${dir}/${name}`))) return true;
  if (MARKERS_BESIDE.some((name) => context.isTracked(beside(name)))) return true;
  const crates = context.files.some(
    (file) => baseName(file) === ".cargo-checksum.json" && dirName(dirName(file)) === dir,
  );
  if (crates) return true;
  return denoVendors(context, beside("deno.json"));
}

/** Whether a tracked `deno.json` says `"vendor": true`. */
async function denoVendors(context: RepoContext, file: string): Promise<boolean> {
  if (!context.isTracked(file)) return false;
  const text = await context.readIfText(file);
  if (text === undefined) return false;
  const parsed = parseJsonConfig(text, "jsonc");
  if ("error" in parsed) return false;
  const vendor = parsed.tree.entries.findLast((member) => member.key === "vendor")?.value;
  return vendor?.type === "other" && vendor.value === true;
}

/** Whether a path is a package manager's directory or inside one. */
export function isWrittenByPackageManager(path: string, written: readonly string[]): boolean {
  return written.some((dir) => path === dir || isInside(path, dir));
}

/** One unit inside a vendor directory: a tracked direct child, a directory or a file. */
export interface Child {
  readonly path: string;
  readonly unit: "directory" | "file";
}

/**
 * The units of a directory by the vendor-directory rule: every tracked direct child, except
 * `__init__.py`, a README, licence or notice file, a dotfile and a `*.dist-info` directory.
 */
export function childUnits(context: RepoContext, dir: string): Child[] {
  const children = new Map<string, Child>();
  const prefix = `${dir}/`;
  for (const file of context.files) {
    if (!file.startsWith(prefix)) continue;
    const rest = file.slice(prefix.length);
    const slash = rest.indexOf("/");
    const name = slash === -1 ? rest : rest.slice(0, slash);
    const unit = slash === -1 ? "file" : "directory";
    if (unit === "file" && !isFileUnit(name)) continue;
    if (unit === "directory" && name.endsWith(".dist-info")) continue;
    children.set(name, { path: `${prefix}${name}`, unit });
  }
  return [...children.values()];
}

function isFileUnit(name: string): boolean {
  if (name === "__init__.py" || name.startsWith(".")) return false;
  const lower = name.toLowerCase();
  return !NOT_UNIT_PREFIXES.some((start) => lower.startsWith(start));
}
