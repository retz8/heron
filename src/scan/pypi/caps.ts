import { entryKey, type FoundItem, type Place } from "../item.js";
import { baseName } from "../paths.js";
import type { FileContext, Finder } from "../scan.js";
import { normalizeName, parseRequirement } from "./requirement.js";
import { readRequirementsFile } from "./requirements-file.js";
import { cfgFiles, cfgList, cfgOption, parseSetupCfg } from "./setup-cfg.js";
import { readSetupPy } from "./setup-py.js";
import {
  type TomlNode,
  type TomlTable,
  tomlAt,
  tomlEntries,
  tomlItems,
  tomlString,
} from "./toml.js";
import { type CapRule, isExactRange, type RangeSyntax, rangeShape } from "./version.js";
import {
  boundsFor,
  PIPFILE,
  PYPROJECT,
  type PypiView,
  pypiFiles,
  pypiView,
  SETUP_CFG,
  SETUP_PY,
  tomlFor,
  UV_TOML,
} from "./view.js";

/** A dependency with a range, waiting to be judged. */
interface Checked {
  readonly section: readonly string[];
  /** The normalized name. */
  readonly package: string;
  readonly range: string;
  readonly syntax: RangeSyntax;
  readonly place: Place;
  /** Whether the entry counts toward the test that every direct dependency is exact. */
  readonly counted: boolean;
}

/** The entries of one manifest, and how they are judged. */
interface Manifest {
  readonly entries: readonly Checked[];
  readonly rule: CapRule;
  /** Whether the manifest's config says to save exact. */
  readonly configured: boolean;
  readonly form: "dependency" | "constraint";
}

/** uv's constraint lists, each its own manifest. */
const UV_CONSTRAINT_LISTS = ["constraint-dependencies", "build-constraint-dependencies"] as const;

/** The top-level tables of a `Pipfile` that are not a category of packages. */
const PIPFILE_NOT_CATEGORIES = new Set(["source", "requires", "pipenv", "scripts"]);

/** Version caps and constraints in Python manifests and requirements files. */
export const pypiCapFinder: Finder = {
  name: "pypi-caps",
  pick: async (repo) => {
    const view = await pypiView(repo);
    return [
      ...pypiFiles(repo, PYPROJECT),
      ...pypiFiles(repo, UV_TOML),
      ...pypiFiles(repo, PIPFILE),
      ...pypiFiles(repo, SETUP_CFG),
      ...pypiFiles(repo, SETUP_PY),
      ...view.requirementsFiles.keys(),
    ];
  },
  find: async (context) => {
    const view = await pypiView(context);
    for (const { written, how } of view.missing.get(context.file) ?? []) {
      context.warn(`pulls in ${written} ${how}, which is not a tracked file`);
    }
    const kind = view.requirementsFiles.get(context.file);
    if (kind !== undefined) return requirementsFile(context, view, kind);
    switch (baseName(context.file)) {
      case PYPROJECT:
        return pyproject(context, view);
      case UV_TOML:
        return uvToml(context, view);
      case PIPFILE:
        return pipfile(context, view);
      case SETUP_CFG:
        return setupCfg(context, view);
      case SETUP_PY:
        return setupPy(context, view);
      default:
        return [];
    }
  },
};

async function pyproject(context: FileContext, view: PypiView): Promise<FoundItem[]> {
  const tree = await tomlFor(context);
  if (tree === undefined) return [];
  const bounds = boundsFor(view, context.file, tree);
  const redirected = redirectedNames(tree);
  const entries: Checked[] = [];
  const list = (
    section: string[],
    node: TomlNode | undefined,
    counted: boolean,
    sources: boolean,
  ) => {
    entries.push(...pep508List(view, section, node, counted, sources ? redirected : undefined));
  };

  list(["project", "dependencies"], tomlAt(tree, "project", "dependencies"), true, true);
  for (const extra of tomlEntries(tomlAt(tree, "project", "optional-dependencies"))) {
    list(["project", "optional-dependencies", extra.key], extra.value, true, true);
  }
  for (const group of tomlEntries(tomlAt(tree, "dependency-groups"))) {
    list(["dependency-groups", group.key], group.value, true, true);
  }
  for (const group of tomlEntries(tomlAt(tree, "tool", "pdm", "dev-dependencies"))) {
    list(["tool", "pdm", "dev-dependencies", group.key], group.value, true, false);
  }
  list(
    ["tool", "uv", "dev-dependencies"],
    tomlAt(tree, "tool", "uv", "dev-dependencies"),
    true,
    true,
  );
  list(["build-system", "requires"], tomlAt(tree, "build-system", "requires"), false, false);

  const poetry = tomlAt(tree, "tool", "poetry");
  entries.push(
    ...poetryTable(view, ["tool", "poetry", "dependencies"], tomlAt(poetry, "dependencies")),
  );
  entries.push(
    ...poetryTable(
      view,
      ["tool", "poetry", "dev-dependencies"],
      tomlAt(poetry, "dev-dependencies"),
    ),
  );
  for (const group of tomlEntries(tomlAt(poetry, "group"))) {
    const section = ["tool", "poetry", "group", group.key, "dependencies"];
    entries.push(...poetryTable(view, section, tomlAt(group.value, "dependencies")));
  }

  const items = judge({ entries, rule: bounds.rule, configured: bounds.exact, form: "dependency" });
  for (const name of UV_CONSTRAINT_LISTS) {
    const section = ["tool", "uv", name];
    items.push(...constraintList(view, section, tomlAt(tree, "tool", "uv", name)));
  }
  return items;
}

