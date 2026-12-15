import {
  type Ecosystem,
  entryKey,
  type FoundItem,
  type Place,
  type UpdateBotCapFacts,
} from "../item.js";
import type { Finder } from "../scan.js";
import {
  EVERY_PACKAGE,
  isNegation,
  isPattern,
  RENOVATE_MANAGERS,
  SCOPE_MATCHERS,
  scopeMeaning,
} from "./names.js";
import {
  type ConfigNode,
  type JsonDialect,
  memberOf,
  type ObjectNode,
  parseJsonConfig,
  type StringNode,
  stringsOf,
} from "./tree.js";

const PACKAGE_JSON = "package.json";

/** The places Renovate looks for its config, in its order; `package.json` comes last. */
const CONFIG_FILES = [
  "renovate.json",
  "renovate.jsonc",
  "renovate.json5",
  ".github/renovate.json",
  ".github/renovate.jsonc",
  ".github/renovate.json5",
  ".gitlab/renovate.json",
  ".gitlab/renovate.jsonc",
  ".gitlab/renovate.json5",
  ".renovaterc",
  ".renovaterc.json",
  ".renovaterc.jsonc",
  ".renovaterc.json5",
  PACKAGE_JSON,
];

/** The update-type blocks of a package rule that hold back their step when disabled. */
const STEP_BLOCKS = ["major", "minor", "patch"] as const;

/** Hold-backs in the Renovate config in force: package rules that cap and `ignoreDeps`. */
export const renovateCapFinder: Finder = {
  name: "renovate-caps",
  pick: (repo) => {
    const first = CONFIG_FILES.find((file) => repo.isTracked(file));
    return first === undefined ? [] : [first];
  },
  find: async (context) => {
    const text = await context.read(context.file);
    if (text === undefined) return [];
    const parsed = parseJsonConfig(text, dialectOf(context.file));
    if ("error" in parsed) {
      context.warn(parsed.error);
      return [];
    }
    return levelsOf(parsed.tree, context.file).flatMap(({ config, at, manager }) =>
      holdBacks(config, at, manager),
    );
  },
};

/** A level of a Renovate config that holds rules: its top, or a manager block. */
interface Level {
  readonly config: ObjectNode;
  /** The keys down to it. */
  readonly at: readonly string[];
  readonly manager: string | undefined;
}

function levelsOf(tree: ObjectNode, file: string): Level[] {
  let config: ConfigNode | undefined = tree;
  const at: string[] = [];
  if (file === PACKAGE_JSON) {
    config = memberOf(tree, "renovate");
    at.push("renovate");
  }
  if (config?.type !== "object") return [];
  const levels: Level[] = [{ config, at, manager: undefined }];
  for (const member of config.entries) {
    if (!RENOVATE_MANAGERS.has(member.key) || member.value.type !== "object") continue;
    levels.push({ config: member.value, at: [...at, member.key], manager: member.key });
  }
  return levels;
}

/** The `description` of a package rule, with what tells the rule's items. */
export interface RuleDescription {
  /** The rule's place, which is the place of every item it gives. */
  readonly rule: Place;
  /** The keys of the items it gives. */
  readonly keys: ReadonlySet<string>;
  /** The description's strings, each with its place. */
  readonly texts: readonly { readonly value: string; readonly place: Place }[];
}

/** The descriptions of the package rules of a Renovate config; none when it cannot be parsed. */
export function ruleDescriptions(text: string, file: string): RuleDescription[] {
  const parsed = parseJsonConfig(text, dialectOf(file));
  if ("error" in parsed) return [];
  const found: RuleDescription[] = [];
  for (const { config, at } of levelsOf(parsed.tree, file)) {
    const rules = memberOf(config, "packageRules");
    if (rules?.type !== "array") continue;
    for (const rule of rules.elements) {
      const texts = stringsOf(memberOf(rule, "description"));
      if (texts.length === 0) continue;
      const keys = new Set(ruleNames(rule).map((name) => ruleKey(at, name)));
      found.push({ rule: rule.place, keys, texts });
    }
  }
  return found;
}

/** The entries of a package rule that name packages. */
function ruleNames(rule: ConfigNode): StringNode[] {
  return [
    ...positiveNames(stringsOf(memberOf(rule, "matchPackageNames"))),
    ...positiveNames(stringsOf(memberOf(rule, "matchDepNames"))),
  ];
}

function ruleKey(at: readonly string[], name: StringNode): string {
  return entryKey([...at, "packageRules"], name.value);
}

