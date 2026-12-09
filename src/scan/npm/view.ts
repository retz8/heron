import { parse as parseToml } from "smol-toml";
import type { FileContext, Repo } from "../scan.js";
import { baseName, dirName, inNodeModules, isInside } from "./files.js";
import { declaredPatches, type PatchPackageName, patchPackageFiles } from "./patch-forms.js";
import { type ObjectNode, type Parsed, parseJson, parseYaml, stringAt } from "./tree.js";

export const PACKAGE_JSON = "package.json";
export const PNPM_WORKSPACE = "pnpm-workspace.yaml";

/** What the npm finders share about one scan's checkout. */
export interface NpmView {
  /** Every `package.json` outside `node_modules`, parsed, in order. */
  readonly packageJsons: ReadonlyMap<string, Parsed | undefined>;
  /** Every `pnpm-workspace.yaml` outside `node_modules`, parsed, in order. */
  readonly pnpmWorkspaces: ReadonlyMap<string, Parsed | undefined>;
  /** The `name` of every tracked `package.json`: the repo's own packages. */
  readonly ownNames: ReadonlySet<string>;
  /** The directories whose config says to save exact. */
  readonly exactDirs: readonly string[];
  /** The patch files a pnpm, Bun or Yarn declaration points at, from the repo's root. */
  readonly declaredPatchFiles: ReadonlySet<string>;
  /** Every patch-package patch: the patch file, and its name read. */
  readonly patchPackage: ReadonlyMap<string, PatchPackageName>;
}

const CONFIG_FILES = new Set([".npmrc", ".yarnrc", ".yarnrc.yml", "bunfig.toml", PNPM_WORKSPACE]);

/** One view per scan: the listing is the same object for every finder of a scan. */
const views = new WeakMap<readonly string[], Promise<NpmView>>();

export function npmView(repo: Repo): Promise<NpmView> {
  let view = views.get(repo.files);
  if (view === undefined) {
    view = buildView(repo);
    views.set(repo.files, view);
  }
  return view;
}

/** The npm files of the listing: every file with that name outside `node_modules`. */
export function npmFiles(repo: Repo, name: string): string[] {
  return repo.files.filter((file) => baseName(file) === name && !inNodeModules(file));
}

async function buildView(repo: Repo): Promise<NpmView> {
  const packageJsons = new Map<string, Parsed | undefined>();
  for (const file of npmFiles(repo, PACKAGE_JSON)) {
    const text = await repo.readIfText(file);
    packageJsons.set(file, text === undefined ? undefined : parseJson(text));
  }
  const pnpmWorkspaces = new Map<string, Parsed | undefined>();
  for (const file of npmFiles(repo, PNPM_WORKSPACE)) {
    const text = await repo.readIfText(file);
    pnpmWorkspaces.set(file, text === undefined ? undefined : parseYaml(text));
  }

  const ownNames = new Set<string>();
  for (const parsed of packageJsons.values()) {
    const name =
      parsed !== undefined && "tree" in parsed ? stringAt(parsed.tree, "name") : undefined;
    if (name !== undefined && name !== "") ownNames.add(name);
  }

  const exactDirs: string[] = [];
  for (const file of repo.files) {
    if (!CONFIG_FILES.has(baseName(file)) || inNodeModules(file)) continue;
    const text = await repo.readIfText(file);
    if (text !== undefined && saysSaveExact(baseName(file), text, pnpmWorkspaces.get(file))) {
      exactDirs.push(dirName(file));
    }
  }

  const declaredPatchFiles = new Set<string>();
  for (const [file, parsed] of [...packageJsons, ...pnpmWorkspaces]) {
    if (parsed === undefined || !("tree" in parsed)) continue;
    for (const patch of declaredPatches(file, parsed.tree, repo)) {
      if (patch.patchFile !== undefined) declaredPatchFiles.add(patch.patchFile);
    }
  }

  const trees = new Map<string, ObjectNode>();
  for (const [file, parsed] of packageJsons) {
    if (parsed !== undefined && "tree" in parsed) trees.set(file, parsed.tree);
  }
  const patchPackage = patchPackageFiles(repo, trees, declaredPatchFiles);

  return { packageJsons, pnpmWorkspaces, ownNames, exactDirs, declaredPatchFiles, patchPackage };
}

/**
 * The parsed tree of the npm manifest a finder is finding items in. A file that is not text or
 * cannot be parsed gives undefined, with a warning.
 */
export async function parsedFor(context: FileContext): Promise<ObjectNode | undefined> {
  const text = await context.read(context.file);
  if (text === undefined) return undefined;
  const view = await npmView(context);
  const parsed =
    view.packageJsons.get(context.file) ??
    view.pnpmWorkspaces.get(context.file) ??
    (baseName(context.file) === PNPM_WORKSPACE ? parseYaml(text) : parseJson(text));
  if ("error" in parsed) {
    context.warn(parsed.error);
    return undefined;
  }
  return parsed.tree;
}

/** Whether a manifest's directory is covered by config that says to save exact. */
export function savesExact(view: NpmView, file: string): boolean {
  return view.exactDirs.some((dir) => isInside(file, dir));
}

/** Whether one config file says to save exact. A file that cannot be parsed says nothing. */
function saysSaveExact(name: string, text: string, workspace: Parsed | undefined): boolean {
  switch (name) {
    case ".npmrc": {
      const settings = iniSettings(text, "=");
      return isTrue(settings.get("save-exact")) || settings.get("save-prefix") === "";
    }
    case ".yarnrc": {
      const settings = iniSettings(text, " ");
      return isTrue(settings.get("save-exact")) || settings.get("save-prefix") === "";
    }
    case ".yarnrc.yml": {
      const parsed = parseYaml(text);
      return "tree" in parsed && stringAt(parsed.tree, "defaultSemverRangePrefix") === "";
    }
    case PNPM_WORKSPACE: {
      if (workspace === undefined || !("tree" in workspace)) return false;
      return (
        isTrue(stringAt(workspace.tree, "saveExact")) ||
        stringAt(workspace.tree, "savePrefix") === ""
      );
    }
    case "bunfig.toml": {
      try {
        const install = parseToml(text).install;
        return (
          typeof install === "object" &&
          install !== null &&
          (install as { exact?: unknown }).exact === true
        );
      } catch {
        return false;
      }
    }
    default:
      return false;
  }
}

/**
 * The settings of an `.npmrc` (`key=value`) or a Yarn 1 `.yarnrc` (`key value`): comments
 * dropped, quotes taken off a value.
 */
function iniSettings(text: string, separator: "=" | " "): Map<string, string> {
  const settings = new Map<string, string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#") || line.startsWith(";")) continue;
    const at = separator === "=" ? line.indexOf("=") : line.search(/\s/);
    const key = unquote((at === -1 ? line : line.slice(0, at)).trim());
    // In an `.npmrc`, a key written alone is set to true.
    const bare = separator === "=" ? "true" : "";
    const value = at === -1 ? bare : unquote(line.slice(at + 1).trim());
    settings.set(key, value);
  }
  return settings;
}

function unquote(text: string): string {
  const quoted = /^"(.*)"$/.exec(text) ?? /^'(.*)'$/.exec(text);
  return quoted?.[1] ?? text;
}

function isTrue(value: string | undefined): boolean {
  return value === "true";
}
