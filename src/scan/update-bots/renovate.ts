import { type Ecosystem, entryKey, type FoundItem, type UpdateBotCapFacts } from "../item.js";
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
    let config: ConfigNode | undefined = parsed.tree;
    const at: string[] = [];
    if (context.file === PACKAGE_JSON) {
      config = memberOf(parsed.tree, "renovate");
      at.push("renovate");
    }
    if (config?.type !== "object") return [];
    const items = holdBacks(config, at, undefined);
    for (const member of config.entries) {
      if (!RENOVATE_MANAGERS.has(member.key) || member.value.type !== "object") continue;
      items.push(...holdBacks(member.value, [...at, member.key], member.key));
    }
    return items;
  },
};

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
      items.push(cap([...at, "ignoreDeps"], entry, entry.place, ignoreEcosystem, null, null));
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
    const names = [
      ...positiveNames(stringsOf(memberOf(rule, "matchPackageNames"))),
      ...positiveNames(stringsOf(memberOf(rule, "matchDepNames"))),
    ];
    for (const name of names) {
      items.push(
        cap([...at, "packageRules"], name, rule.place, ecosystem, hold.range, hold.updateTypes),
      );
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
  section: readonly string[],
  name: StringNode,
  place: { start: number; end: number },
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
  return { kind: "version-cap", key: entryKey(section, name.value), place, facts };
}
