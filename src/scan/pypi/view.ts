import { baseName, dirName, hasDirectory, isInside, resolveIn } from "../paths.js";
import type { FileContext, Repo } from "../scan.js";
import { normalizeName } from "./requirement.js";
import { readRequirementsFile } from "./requirements-file.js";
import { cfgFiles, cfgOption, parseSetupCfg } from "./setup-cfg.js";
import { readSetupPy } from "./setup-py.js";
import {
  type ParsedToml,
  parseToml,
  type TomlNode,
  type TomlTable,
  tomlAt,
  tomlEntries,
  tomlItems,
  tomlString,
} from "./toml.js";
import type { CapRule } from "./version.js";

export const PYPROJECT = "pyproject.toml";
export const UV_TOML = "uv.toml";
export const PDM_TOML = "pdm.toml";
export const PIPFILE = "Pipfile";
export const SETUP_CFG = "setup.cfg";
export const SETUP_PY = "setup.py";

/** How the bound a `pyproject.toml`'s own tool writes by default is read. */
export interface Bounds {
  readonly rule: CapRule;
  /** Whether the tool's config says to save exact. */
  readonly exact: boolean;
}

/** A file pulled in by another, named by a path that is not a tracked file. */
export interface MissingFile {
  readonly written: string;
  readonly how: string;
}

export interface UvWorkspace {
  readonly dir: string;
  readonly members: readonly string[];
  readonly exclude: readonly string[];
}

/** What the PyPI finders share about one scan's checkout. */
export interface PypiView {
  /** Every TOML file a PyPI finder reads, parsed, by path. */
  readonly tomls: ReadonlyMap<string, ParsedToml | undefined>;
  /** The normalized names of the repo's own Python packages. */
  readonly ownNames: ReadonlySet<string>;
  /**
   * By directory, the uv config uv itself stops at: a `uv.toml`, or else a `pyproject.toml`
   * with a `[tool.uv]` table, with the bounds its `add-bounds` gives, uv's default when unset.
   */
  readonly uvConfigs: ReadonlyMap<string, Bounds>;
  /** uv's workspaces: the directory of each root, and its `members` and `exclude` globs. */
  readonly uvWorkspaces: readonly UvWorkspace[];
  /** PDM's bound settings, by directory. */
  readonly pdmSettings: ReadonlyMap<string, Bounds>;
  /** Every requirements and constraints file, and which of the two it is. */
  readonly requirementsFiles: ReadonlyMap<string, "requirements" | "constraints">;
  /** By file, the files it pulls in that are not tracked. */
  readonly missing: ReadonlyMap<string, readonly MissingFile[]>;
}

/** Whether a path has a directory of installed packages anywhere in it. */
export function inInstalledPackages(path: string): boolean {
  return hasDirectory(path, "site-packages") || hasDirectory(path, "__pypackages__");
}

/** The PyPI files of the listing with that name, outside installed packages. */
export function pypiFiles(repo: Repo, name: string): string[] {
  return repo.files.filter((file) => baseName(file) === name && !inInstalledPackages(file));
}

/** One view per scan: the listing is the same object for every finder of a scan. */
const views = new WeakMap<readonly string[], Promise<PypiView>>();

export function pypiView(repo: Repo): Promise<PypiView> {
  let view = views.get(repo.files);
  if (view === undefined) {
    view = buildView(repo);
    views.set(repo.files, view);
  }
  return view;
}

const TOML_FILES = [PYPROJECT, UV_TOML, PDM_TOML, PIPFILE];

