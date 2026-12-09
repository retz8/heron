/** A PEP 440 version, read into the parts its order depends on. */
export interface Version {
  readonly epoch: number;
  /** The release segment as written: `1.2` is `[1, 2]`. */
  readonly release: readonly number[];
  readonly pre: readonly [number, number] | undefined;
  readonly post: number | undefined;
  readonly dev: number | undefined;
}

const VERSION =
  /^v?(?:(\d+)!)?(\d+(?:\.\d+)*)(?:[-_.]?(a|b|c|rc|alpha|beta|pre|preview)[-_.]?(\d+)?)?(?:-(\d+)|[-_.]?(post|rev|r)[-_.]?(\d+)?)?(?:[-_.]?(dev)[-_.]?(\d+)?)?(?:\+[a-z0-9]+(?:[-_.][a-z0-9]+)*)?$/i;

const PRE_ORDER: Record<string, number> = {
  a: 0,
  alpha: 0,
  b: 1,
  beta: 1,
  c: 2,
  rc: 2,
  pre: 2,
  preview: 2,
};

/** Reads a PEP 440 version; undefined when the text is not one. */
export function parseVersion(text: string): Version | undefined {
  const match = VERSION.exec(text.trim());
  if (match === null) return undefined;
  const [
    ,
    epoch,
    release = "",
    preLabel,
    preNumber,
    postDash,
    postLabel,
    postNumber,
    devLabel,
    devNumber,
  ] = match;
  return {
    epoch: epoch === undefined ? 0 : Number(epoch),
    release: release.split(".").map(Number),
    pre:
      preLabel === undefined
        ? undefined
        : [PRE_ORDER[preLabel.toLowerCase()] ?? 0, Number(preNumber ?? 0)],
    post:
      postDash !== undefined
        ? Number(postDash)
        : postLabel !== undefined
          ? Number(postNumber ?? 0)
          : undefined,
    dev: devLabel === undefined ? undefined : Number(devNumber ?? 0),
  };
}

