import type { Repo } from "../scan.js";
import { baseName, dirName, inNodeModules, isInside, resolveIn } from "./files.js";
import { splitName } from "./specifier.js";
import { type Entry, entriesOf, type ObjectNode, stringAt, valueAt } from "./tree.js";

/** The sections of a `package.json` whose values may be a Yarn `patch:`. */
const YARN_PATCH_SECTIONS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
  "resolutions",
] as const;

/** A patch declared in a manifest: pnpm's or Bun's `patchedDependencies`, or a Yarn `patch:`. */
export interface PatchDeclaration {
  readonly form: "pnpm" | "yarn" | "bun";
  readonly section: readonly string[];
  readonly entry: Entry;
  readonly package: string;
  /** The version as written; undefined when none is written. */
  readonly version: string | undefined;
  /** The patch file's path as written. */
  readonly written: string;
  /** The patch file's path from the repo's root; undefined when it leaves the repo. */
  readonly patchFile: string | undefined;
}

/** The patches declared in one `package.json` or `pnpm-workspace.yaml`. */
export function declaredPatches(file: string, tree: ObjectNode, repo: Repo): PatchDeclaration[] {
  const dir = dirName(file);
  const found: PatchDeclaration[] = [];
  const keyed = (
    form: "pnpm" | "bun",
    section: readonly string[],
    node: ObjectNode | undefined,
  ) => {
    for (const entry of entriesOf(node)) {
      if (entry.value.type !== "string") continue;
      const { name, rest } = splitName(entry.key.trim());
      const written = entry.value.value;
      found.push({
        form,
        section,
        entry,
        package: name,
        version: rest,
        written,
        patchFile: resolveIn(dir, written),
      });
    }
  };
  const asObject = (node: ReturnType<typeof valueAt>) =>
    node?.type === "object" ? node : undefined;

  if (baseName(file) !== "package.json") {
    keyed("pnpm", ["patchedDependencies"], asObject(valueAt(tree, "patchedDependencies")));
    return found;
  }
  keyed(
    "pnpm",
    ["pnpm", "patchedDependencies"],
    asObject(valueAt(tree, "pnpm", "patchedDependencies")),
  );
  keyed("bun", ["patchedDependencies"], asObject(valueAt(tree, "patchedDependencies")));
  for (const section of YARN_PATCH_SECTIONS) {
    for (const entry of entriesOf(valueAt(tree, section))) {
      if (entry.value.type !== "string") continue;
      const patch = readYarnPatch(entry.value.value);
      if (patch === undefined) continue;
      const root = yarnProjectRoot(repo, dir);
      // A relative path is relative to the package that declares the patch; for `resolutions`,
      // that is the project's top.
      const base = section === "resolutions" ? root : dir;
      for (const written of patch.paths) {
        const patchFile = written.startsWith("~/")
          ? resolveIn(root, written.slice(2))
          : resolveIn(base, written);
        found.push({
          form: "yarn",
          section: [section],
          entry,
          package: section === "resolutions" ? patch.package : entry.key,
          version: patch.version,
          written,
          patchFile,
        });
      }
    }
  }
  return found;
}

/**
 * Reads a Yarn `patch:` value: `patch:<source>#<paths>::<bindings>`, the source URL-encoded,
 * several paths joined by `&`, each possibly marked `optional!`. A `builtin<…>` path is one of
 * Yarn's own patches, not a file, and is left out.
 */
export function readYarnPatch(
  value: string,
): { package: string; version: string | undefined; paths: string[] } | undefined {
  const text = value.trim();
  if (!text.startsWith("patch:")) return undefined;
  const hash = text.indexOf("#");
  if (hash === -1) return undefined;
  let source: string;
  try {
    source = decodeURIComponent(text.slice("patch:".length, hash));
  } catch {
    source = text.slice("patch:".length, hash);
  }
  const { name, rest } = splitName(source);
  const version = rest?.startsWith("npm:") ? rest.slice("npm:".length) : rest;
  const pathsText = text.slice(hash + 1).split("::")[0] ?? "";
  const paths = pathsText
    .split("&")
    .map((path) => path.replace(/^optional!/, ""))
    .filter((path) => path !== "" && !path.startsWith("builtin<"));
  return { package: name, version, paths };
}