async function buildView(repo: Repo): Promise<PypiView> {
  const tomls = new Map<string, ParsedToml | undefined>();
  for (const name of TOML_FILES) {
    for (const file of pypiFiles(repo, name)) {
      const text = await repo.readIfText(file);
      tomls.set(file, text === undefined ? undefined : parseToml(text));
    }
  }
  const treeOf = (file: string): TomlTable | undefined => {
    const parsed = tomls.get(file);
    return parsed !== undefined && "tree" in parsed ? parsed.tree : undefined;
  };

  const ownNames = new Set<string>();
  const addName = (name: string | undefined) => {
    if (name !== undefined && name.trim() !== "") ownNames.add(normalizeName(name));
  };
  for (const file of pypiFiles(repo, PYPROJECT)) {
    addName(tomlString(treeOf(file), "project", "name"));
    addName(tomlString(treeOf(file), "tool", "poetry", "name"));
  }

  // Files pulled in, each with how it was reached.
  const reached = new Map<string, { requirements: boolean; constraints: boolean }>();
  const missing = new Map<string, MissingFile[]>();
  const queue: string[] = [];
  const reach = (from: string, written: string, how: string, constraints: boolean) => {
    if (written.includes("://")) return;
    const target = resolveIn(dirName(from), written);
    if (target === undefined || !repo.isTracked(target) || inInstalledPackages(target)) {
      const list = missing.get(from) ?? [];
      list.push({ written, how });
      missing.set(from, list);
      return;
    }
    const known = reached.get(target);
    if (known === undefined) {
      reached.set(target, { requirements: !constraints, constraints });
      queue.push(target);
    } else if (constraints) known.constraints = true;
    else known.requirements = true;
  };

  for (const file of pypiFiles(repo, PYPROJECT)) {
    const dynamic = tomlAt(treeOf(file), "tool", "setuptools", "dynamic");
    for (const path of setuptoolsFiles(tomlAt(dynamic, "dependencies"))) {
      reach(file, path, "in [tool.setuptools.dynamic]", false);
    }
    for (const extra of tomlEntries(tomlAt(dynamic, "optional-dependencies"))) {
      for (const path of setuptoolsFiles(extra.value)) {
        reach(file, path, "in [tool.setuptools.dynamic]", false);
      }
    }
  }
  for (const file of pypiFiles(repo, SETUP_CFG)) {
    const text = await repo.readIfText(file);
    if (text === undefined) continue;
    const sections = parseSetupCfg(text);
    addName(cfgOption(sections, "metadata", "name")?.lines[0]?.text);
    const requires = cfgOption(sections, "options", "install_requires");
    for (const path of (requires === undefined ? undefined : cfgFiles(requires)) ?? []) {
      reach(file, path, "with file: in install_requires", false);
    }
  }
  for (const file of pypiFiles(repo, SETUP_PY)) {
    const text = await repo.readIfText(file);
    if (text === undefined) continue;
    const read = readSetupPy(text);
    if ("name" in read) addName(read.name);
  }

  const byName = repo.files.filter((file) => !inInstalledPackages(file) && namedRequirements(file));
  const byConstraintName = repo.files.filter(
    (file) => !inInstalledPackages(file) && namedConstraints(file),
  );
  queue.push(...byName, ...byConstraintName);
  const seen = new Set<string>();
  while (queue.length > 0) {
    const file = queue.shift() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    const text = await repo.readIfText(file);
    if (text === undefined) continue;
    for (const line of readRequirementsFile(text)) {
      if (line.type !== "include") continue;
      reach(file, line.path, line.constraint ? "with -c" : "with -r", line.constraint);
    }
  }

  const requirementsFiles = new Map<string, "requirements" | "constraints">();
  for (const file of byName) requirementsFiles.set(file, "requirements");
  for (const [file, how] of reached) {
    if (how.requirements) requirementsFiles.set(file, "requirements");
  }
  for (const file of byConstraintName) {
    if (!requirementsFiles.has(file)) requirementsFiles.set(file, "constraints");
  }
  for (const [file, how] of reached) {
    if (how.constraints && !requirementsFiles.has(file)) requirementsFiles.set(file, "constraints");
  }

  const uvConfigs = new Map<string, Bounds>();
  const uvWorkspaces: UvWorkspace[] = [];
  for (const file of pypiFiles(repo, PYPROJECT)) {
    const uv = tomlAt(treeOf(file), "tool", "uv");
    if (uv?.type !== "table") continue;
    uvConfigs.set(dirName(file), uvBounds(tomlString(uv, "add-bounds")));
    const workspace = tomlAt(uv, "workspace");
    if (workspace?.type === "table") {
      uvWorkspaces.push({
        dir: dirName(file),
        members: strings(tomlAt(workspace, "members")),
        exclude: strings(tomlAt(workspace, "exclude")),
      });
    }
  }
  // In one directory, a uv.toml is read and the [tool.uv] beside it is not.
  for (const file of pypiFiles(repo, UV_TOML)) {
    uvConfigs.set(dirName(file), uvBounds(tomlString(treeOf(file), "add-bounds")));
  }
  const pdmSettings = new Map<string, Bounds>();
  for (const file of pypiFiles(repo, PDM_TOML)) {
    const bounds = pdmBounds(tomlString(treeOf(file), "strategy", "save"));
    if (bounds !== undefined) pdmSettings.set(dirName(file), bounds);
  }

  return { tomls, ownNames, uvConfigs, uvWorkspaces, pdmSettings, requirementsFiles, missing };
}

/** The files setuptools' `{file = …}` names: one path, or a list of them. */
function setuptoolsFiles(node: TomlNode | undefined): string[] {
  const file = tomlAt(node, "file");
  if (file?.type === "string") return [file.value];
  return tomlItems(file).flatMap((item) =>
    item.value.type === "string" ? [item.value.value] : [],
  );
}

/** A requirements file by its name: `requirements` in its name, or in a `requirements` directory. */
function namedRequirements(file: string): boolean {
  if (!/\.(txt|in)$/.test(file)) return false;
  return baseName(file).includes("requirements") || hasDirectory(file, "requirements");
}