async function uvToml(context: FileContext, view: PypiView): Promise<FoundItem[]> {
  const tree = await tomlFor(context);
  if (tree === undefined) return [];
  return UV_CONSTRAINT_LISTS.flatMap((name) => constraintList(view, [name], tomlAt(tree, name)));
}

/** One of uv's constraint lists: its own manifest, a cap on any upper bound. */
function constraintList(
  view: PypiView,
  section: string[],
  node: TomlNode | undefined,
): FoundItem[] {
  const entries = pep508List(view, section, node, true, undefined);
  return judge({ entries, rule: "any-upper-bound", configured: false, form: "constraint" });
}

async function pipfile(context: FileContext, view: PypiView): Promise<FoundItem[]> {
  const tree = await tomlFor(context);
  if (tree === undefined) return [];
  const entries: Checked[] = [];
  for (const category of tomlEntries(tree)) {
    if (PIPFILE_NOT_CATEGORIES.has(category.key) || category.value.type !== "table") continue;
    for (const entry of tomlEntries(category.value)) {
      let range: string | undefined;
      if (entry.value.type === "string") range = entry.value.value;
      else if (entry.value.type === "table") {
        if (
          ["git", "path", "file", "editable"].some((key) => tomlAt(entry.value, key) !== undefined)
        ) {
          continue;
        }
        range = tomlString(entry.value, "version");
      }
      if (range === undefined) continue;
      const checked = check(view, [category.key], entry.key, range, "pep440", entry.place, true);
      if (checked !== undefined) entries.push(checked);
    }
  }
  return judge({ entries, rule: "any-upper-bound", configured: false, form: "dependency" });
}

async function setupCfg(context: FileContext, view: PypiView): Promise<FoundItem[]> {
  const text = await context.read(context.file);
  if (text === undefined) return [];
  const sections = parseSetupCfg(text);
  const entries: Checked[] = [];
  const requires = cfgOption(sections, "options", "install_requires");
  if (requires !== undefined && cfgFiles(requires) === undefined) {
    for (const element of cfgList(requires)) {
      const checked = pep508(
        view,
        ["options", "install_requires"],
        element.text,
        element.place,
        true,
      );
      if (checked !== undefined) entries.push(checked);
    }
  }
  for (const section of sections.filter((s) => s.name === "options.extras_require")) {
    for (const option of section.options) {
      if (cfgFiles(option) !== undefined) continue;
      for (const element of cfgList(option)) {
        const where = ["options", "extras_require", option.key];
        const checked = pep508(view, where, element.text, element.place, true);
        if (checked !== undefined) entries.push(checked);
      }
    }
  }
  return judge({ entries, rule: "any-upper-bound", configured: false, form: "dependency" });
}

async function setupPy(context: FileContext, view: PypiView): Promise<FoundItem[]> {
  const text = await context.read(context.file);
  if (text === undefined) return [];
  const read = readSetupPy(text);
  if ("error" in read) {
    context.warn(read.error);
    return [];
  }
  if (read.installRequires === undefined) return [];
  if (read.installRequires === "not-literal") {
    context.warn("install_requires is not a literal list, so its caps are not read");
    return [];
  }
  const entries: Checked[] = [];
  for (const element of read.installRequires) {
    const checked = pep508(view, ["install_requires"], element.text, element.place, true);
    if (checked !== undefined) entries.push(checked);
  }
  return judge({ entries, rule: "any-upper-bound", configured: false, form: "dependency" });
}

async function requirementsFile(
  context: FileContext,
  view: PypiView,
  kind: "requirements" | "constraints",
): Promise<FoundItem[]> {
  const text = await context.read(context.file);
  if (text === undefined) return [];
  const entries: Checked[] = [];
  for (const line of readRequirementsFile(text)) {
    if (line.type !== "requirement") continue;
    const checked = pep508(view, [], line.text, line.place, true);
    if (checked !== undefined) entries.push(checked);
  }
  const form = kind === "constraints" ? "constraint" : "dependency";
  return judge({ entries, rule: "any-upper-bound", configured: false, form });
}

