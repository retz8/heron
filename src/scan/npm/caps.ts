import { entryKey, type FoundItem } from "../item.js";
import type { Finder } from "../scan.js";
import { baseName } from "./files.js";
import { isExactRange, rangeShape } from "./range.js";
import { readSpecifier } from "./specifier.js";
import { type Entry, entriesOf, type TreeNode, valueAt } from "./tree.js";
import {
  type NpmView,
  npmFiles,
  npmView,
  PACKAGE_JSON,
  PNPM_WORKSPACE,
  parsedFor,
  savesExact,
} from "./view.js";

/** The sections of a `package.json` whose ranges are installed. */
const INSTALL_SECTIONS = ["dependencies", "devDependencies", "optionalDependencies"] as const;

/** A dependency entry with a registry range, waiting to be judged. */
interface Checked {
  readonly section: readonly string[];
  readonly entry: Entry;
  readonly package: string;
  readonly range: string;
  /** Whether the entry counts toward the test that every direct dependency is exact. */
  readonly counted: boolean;
}

/** Version caps in `package.json` dependencies and in pnpm's and Bun's catalogs. */
export const npmCapFinder: Finder = {
  name: "npm-caps",
  pick: (repo) => [...npmFiles(repo, PACKAGE_JSON), ...npmFiles(repo, PNPM_WORKSPACE)],
  find: async (context) => {
    const tree = await parsedFor(context);
    if (tree === undefined) return [];
    const view = await npmView(context);
    const configured = savesExact(view, context.file);
    if (baseName(context.file) === PNPM_WORKSPACE) {
      return judge(catalogEntries(view, tree, []), configured);
    }
    const dependencies: Checked[] = [];
    for (const section of [...INSTALL_SECTIONS, "peerDependencies"]) {
      for (const entry of entriesOf(valueAt(tree, section))) {
        const checked = check(view, [section], entry, section !== "peerDependencies");
        if (checked !== undefined) dependencies.push(checked);
      }
    }
    return [...judge(dependencies, configured), ...judge(bunCatalogs(view, tree), configured)];
  },
};

/**
 * The entries of a catalog: `catalog` and every named catalog of `catalogs`, in pnpm's
 * `pnpm-workspace.yaml` or under Bun's `workspaces`. Every entry counts toward the catalog's own
 * pin policy.
 */
function catalogEntries(view: NpmView, node: TreeNode | undefined, at: string[]): Checked[] {
  const checked: Checked[] = [];
  for (const entry of entriesOf(valueAt(node, "catalog"))) {
    const one = check(view, [...at, "catalog"], entry, true);
    if (one !== undefined) checked.push(one);
  }
  for (const named of entriesOf(valueAt(node, "catalogs"))) {
    for (const entry of entriesOf(named.value)) {
      const one = check(view, [...at, "catalogs", named.key], entry, true);
      if (one !== undefined) checked.push(one);
    }
  }
  return checked;
}

/**
 * Bun's catalogs: under `workspaces`, or, as Bun reads them, at the top of a `package.json` that
 * has `workspaces` with no catalog under it.
 */
function bunCatalogs(view: NpmView, tree: TreeNode): Checked[] {
  const workspaces = valueAt(tree, "workspaces");
  if (workspaces === undefined) return [];
  const inside =
    valueAt(workspaces, "catalog")?.type === "object" ||
    valueAt(workspaces, "catalogs")?.type === "object";
  return inside ? catalogEntries(view, workspaces, ["workspaces"]) : catalogEntries(view, tree, []);
}

/**
 * A dependency entry with a registry range, or undefined when it names none or names one of the
 * repo's own packages.
 */
function check(
  view: NpmView,
  section: readonly string[],
  entry: Entry,
  counted: boolean,
): Checked | undefined {
  if (entry.value.type !== "string") return undefined;
  const specifier = readSpecifier(entry.key, entry.value.value);
  if (specifier.type !== "range") return undefined;
  if (view.ownNames.has(entry.key) || view.ownNames.has(specifier.package)) return undefined;
  if (rangeShape(specifier.range) === "invalid") return undefined;
  return { section, entry, package: specifier.package, range: specifier.range.trim(), counted };
}

/**
 * The caps among one manifest's entries. Exact pins are caps unless the manifest pins by policy:
 * its config says to save exact, or every counted entry is exact.
 */
function judge(entries: readonly Checked[], configured: boolean): FoundItem[] {
  const counted = entries.filter((entry) => entry.counted);
  const byPolicy =
    configured || (counted.length > 0 && counted.every((entry) => isExactRange(entry.range)));
  const items: FoundItem[] = [];
  for (const checked of entries) {
    const shape = rangeShape(checked.range);
    if (shape === "cap" || (shape === "exact" && !byPolicy)) {
      items.push({
        kind: "version-cap",
        key: entryKey(checked.section, checked.entry.key),
        place: checked.entry.place,
        facts: {
          ecosystem: "npm",
          package: { name: checked.package, match: "name" },
          range: checked.range,
          form: "dependency",
        },
      });
    }
  }
  return items;
}
