import { entryKey, type FoundItem } from "../item.js";
import type { Finder } from "../scan.js";
import { baseName } from "./files.js";
import { splitName } from "./specifier.js";
import { type Entry, entriesOf, valueAt } from "./tree.js";
import { npmFiles, PACKAGE_JSON, PNPM_WORKSPACE, parsedFor } from "./view.js";

/** Overrides: npm's, Yarn's `resolutions` without its patches, pnpm's and Bun's. */
export const npmOverrideFinder: Finder = {
  name: "npm-overrides",
  pick: (repo) => [...npmFiles(repo, PACKAGE_JSON), ...npmFiles(repo, PNPM_WORKSPACE)],
  find: async (context) => {
    const tree = await parsedFor(context);
    if (tree === undefined) return [];
    const items: FoundItem[] = [];
    if (baseName(context.file) === PNPM_WORKSPACE) {
      for (const entry of entriesOf(valueAt(tree, "overrides"))) {
        pushFlat(items, ["overrides"], entry, pnpmPackage);
      }
      return items;
    }
    for (const entry of entriesOf(valueAt(tree, "overrides"))) {
      pushNested(items, [entry.key], entry, npmPackage(entry.key));
    }
    for (const entry of entriesOf(valueAt(tree, "resolutions"))) {
      if (entry.value.type === "string" && entry.value.value.trim().startsWith("patch:")) continue;
      pushFlat(items, ["resolutions"], entry, yarnPackage);
    }
    for (const entry of entriesOf(valueAt(tree, "pnpm", "overrides"))) {
      pushFlat(items, ["pnpm", "overrides"], entry, pnpmPackage);
    }
    return items;
  },
};

/** One item for a flat entry with a string value. */
function pushFlat(
  items: FoundItem[],
  section: string[],
  entry: Entry,
  packageOf: (selector: string) => string,
): void {
  if (entry.value.type !== "string") return;
  items.push(override(section, [entry.key], packageOf(entry.key), entry));
}

/** npm's nested form: every leaf with a string value, `.` standing for the key above it. */
function pushNested(items: FoundItem[], selector: string[], entry: Entry, pkg: string): void {
  if (entry.value.type === "string") {
    items.push(override(["overrides"], selector, pkg, entry));
    return;
  }
  for (const child of entriesOf(entry.value)) {
    const childPackage = child.key === "." ? pkg : npmPackage(child.key);
    pushNested(items, [...selector, child.key], child, childPackage);
  }
}

function override(section: string[], selector: string[], pkg: string, entry: Entry): FoundItem {
  return {
    kind: "override",
    key: entryKey(section, selector),
    place: entry.place,
    facts: {
      ecosystem: "npm",
      package: pkg === "" ? selector.join(" > ") : pkg,
      selector,
      value: entry.value.type === "string" ? entry.value.value : "",
    },
  };
}

/** npm's key: `foo` or `foo@^1`. */
function npmPackage(key: string): string {
  return splitName(key.trim()).name;
}

/**
 * pnpm's selector: `a@1>foo@<2` forces `foo`. As pnpm reads it, the parent ends at the first `>`
 * not written after a space, a `|` or an `@`.
 */
function pnpmPackage(selector: string): string {
  const delimiter = /[^ |@]>/.exec(selector);
  const target = delimiter === null ? selector : selector.slice(delimiter.index + 2);
  return splitName(target.trim()).name;
}

/** Yarn's selector: `**\/foo`, `parent/foo`, `foo@npm:^1`; the last name in the path. */
function yarnPackage(selector: string): string {
  const segments = selector.trim().split("/");
  const names: string[] = [];
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i] ?? "";
    if (segment.startsWith("@") && !segment.slice(1).includes("@") && i + 1 < segments.length) {
      names.push(`${segment}/${segments[++i] ?? ""}`);
    } else {
      names.push(segment);
    }
  }
  return splitName(names.at(-1) ?? "").name;
}
