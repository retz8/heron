/** The five kinds of item. */
export const KINDS = ["patch", "override", "version-cap", "copied-code", "workaround"] as const;

export type Kind = (typeof KINDS)[number];

export type Ecosystem = "npm" | "pypi";

/** The line span of an item's entry in its file, 1-based and inclusive. */
export interface Place {
  readonly start: number;
  readonly end: number;
}

/** A link found at an item's own place, with the comment text it sits in. */
export interface WrittenLink {
  /**
   * The link as written: a URL or `owner/repo#123`; absent (null) for a `workaround for` comment
   * that has none.
   */
  readonly link: string | null;
  /** The comment text the link sits in. */
  readonly comment: string;
}

interface VersionCapBase {
  /** Absent (null) on a Renovate rule that names no ecosystem. */
  readonly ecosystem: Ecosystem | null;
  readonly package: {
    readonly name: string;
    readonly match: "name" | "pattern";
  };
}

/** A cap written as a dependency's or a constraint's range. */
export interface ManifestCapFacts extends VersionCapBase {
  /** The range as written, not interpreted. */
  readonly range: string;
  readonly form: "dependency" | "constraint";
}

export type UpdateBot = "renovate" | "dependabot";

/**
 * A cap written as a rule of an update bot. A rule with no range, no ignored versions and no
 * update types holds back every update.
 */
export interface UpdateBotCapFacts extends VersionCapBase {
  /** The range as written, not interpreted; absent (null) when the rule writes none. */
  readonly range: string | null;
  readonly form: "update-bot-rule";
  readonly bot: UpdateBot;
  /** The ignored versions as written; absent (null) when the rule writes none. */
  readonly ignoredVersions: readonly string[] | null;
  /** The update types held back, in the bot's own words; absent (null) when the rule names none. */
  readonly updateTypes: readonly string[] | null;
}

export type VersionCapFacts = ManifestCapFacts | UpdateBotCapFacts;

export interface OverrideFacts {
  readonly ecosystem: Ecosystem;
  /** The package that is forced, taken out of the selector. */
  readonly package: string;
  /**
   * The selector as written, parents included. One element for a flat selector; for npm's
   * nested form, the path of keys down to the entry.
   */
  readonly selector: readonly string[];
  /** The value as written. */
  readonly value: string;
}

/** A JSON value: the facts of a kind whose shape the frame does not know. */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

interface FoundBase {
  /** What tells the item apart within its file. Never a line number or an array index. */
  readonly key: string;
  readonly links?: readonly WrittenLink[];
}

/** An item as a finder returns it. The frame adds its file and its identity. */
export type FoundItem =
  | (FoundBase & {
      readonly kind: "version-cap";
      readonly place: Place;
      readonly facts: VersionCapFacts;
    })
  | (FoundBase & {
      readonly kind: "override";
      readonly place: Place;
      readonly facts: OverrideFacts;
    })
  | (FoundBase & {
      readonly kind: "patch" | "workaround";
      readonly place: Place;
      readonly facts: JsonValue;
    })
  | (FoundBase & {
      readonly kind: "copied-code";
      /** Null when the copied unit is a directory, which has no place. */
      readonly place: Place | null;
      readonly facts: JsonValue;
    });

export interface Identity {
  readonly kind: Kind;
  readonly file: string;
  /** The item's key, numbered when another item of the scan would share its identity. */
  readonly key: string;
}

/** An item of a scan's result. */
export type Item = FoundItem & {
  /** The identity as one string. */
  readonly id: string;
  readonly identity: Identity;
  /**
   * The tracked file the item is in, as a path from the repo's root; for copied code, the copied
   * unit itself, a tracked file or a directory that holds tracked files.
   */
  readonly file: string;
  readonly links: readonly WrittenLink[];
};

/**
 * The key of a cap or an override: the section of the file the entry sits in plus the entry.
 * A file with no sections, such as a flat requirements file, passes no section.
 */
export function entryKey(
  section: readonly string[] | undefined,
  entry: string | readonly string[],
): string {
  const entryText = typeof entry === "string" ? entry : entry.join(" > ");
  if (section === undefined || section.length === 0) return entryText;
  return `${section.join(".")}:${entryText}`;
}

/** Returns why a found item is malformed, or undefined when it is well formed. */
export function checkFoundItem(value: unknown): string | undefined {
  if (!isRecord(value)) return "an item is not an object";
  const { kind, key, place, links, facts } = value;
  if (typeof kind !== "string" || !(KINDS as readonly string[]).includes(kind)) {
    return `an item has an unknown kind: ${JSON.stringify(kind)}`;
  }
  if (typeof key !== "string" || key === "") return `a ${kind} item has no key`;
  const what = `the ${kind} item ${JSON.stringify(key)}`;
  const placeless = kind === "copied-code" && place === null;
  if (
    !placeless &&
    (!isRecord(place) || !isLine(place.start) || !isLine(place.end) || place.end < place.start)
  ) {
    return `${what} has no valid place`;
  }
  if (links !== undefined) {
    if (!Array.isArray(links)) return `${what} has links that are not a list`;
    for (const link of links) {
      if (!isWrittenLink(link)) return `${what} has a malformed written link`;
    }
  }
  let problem: string | undefined;
  if (kind === "version-cap") problem = checkCapFacts(facts);
  else if (kind === "override") problem = checkOverrideFacts(facts);
  else if (facts === undefined) problem = "has no facts";
  return problem === undefined ? undefined : `${what} ${problem}`;
}

/** Whether a value has the form of a written link. */
export function isWrittenLink(value: unknown): value is WrittenLink {
  return (
    isRecord(value) &&
    (value.link === null || typeof value.link === "string") &&
    typeof value.comment === "string"
  );
}

function checkCapFacts(facts: unknown): string | undefined {
  if (!isRecord(facts)) return "has no facts";
  if (facts.ecosystem !== null && !isEcosystem(facts.ecosystem)) return "has an unknown ecosystem";
  const pkg = facts.package;
  if (!isRecord(pkg) || typeof pkg.name !== "string" || pkg.name === "") return "names no package";
  if (pkg.match !== "name" && pkg.match !== "pattern") {
    return "does not say whether its package is a name or a pattern";
  }
  if (facts.form === "dependency" || facts.form === "constraint") {
    return typeof facts.range === "string" ? undefined : "has no range";
  }
  if (facts.form !== "update-bot-rule") return "has an unknown form";
  if (facts.range !== null && typeof facts.range !== "string") return "has a malformed range";
  if (facts.bot !== "renovate" && facts.bot !== "dependabot") return "names no update bot";
  if (facts.ignoredVersions !== null && !isStringList(facts.ignoredVersions)) {
    return "has malformed ignored versions";
  }
  if (facts.updateTypes !== null && !isStringList(facts.updateTypes)) {
    return "has malformed update types";
  }
  return undefined;
}

function isStringList(value: unknown): boolean {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function checkOverrideFacts(facts: unknown): string | undefined {
  if (!isRecord(facts)) return "has no facts";
  if (!isEcosystem(facts.ecosystem)) return "has an unknown ecosystem";
  if (typeof facts.package !== "string" || facts.package === "") return "names no package";
  const selector = facts.selector;
  if (
    !Array.isArray(selector) ||
    selector.length === 0 ||
    !selector.every((part) => typeof part === "string")
  ) {
    return "has no selector";
  }
  if (typeof facts.value !== "string") return "has no value";
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLine(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

function isEcosystem(value: unknown): value is Ecosystem {
  return value === "npm" || value === "pypi";
}