/** Yarn's project root for a manifest: the nearest directory with a `yarn.lock` or `.yarnrc.yml`. */
function yarnProjectRoot(repo: Repo, dir: string): string {
  for (let at = dir; ; at = dirName(at)) {
    const prefix = at === "" ? "" : `${at}/`;
    if (repo.isTracked(`${prefix}yarn.lock`) || repo.isTracked(`${prefix}.yarnrc.yml`)) return at;
    if (at === "") return "";
  }
}

/** A patch-package patch file's name, read. */
export interface PatchPackageName {
  readonly package: string;
  /** The packages above it, for the nested form `a++b`. */
  readonly parents: readonly string[];
  readonly version: string;
}

/**
 * Reads a patch-package patch as patch-package 8 does, from its path inside the patch folder:
 * `<name>+<version>.patch`, a scope's `/` written as `+`, the nested form `a++b+<version>`, an
 * optional sequence number and description after the version, and an optional `.dev` before
 * `.patch`. A subfolder is part of the name it reads.
 */
export function readPatchPackageName(path: string): PatchPackageName | undefined {
  if (!path.endsWith(".patch")) return undefined;
  const names = path.replace(/(\.dev)?\.patch$/, "").split("++");
  const last = (names.pop() ?? "").split("+");
  const at = last.findIndex((part, index) => index > 0 && /^\d+\.\d+\.\d+.*$/.test(part));
  if (at === -1) return undefined;
  const version = last[at] ?? "";
  const sequence = last.slice(at + 1);
  if (sequence.length > 2 || (sequence.length > 0 && !/^\d+$/.test(sequence[0] ?? ""))) {
    return undefined;
  }
  const name = packageName(last.slice(0, at));
  const parents = names.map((parent) => packageName(parent.split("+")));
  if (name === undefined || parents.some((parent) => parent === undefined)) return undefined;
  return { package: name, parents: parents as string[], version };
}

/** `["@scope", "name"]` is `@scope/name`; `["name"]` is `name`; more parts are not a name. */
function packageName(parts: readonly string[]): string | undefined {
  const [first, second] = parts;
  if (first === undefined || first === "" || parts.length > 2) return undefined;
  if (parts.length === 1) return first;
  return second === undefined || second === "" ? undefined : `${first}/${second}`;
}

/**
 * Every patch-package patch: a tracked file named in patch-package's form, in the `patches/`
 * folder next to a `package.json` that names `patch-package`, or in the folder a `--patch-dir` in
 * its scripts names, and not pointed at by a declaration. Mapped to its name, read.
 */
export function patchPackageFiles(
  repo: Repo,
  packageJsons: ReadonlyMap<string, ObjectNode>,
  declared: ReadonlySet<string>,
): Map<string, PatchPackageName> {
  const folders = new Set<string>();
  for (const [file, tree] of packageJsons) {
    const scripts = entriesOf(valueAt(tree, "scripts"))
      .map((entry) => (entry.value.type === "string" ? entry.value.value : ""))
      .filter((script) => /\bpatch-package\b/.test(script));
    const named =
      scripts.length > 0 ||
      ["dependencies", "devDependencies", "optionalDependencies"].some(
        (section) => stringAt(tree, section, "patch-package") !== undefined,
      );
    if (!named) continue;
    const dir = dirName(file);
    const chosen = [resolveIn(dir, "patches")];
    for (const script of scripts) {
      for (const match of script.matchAll(/--patch-dir(?:=|\s+)("[^"]*"|'[^']*'|\S+)/g)) {
        chosen.push(resolveIn(dir, (match[1] ?? "").replace(/^["']|["']$/g, "")));
      }
    }
    for (const folder of chosen) {
      if (folder !== undefined) folders.add(folder);
    }
  }
  const files = new Map<string, PatchPackageName>();
  for (const file of repo.files) {
    if (!file.endsWith(".patch") || inNodeModules(file) || declared.has(file)) continue;
    for (const folder of folders) {
      if (!isInside(file, folder)) continue;
      const read = readPatchPackageName(file.slice(folder.length + (folder === "" ? 0 : 1)));
      if (read !== undefined) {
        files.set(file, read);
        break;
      }
    }
  }
  return files;
}
