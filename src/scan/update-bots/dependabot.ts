import { type Ecosystem, entryKey, type FoundItem, type UpdateBotCapFacts } from "../item.js";
import type { Finder } from "../scan.js";
import { EVERY_PACKAGE } from "./names.js";
import { type ConfigNode, memberOf, parseYamlConfig, stringsOf } from "./tree.js";

const CONFIG_FILES = [".github/dependabot.yml", ".github/dependabot.yaml"];

/** What each `package-ecosystem` of Dependabot means, for the ecosystems Heron covers. */
const ECOSYSTEMS: Readonly<Record<string, Ecosystem>> = {
  npm: "npm",
  bun: "npm",
  pip: "pypi",
  uv: "pypi",
};

/** Hold-backs in Dependabot's config: every `ignore` entry that names a package. */
export const dependabotCapFinder: Finder = {
  name: "dependabot-caps",
  pick: (repo) => CONFIG_FILES.filter((file) => repo.isTracked(file)),
  find: async (context) => {
    const text = await context.read(context.file);
    if (text === undefined) return [];
    const parsed = parseYamlConfig(text);
    if ("error" in parsed) {
      context.warn(parsed.error);
      return [];
    }
    const updates = memberOf(parsed.tree, "updates");
    if (updates?.type !== "array") return [];
    const items: FoundItem[] = [];
    for (const update of updates.elements) {
      const written = memberOf(update, "package-ecosystem");
      if (written?.type !== "string") continue;
      const ecosystem = ECOSYSTEMS[written.value];
      if (ecosystem === undefined) continue;
      const ignore = memberOf(update, "ignore");
      if (ignore?.type !== "array") continue;
      const section = [updateName(update, written.value), "ignore"];
      for (const entry of ignore.elements) {
        const name = memberOf(entry, "dependency-name");
        if (name?.type !== "string" || name.value === "" || name.value === EVERY_PACKAGE) continue;
        const facts: UpdateBotCapFacts = {
          ecosystem,
          package: { name: name.value, match: name.value.includes("*") ? "pattern" : "name" },
          range: null,
          form: "update-bot-rule",
          bot: "dependabot",
          ignoredVersions: writtenList(memberOf(entry, "versions")),
          updateTypes: writtenList(memberOf(entry, "update-types")),
        };
        items.push({
          kind: "version-cap",
          key: entryKey(section, name.value),
          place: entry.place,
          facts,
        });
      }
    }
    return items;
  },
};

/**
 * An `updates` entry named by what it is written for: its ecosystem, its directory or
 * directories, and its target branch when written, as in `updates[npm, /]`,
 * `updates[npm, [/a, /b]]` or `updates[npm, /, develop]`.
 */
function updateName(update: ConfigNode, ecosystem: string): string {
  const parts = [ecosystem];
  const directory = memberOf(update, "directory");
  const directories = memberOf(update, "directories");
  if (directory?.type === "string") parts.push(directory.value);
  else if (directories !== undefined) {
    parts.push(
      `[${stringsOf(directories)
        .map((entry) => entry.value)
        .join(", ")}]`,
    );
  }
  const branch = memberOf(update, "target-branch");
  if (branch?.type === "string") parts.push(branch.value);
  return `updates[${parts.join(", ")}]`;
}

/** A list of strings as written, or absent (null) when none is written. */
function writtenList(node: ConfigNode | undefined): readonly string[] | null {
  const values = stringsOf(node).map((entry) => entry.value);
  return values.length === 0 ? null : values;
}
