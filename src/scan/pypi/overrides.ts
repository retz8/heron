import { entryKey, type FoundItem } from "../item.js";
import { baseName } from "../paths.js";
import type { Finder } from "../scan.js";
import { normalizeName, parseRequirement } from "./requirement.js";
import { type TomlNode, tomlAt, tomlEntries, tomlItems } from "./toml.js";
import { PYPROJECT, pypiFiles, tomlFor, UV_TOML } from "./view.js";

/** Overrides: uv's `override-dependencies` and PDM's resolution overrides. */
export const pypiOverrideFinder: Finder = {
  name: "pypi-overrides",
  pick: (repo) => [...pypiFiles(repo, PYPROJECT), ...pypiFiles(repo, UV_TOML)],
  find: async (context) => {
    const tree = await tomlFor(context);
    if (tree === undefined) return [];
    if (baseName(context.file) === UV_TOML) {
      return uvOverrides(["override-dependencies"], tomlAt(tree, "override-dependencies"));
    }
    const items = uvOverrides(
      ["tool", "uv", "override-dependencies"],
      tomlAt(tree, "tool", "uv", "override-dependencies"),
    );
    for (const section of [
      ["tool", "pdm", "resolution", "overrides"],
      ["tool", "pdm", "overrides"],
    ]) {
      for (const entry of tomlEntries(tomlAt(tree, ...section))) {
        if (entry.value.type !== "string") continue;
        items.push(override(section, entry.key, entry.value.value, entry.place));
      }
    }
    return items;
  },
};

/** uv's list of requirement strings: the name is the selector, the rest is the value. */
function uvOverrides(section: string[], node: TomlNode | undefined): FoundItem[] {
  const items: FoundItem[] = [];
  for (const element of tomlItems(node)) {
    if (element.value.type !== "string") continue;
    const requirement = parseRequirement(element.value.value);
    if (requirement === undefined) continue;
    items.push(override(section, requirement.name, requirement.rest, element.place));
  }
  return items;
}

function override(
  section: string[],
  name: string,
  value: string,
  place: FoundItem["place"],
): FoundItem {
  const pkg = normalizeName(name);
  return {
    kind: "override",
    key: entryKey(section, pkg),
    place,
    facts: { ecosystem: "pypi", package: pkg, selector: [name.trim()], value: value.trim() },
  };
}
