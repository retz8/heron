import semver from "semver";

/**
 * What a range holds back:
 * - `cap`: a range with an upper bound that ends below where a caret on its own lower bound
 *   would end, or an upper bound with no lower bound
 * - `exact`: an exact pin, a cap unless its manifest pins by policy
 * - `none`: no cap
 * - `invalid`: not a range at all, such as a dist-tag
 */
export type RangeShape = "cap" | "exact" | "none" | "invalid";

interface Upper {
  readonly version: string;
  readonly inclusive: boolean;
}

interface Part {
  readonly shape: "cap" | "exact" | "none";
  /** Undefined when the part has no upper bound. */
  readonly upper: Upper | undefined;
}

const OPTIONS = { loose: true } as const;

/** The shape of a range as written. A union is judged by the part that reaches highest. */
export function rangeShape(range: string): RangeShape {
  const texts = range.split("||");
  const parts: Part[] = [];
  for (const text of texts) {
    const part = partShape(text.trim());
    if (part === undefined) return "invalid";
    parts.push(part);
  }
  let highest: Part | undefined;
  for (const part of parts) {
    if (highest === undefined) {
      highest = part;
      continue;
    }
    const order = compareUpper(part.upper, highest.upper);
    // Between parts that reach equally high, the one that is not a cap decides.
    if (order > 0 || (order === 0 && highest.shape !== "none" && part.shape === "none")) {
      highest = part;
    }
  }
  return highest?.shape ?? "invalid";
}

/** Whether a range is one exact version, with no union. */
export function isExactRange(range: string): boolean {
  return !range.includes("||") && partShape(range.trim())?.shape === "exact";
}

function partShape(text: string): Part | undefined {
  let parsed: semver.Range;
  try {
    parsed = new semver.Range(text, OPTIONS);
  } catch {
    return undefined;
  }
  const comparators = parsed.set[0];
  if (comparators === undefined || parsed.set.length !== 1) return undefined;
  const first = comparators[0];
  if (comparators.length === 1 && first !== undefined && isExact(first)) {
    return { shape: "exact", upper: { version: first.semver.version, inclusive: true } };
  }
  let lower: string | undefined;
  let upper: Upper | undefined;
  for (const comparator of comparators) {
    if (isAny(comparator)) continue;
    const version = comparator.semver.version;
    if (comparator.operator === ">=" || comparator.operator === ">") {
      if (lower === undefined || semver.gt(version, lower)) lower = version;
    } else if (comparator.operator === "<" || comparator.operator === "<=") {
      const candidate = { version, inclusive: comparator.operator === "<=" };
      if (upper === undefined || compareUpper(candidate, upper) < 0) upper = candidate;
    }
  }
  if (upper === undefined) return { shape: "none", upper };
  if (lower === undefined) {
    // An upper bound written with no lower bound is a cap. An x-range such as `0.x` reaches
    // semver with its lower bound of 0.0.0 dropped, and keeps it here.
    if (/[<]/.test(text)) return { shape: "cap", upper };
    lower = "0.0.0";
  }
  const caret = caretUpper(lower);
  const shape = caret !== undefined && semver.lt(upper.version, caret) ? "cap" : "none";
  return { shape, upper };
}

function isExact(comparator: semver.Comparator): boolean {
  return !isAny(comparator) && (comparator.operator === "" || comparator.operator === "=");
}

/** Whether a comparator matches any version, as `*` does. */
function isAny(comparator: semver.Comparator): boolean {
  return !(comparator.semver instanceof semver.SemVer);
}

/** Where a caret on a version ends. */
function caretUpper(version: string): string | undefined {
  const comparators = new semver.Range(`^${version}`, OPTIONS).set[0] ?? [];
  return comparators.find((comparator) => comparator.operator === "<")?.semver.version;
}

/** Orders upper bounds; no upper bound reaches highest of all. */
function compareUpper(a: Upper | undefined, b: Upper | undefined): number {
  if (a === undefined) return b === undefined ? 0 : 1;
  if (b === undefined) return -1;
  const order = semver.compare(a.version, b.version);
  if (order !== 0) return order;
  return Number(a.inclusive) - Number(b.inclusive);
}