function dialectOf(file: string): JsonDialect {
  if (file === PACKAGE_JSON) return "json";
  return file.endsWith(".json5") ? "json5" : "jsonc";
}

/** The hold-backs of one level of config: the top or a manager block. */
function holdBacks(
  config: ObjectNode,
  at: readonly string[],
  manager: string | undefined,
): FoundItem[] {
  const items: FoundItem[] = [];
  const managerScope: Scope = manager === undefined ? [] : [scopeMeaning("matchManagers", manager)];

  const ignored = memberOf(config, "ignoreDeps");
  const ignoreEcosystem = ecosystemOf(managerScope);
  if (ignoreEcosystem !== undefined) {
    for (const entry of positiveNames(stringsOf(ignored))) {
      const key = entryKey([...at, "ignoreDeps"], entry.value);
      items.push(cap(key, entry, entry.place, ignoreEcosystem, null, null));
    }
  }

  const rules = memberOf(config, "packageRules");
  if (rules?.type !== "array") return items;
  for (const rule of rules.elements) {
    if (rule.type !== "object") continue;
    const hold = holdOf(rule);
    if (hold === undefined) continue;
    const ecosystem = ecosystemOf([...managerScope, ...ruleScope(rule)]);
    if (ecosystem === undefined) continue;
    for (const name of ruleNames(rule)) {
      const key = ruleKey(at, name);
      items.push(cap(key, name, rule.place, ecosystem, hold.range, hold.updateTypes));
    }
  }
  return items;
}

interface Hold {
  readonly range: string | null;
  readonly updateTypes: readonly string[] | null;
}

/** How a package rule holds back versions, or undefined when it is not a hold-back. */
function holdOf(rule: ObjectNode): Hold | undefined {
  const allowed = memberOf(rule, "allowedVersions");
  const range = allowed?.type === "string" ? allowed.value : null;
  const listed = memberOf(rule, "matchUpdateTypes");
  const listedTypes = stringsOf(listed).map((entry) => entry.value);
  const disabled = isDisabled(rule);
  const disablesStep =
    disabled &&
    (listed === undefined ||
      listedTypes.some((type) => (STEP_BLOCKS as readonly string[]).includes(type)));
  const blocks = STEP_BLOCKS.filter((step) => isDisabled(memberOf(rule, step)));
  if (range === null && !disablesStep && blocks.length === 0) return undefined;
  const updateTypes = [...new Set([...listedTypes, ...blocks])];
  return { range, updateTypes: updateTypes.length === 0 ? null : updateTypes };
}

function isDisabled(node: ConfigNode | undefined): boolean {
  const enabled = memberOf(node, "enabled");
  return enabled?.type === "other" && enabled.value === false;
}

/** The ecosystems each scope value means, one list per value. */
type Scope = readonly (readonly Ecosystem[])[];

/** A rule's scope from its matchers; a matcher with a glob, regex or negation gives none. */
function ruleScope(rule: ObjectNode): Scope {
  const scope: (readonly Ecosystem[])[] = [];
  for (const matcher of SCOPE_MATCHERS) {
    const values = stringsOf(memberOf(rule, matcher)).map((entry) => entry.value);
    if (values.some((value) => isPattern(value) || isNegation(value))) continue;
    for (const value of values) scope.push(scopeMeaning(matcher, value));
  }
  return scope;
}

/**
 * The ecosystem a scope gives: null when it has no value or names both npm and PyPI, and
 * undefined when every value is outside both, so the rule gives no item.
 */
function ecosystemOf(scope: Scope): Ecosystem | null | undefined {
  if (scope.length === 0) return null;
  const named = new Set(scope.flat());
  if (named.size === 2) return null;
  const [one] = named;
  return one;
}

/** The entries that name packages: neither a negation nor every package. */
function positiveNames(entries: readonly StringNode[]): StringNode[] {
  return entries.filter(
    (entry) => entry.value !== "" && entry.value !== EVERY_PACKAGE && !isNegation(entry.value),
  );
}

function cap(
  key: string,
  name: StringNode,
  place: Place,
  ecosystem: Ecosystem | null,
  range: string | null,
  updateTypes: readonly string[] | null,
): FoundItem {
  const facts: UpdateBotCapFacts = {
    ecosystem,
    package: { name: name.value, match: isPattern(name.value) ? "pattern" : "name" },
    range,
    form: "update-bot-rule",
    bot: "renovate",
    ignoredVersions: null,
    updateTypes,
  };
  return { kind: "version-cap", key, place, facts };
}