/** The PEP 508 strings of a list; with `redirected`, the names sent elsewhere are left out. */
function pep508List(
  view: PypiView,
  section: readonly string[],
  node: TomlNode | undefined,
  counted: boolean,
  redirected: ReadonlySet<string> | undefined,
): Checked[] {
  const entries: Checked[] = [];
  for (const item of tomlItems(node)) {
    if (item.value.type !== "string") continue;
    const checked = pep508(view, section, item.value.value, item.place, counted);
    if (checked === undefined || redirected?.has(checked.package)) continue;
    entries.push(checked);
  }
  return entries;
}

/** A PEP 508 string with a range from the registry, or undefined. */
function pep508(
  view: PypiView,
  section: readonly string[],
  text: string,
  place: Place,
  counted: boolean,
): Checked | undefined {
  const requirement = parseRequirement(text);
  if (requirement === undefined || requirement.direct) return undefined;
  return check(view, section, requirement.name, requirement.specifier, "pep440", place, counted);
}

/**
 * Poetry's table of dependencies: a string, a table with a `version`, or a list of tables. A
 * table with `git`, `path` or `url`, and the `python` entry, are left out.
 */
function poetryTable(view: PypiView, section: string[], node: TomlNode | undefined): Checked[] {
  const entries: Checked[] = [];
  const add = (name: string, value: TomlNode, place: Place) => {
    let range: string | undefined;
    if (value.type === "string") range = value.value;
    else if (value.type === "table" && !hasSource(value, ["git", "path", "url"])) {
      range = tomlString(value, "version");
    }
    if (range === undefined) return;
    const checked = check(view, section, name, range, "poetry", place, true);
    if (checked !== undefined) entries.push(checked);
  };
  for (const entry of tomlEntries(node)) {
    if (entry.key === "python") continue;
    if (entry.value.type === "array") {
      for (const element of entry.value.items) add(entry.key, element.value, element.place);
    } else {
      add(entry.key, entry.value, entry.place);
    }
  }
  return entries;
}

/** An entry with a range that can be read, unless it names one of the repo's own packages. */
function check(
  view: PypiView,
  section: readonly string[],
  name: string,
  range: string,
  syntax: RangeSyntax,
  place: Place,
  counted: boolean,
): Checked | undefined {
  const pkg = normalizeName(name);
  if (view.ownNames.has(pkg)) return undefined;
  const trimmed = range.trim();
  if (rangeShape(trimmed, syntax, "any-upper-bound") === "invalid") return undefined;
  return { section, package: pkg, range: trimmed, syntax, place, counted };
}

/**
 * The names whose `[project]` and group entries are sent to something other than a registry: by
 * `tool.uv.sources` to a git repository, a path, a URL or a workspace member, or by Poetry's
 * `tool.poetry.dependencies` to a git repository, a path or a URL.
 */
function redirectedNames(tree: TomlTable): Set<string> {
  const names = new Set<string>();
  for (const source of tomlEntries(tomlAt(tree, "tool", "uv", "sources"))) {
    const tables =
      source.value.type === "array" ? source.value.items.map((i) => i.value) : [source.value];
    if (tables.some((table) => hasSource(table, ["git", "path", "url", "workspace"]))) {
      names.add(normalizeName(source.key));
    }
  }
  for (const entry of tomlEntries(tomlAt(tree, "tool", "poetry", "dependencies"))) {
    const tables =
      entry.value.type === "array" ? entry.value.items.map((i) => i.value) : [entry.value];
    if (tables.some((table) => hasSource(table, ["git", "path", "url"]))) {
      names.add(normalizeName(entry.key));
    }
  }
  return names;
}

function hasSource(node: TomlNode, keys: readonly string[]): boolean {
  return node.type === "table" && keys.some((key) => tomlAt(node, key) !== undefined);
}

/**
 * The caps among one manifest's entries. Exact pins are caps unless the manifest pins by policy:
 * its config says to save exact, or every counted entry is exact.
 */
function judge(manifest: Manifest): FoundItem[] {
  const counted = manifest.entries.filter((entry) => entry.counted);
  const byPolicy =
    manifest.configured ||
    (counted.length > 0 && counted.every((entry) => isExactRange(entry.range, entry.syntax)));
  const items: FoundItem[] = [];
  for (const checked of manifest.entries) {
    const shape = rangeShape(checked.range, checked.syntax, manifest.rule);
    if (shape === "cap" || (shape === "exact" && !byPolicy)) {
      items.push({
        kind: "version-cap",
        key: entryKey(checked.section, checked.package),
        place: checked.place,
        facts: {
          ecosystem: "pypi",
          package: { name: checked.package, match: "name" },
          range: checked.range,
          form: manifest.form,
        },
      });
    }
  }
  return items;
}