/** A constraints file by its name. */
function namedConstraints(file: string): boolean {
  return file.endsWith(".txt") && baseName(file).includes("constraints");
}

/** The strings of an array. */
function strings(node: TomlNode | undefined): string[] {
  return tomlItems(node).flatMap((item) =>
    item.value.type === "string" ? [item.value.value] : [],
  );
}

/** The bounds of uv's `add-bounds`; uv's default, a lower bound alone, when it is unset. */
function uvBounds(value: string | undefined): Bounds {
  switch (value) {
    case "major":
      return { rule: "caret", exact: false };
    case "minor":
      return { rule: "next-minor", exact: false };
    case "exact":
      return { rule: "any-upper-bound", exact: true };
    default:
      return { rule: "any-upper-bound", exact: false };
  }
}

function pdmBounds(value: string | undefined): Bounds | undefined {
  switch (value) {
    case "minimum":
    case "wildcard":
      return { rule: "any-upper-bound", exact: false };
    case "compatible":
      return { rule: "caret", exact: false };
    case "safe_compatible":
      return { rule: "next-minor", exact: false };
    case "exact":
      return { rule: "any-upper-bound", exact: true };
    default:
      return undefined;
  }
}

/** Whether a `pyproject.toml` is managed by Poetry: a `[tool.poetry]` table or its build backend. */
export function isPoetry(tree: TomlTable): boolean {
  if (tomlAt(tree, "tool", "poetry")?.type === "table") return true;
  const backend = tomlString(tree, "build-system", "build-backend") ?? "";
  return backend.startsWith("poetry.");
}

/**
 * The bounds a `pyproject.toml` is judged by: Poetry's; or, of uv's setting and PDM's, the one
 * found nearer, uv's on a tie.
 */
export function boundsFor(view: PypiView, file: string, tree: TomlTable): Bounds {
  if (isPoetry(tree)) return { rule: "caret", exact: false };
  const uv = uvSetting(view, dirName(file));
  const pdm = nearest(view.pdmSettings, dirName(file));
  if (uv !== undefined && (pdm === undefined || uv.dir.length >= pdm.dir.length)) return uv.bounds;
  return pdm?.bounds ?? { rule: "any-upper-bound", exact: false };
}

/**
 * uv's setting for a project, found where uv finds it: from the workspace root for a member of a
 * workspace, from the project's own directory otherwise, the first uv config going up deciding.
 */
function uvSetting(view: PypiView, dir: string): { dir: string; bounds: Bounds } | undefined {
  const root = workspaceRoot(view, dir);
  return nearest(view.uvConfigs, root ?? dir);
}

/** The directory of the workspace whose members name this directory, the nearest one. */
function workspaceRoot(view: PypiView, dir: string): string | undefined {
  let found: UvWorkspace | undefined;
  for (const workspace of view.uvWorkspaces) {
    if (!isInside(dir, workspace.dir) && dir !== workspace.dir) continue;
    const relative = workspace.dir === "" ? dir : dir.slice(workspace.dir.length + 1);
    const member =
      dir === workspace.dir ||
      (workspace.members.some((glob) => matchesGlob(relative, glob)) &&
        !workspace.exclude.some((glob) => matchesGlob(relative, glob)));
    if (member && (found === undefined || workspace.dir.length > found.dir.length)) {
      found = workspace;
    }
  }
  return found?.dir;
}

/** The entry of the nearest directory at or above `dir`. */
function nearest<T>(
  byDir: ReadonlyMap<string, T>,
  dir: string,
): { dir: string; bounds: T } | undefined {
  let current = dir;
  for (;;) {
    const bounds = byDir.get(current);
    if (bounds !== undefined) return { dir: current, bounds };
    if (current === "") return undefined;
    current = dirName(current);
  }
}

/** Whether a path matches a glob of uv's workspace members: `*`, `**` and `?`. */
function matchesGlob(path: string, glob: string): boolean {
  const pattern = glob
    .replace(/^\.\//, "")
    .replace(/\/$/, "")
    .split(/(\*\*\/?|\*|\?)/)
    .map((part) => {
      if (part === "**/") return "(?:.*/)?";
      if (part === "**") return ".*";
      if (part === "*") return "[^/]*";
      if (part === "?") return "[^/]";
      return part.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    })
    .join("");
  return new RegExp(`^${pattern}$`).test(path);
}

/**
 * The parsed tree of the TOML file a finder is finding items in. A file that is not text or
 * cannot be parsed gives undefined, with a warning.
 */
export async function tomlFor(context: FileContext): Promise<TomlTable | undefined> {
  const text = await context.read(context.file);
  if (text === undefined) return undefined;
  const view = await pypiView(context);
  const parsed = view.tomls.get(context.file) ?? parseToml(text);
  if ("error" in parsed) {
    context.warn(parsed.error);
    return undefined;
  }
  return parsed.tree;
}