/** Orders two versions as PEP 440 does, local versions aside. */
export function compareVersions(a: Version, b: Version): number {
  if (a.epoch !== b.epoch) return a.epoch - b.epoch;
  const length = Math.max(a.release.length, b.release.length);
  for (let i = 0; i < length; i++) {
    const diff = (a.release[i] ?? 0) - (b.release[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return (
    compareKeys(preKey(a), preKey(b)) ||
    compareKeys(postKey(a), postKey(b)) ||
    compareKeys(devKey(a), devKey(b))
  );
}

/** A sort key: -Infinity and Infinity stand for "before all" and "after all". */
type Key = readonly number[];

function compareKeys(a: Key, b: Key): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  return 0;
}

function preKey(v: Version): Key {
  // A dev release with no pre-release and no post-release sorts before every pre-release.
  if (v.pre === undefined && v.post === undefined && v.dev !== undefined) return [-Infinity];
  return v.pre === undefined ? [Infinity] : v.pre;
}

function postKey(v: Version): Key {
  return v.post === undefined ? [-Infinity] : [v.post];
}

function devKey(v: Version): Key {
  return v.dev === undefined ? [Infinity] : [v.dev];
}

function release(parts: readonly number[]): Version {
  return { epoch: 0, release: parts, pre: undefined, post: undefined, dev: undefined };
}

/** One end of a range. */
interface Bound {
  readonly version: Version;
  readonly inclusive: boolean;
}

/** One part of a range: the clauses of a specifier, or of one side of a Poetry union. */
interface Part {
  readonly lower: Bound | undefined;
  readonly upper: Bound | undefined;
  /** Whether a clause of the part allows exactly one version. */
  readonly exact: boolean;
}

/** A clause's bounds; undefined when the clause cannot be read. */
interface Clause {
  readonly lower?: Bound;
  readonly upper?: Bound;
  readonly exact?: boolean;
}

/** The rule a range is judged by, from where the bound the manifest's own tool writes ends. */
export type CapRule = "any-upper-bound" | "caret" | "next-minor";

/**
 * What a range holds back:
 * - `cap`: a cap under the rule
 * - `exact`: an exact pin, a cap unless its manifest pins by policy
 * - `none`: no cap
 * - `invalid`: not a range that can be read
 */
export type RangeShape = "cap" | "exact" | "none" | "invalid";

/** The syntax a range is written in. */
export type RangeSyntax = "pep440" | "poetry";

/** A range read into its parts; undefined when it cannot be read. */
export function readRange(text: string, syntax: RangeSyntax): Part[] | undefined {
  return syntax === "poetry" ? readPoetry(text) : readSpecifier(text);
}

/** The shape of a range as written. A union is judged by the part that reaches highest. */
export function rangeShape(text: string, syntax: RangeSyntax, rule: CapRule): RangeShape {
  const parts = readRange(text, syntax);
  if (parts === undefined || parts.length === 0) return "invalid";
  let highest: { part: Part; shape: RangeShape } | undefined;
  for (const part of parts) {
    const shape = partShape(part, rule);
    if (highest === undefined) {
      highest = { part, shape };
      continue;
    }
    const order = compareUpper(part.upper, highest.part.upper);
    // Between parts that reach equally high, the one that is not a cap decides.
    if (order > 0 || (order === 0 && highest.shape !== "none" && shape === "none")) {
      highest = { part, shape };
    }
  }
  return highest?.shape ?? "invalid";
}

/** Whether a range allows exactly one version, with no union. */
export function isExactRange(text: string, syntax: RangeSyntax): boolean {
  const parts = readRange(text, syntax);
  return parts?.length === 1 && parts[0]?.exact === true;
}

function partShape(part: Part, rule: CapRule): RangeShape {
  if (part.exact) return "exact";
  if (part.upper === undefined) return "none";
  if (part.lower === undefined) return "cap";
  if (rule === "any-upper-bound") return "cap";
  const limit =
    rule === "caret" ? caretUpper(part.lower.version.release) : nextMinor(part.lower.version);
  return compareVersions(part.upper.version, limit) < 0 ? "cap" : "none";
}

/** Orders two upper bounds; no upper bound reaches highest of all. */
function compareUpper(a: Bound | undefined, b: Bound | undefined): number {
  if (a === undefined) return b === undefined ? 0 : 1;
  if (b === undefined) return -1;
  const order = compareVersions(a.version, b.version);
  if (order !== 0) return order;
  return Number(a.inclusive) - Number(b.inclusive);
}

/** Where a caret on a version ends: the first non-zero of its first three parts is raised. */
function caretUpper(parts: readonly number[]): Version {
  const written = parts.slice(0, 3);
  let at = written.findIndex((part) => part !== 0);
  if (at === -1) at = written.length - 1;
  return release(bump(written, at));
}

/** The next minor of a version: `1.2.3` gives `1.3`. */
function nextMinor(version: Version): Version {
  return release([version.release[0] ?? 0, (version.release[1] ?? 0) + 1]);
}

/** The parts up to `at`, with the part at `at` raised by one. */
function bump(parts: readonly number[], at: number): number[] {
  const kept = parts.slice(0, at + 1).map((part) => part);
  kept[at] = (kept[at] ?? 0) + 1;
  return kept;
}

const CLAUSE = /^(~=|===|==|!=|<=|>=|<|>)\s*(.*)$/;

/** A PEP 440 specifier: clauses joined by commas. An empty specifier is one part with no bound. */
function readSpecifier(text: string): Part[] | undefined {
  const trimmed = text.trim();
  if (trimmed === "" || trimmed === "*") return [joinClauses([])];
  const clauses: Clause[] = [];
  for (const raw of trimmed.split(",")) {
    const match = CLAUSE.exec(raw.trim());
    if (match === null) return undefined;
    const clause = pep440Clause(match[1] ?? "", (match[2] ?? "").trim());
    if (clause === undefined) return undefined;
    clauses.push(clause);
  }
  return [joinClauses(clauses)];
}

function pep440Clause(operator: string, written: string): Clause | undefined {
  if (operator === "===") {
    const version = parseVersion(written);
    if (written === "") return undefined;
    return version === undefined
      ? { exact: true }
      : { exact: true, lower: at(version, true), upper: at(version, true) };
  }
  if ((operator === "==" || operator === "!=") && written.endsWith(".*")) {
    const prefix = parseVersion(written.slice(0, -2));
    if (prefix === undefined) return undefined;
    if (operator === "!=") return {};
    return {
      lower: at(prefix, true),
      upper: at(release(bump(prefix.release, prefix.release.length - 1)), false),
    };
  }
  const version = parseVersion(written);
  if (version === undefined) return undefined;
  switch (operator) {
    case "==":
      return { exact: true, lower: at(version, true), upper: at(version, true) };
    case "!=":
      return {};
    case ">=":
      return { lower: at(version, true) };
    case ">":
      return { lower: at(version, false) };
    case "<=":
      return { upper: at(version, true) };
    case "<":
      return { upper: at(version, false) };
    case "~=": {
      if (version.release.length < 2) return undefined;
      const upper = release(bump(version.release, version.release.length - 2));
      return { lower: at(version, true), upper: at(upper, false) };
    }
    default:
      return undefined;
  }
}

/**
 * A Poetry constraint: `||` or `|` between the parts of a union, and commas or spaces between the
 * clauses of a part. Beyond PEP 440's operators: `^`, `~`, wildcards and a bare version.
 */
function readPoetry(text: string): Part[] | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return undefined;
  const parts: Part[] = [];
  for (const group of trimmed.split(/\s*\|\|?\s*/)) {
    const tight = group.trim().replace(/(\^|~=|~|===|==|!=|>=|<=|>|<)\s+/g, "$1");
    if (tight === "") return undefined;
    const clauses: Clause[] = [];
    for (const raw of tight.split(/[\s,]+/)) {
      if (raw === "") continue;
      const clause = poetryClause(raw);
      if (clause === undefined) return undefined;
      clauses.push(clause);
    }
    parts.push(joinClauses(clauses));
  }
  return parts;
}

function poetryClause(raw: string): Clause | undefined {
  if (raw === "*" || /^[xX]$/.test(raw)) return {};
  const pep440 = CLAUSE.exec(raw);
  if (pep440 !== null) return pep440Clause(pep440[1] ?? "", (pep440[2] ?? "").trim());
  if (raw.startsWith("^") || (raw.startsWith("~") && !raw.startsWith("~="))) {
    const version = parseVersion(raw.slice(1));
    if (version === undefined) return undefined;
    const parts = version.release;
    const upper = raw.startsWith("^")
      ? caretUpper(parts)
      : release(bump(parts, parts.length === 1 ? 0 : 1));
    return { lower: at(version, true), upper: at(upper, false) };
  }
  const wildcard = /^(.*)\.[*xX]$/.exec(raw);
  if (wildcard !== null) return pep440Clause("==", `${wildcard[1]}.*`);
  return pep440Clause("==", raw);
}

function at(version: Version, inclusive: boolean): Bound {
  return { version, inclusive };
}

/** The clauses of one part together: the highest lower bound and the lowest upper bound. */
function joinClauses(clauses: readonly Clause[]): Part {
  let lower: Bound | undefined;
  let upper: Bound | undefined;
  let exact = false;
  for (const clause of clauses) {
    if (clause.exact === true) exact = true;
    if (
      clause.lower !== undefined &&
      (lower === undefined || compareLower(clause.lower, lower) > 0)
    ) {
      lower = clause.lower;
    }
    if (
      clause.upper !== undefined &&
      (upper === undefined || compareUpper(clause.upper, upper) < 0)
    ) {
      upper = clause.upper;
    }
  }
  return { lower, upper, exact };
}

/** Orders two lower bounds; the higher one lets fewer versions in. */
function compareLower(a: Bound, b: Bound): number {
  const order = compareVersions(a.version, b.version);
  if (order !== 0) return order;
  return Number(b.inclusive) - Number(a.inclusive);
}
