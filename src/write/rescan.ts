import type { CopyOrigin } from "../scan/copied-code/facts.js";
import type { Item, JsonValue } from "../scan/item.js";
import { isInside } from "../scan/paths.js";
import type { ScanResult } from "../scan/scan.js";
import type { WorkaroundFacts } from "../scan/workarounds/facts.js";

/** A trace written, as the scan run again must find it. */
export interface WrittenTrace {
  readonly kind: "workaround" | "copy";
  /** The file it is written in. */
  readonly file: string;
  /** For a copy, the copied unit; for a workaround, its file. */
  readonly unit: string;
  /** The line it landed on. */
  readonly line: number;
  /**
   * The line the first trace written above the same line landed on: where the comment the
   * traces make together starts.
   */
  readonly firstLine: number;
  /** For a workaround with a link, the issue or pull request it names. */
  readonly issue: { readonly owner: string; readonly repo: string; readonly number: number } | null;
  /** For a workaround, its `<what>`, which names its item when it has no link. */
  readonly what: string | null;
}

/** What the scan run again says about one changed file: why it breaks, or nothing. */
export type Broken = ReadonlyMap<string, readonly string[]>;

/**
 * Checks the scan run again: each trace is found as its item, and every other item stays as it
 * was, by identity and facts, places aside. Gives why, for each changed file that breaks this.
 */
export function checkRescan(
  before: ScanResult,
  after: ScanResult,
  traces: readonly WrittenTrace[],
): Broken {
  const broken = new Map<string, string[]>();
  const blame = (file: string, why: string) => {
    const list = broken.get(file) ?? [];
    if (!list.includes(why)) list.push(why);
    broken.set(file, list);
  };
  const changed = [...new Set(traces.map((trace) => trace.file))];

  const claimed = new Set<string>();
  for (const trace of traces) {
    const item = after.items.find((candidate) => isFoundAs(candidate, trace));
    if (item === undefined) {
      const what = trace.kind === "workaround" ? "the workaround" : "the copy's origin";
      blame(trace.file, `the scan does not find ${what} written on line ${trace.line}`);
    } else {
      claimed.add(item.id);
    }
  }

  /** The changed files an item's change comes from. */
  const responsible = (item: Item): string[] => {
    const files = changed.filter(
      (file) =>
        file === item.file ||
        isInside(file, item.file) ||
        traces.some((trace) => trace.file === file && isInside(item.file, trace.unit)),
    );
    return files.length > 0 ? files : changed;
  };

  const beforeById = new Map(before.items.map((item) => [item.id, item]));
  const afterById = new Map(after.items.map((item) => [item.id, item]));
  for (const item of after.items) {
    if (claimed.has(item.id)) continue;
    const was = beforeById.get(item.id);
    if (was === undefined) {
      for (const file of responsible(item)) blame(file, `the scan finds a new item, ${item.id}`);
    } else if (!sameItem(was, item)) {
      for (const file of responsible(item)) blame(file, `the scan's item ${item.id} changes`);
    }
  }
  for (const item of before.items) {
    if (claimed.has(item.id) || afterById.has(item.id)) continue;
    for (const file of responsible(item)) blame(file, `the scan's item ${item.id} is gone`);
  }
  return broken;
}

/** Whether an item of the scan run again is the one a trace was written for. */
function isFoundAs(item: Item, trace: WrittenTrace): boolean {
  if (trace.kind === "workaround") {
    if (item.kind !== "workaround" || item.file !== trace.file) return false;
    const facts = item.facts as unknown as WorkaroundFacts;
    if (!sameIssue(facts.issue, trace.issue)) return false;
    if (trace.issue === null && facts.worksAround !== trace.what?.trim()) return false;
    return facts.spots.some(
      (spot) => spot.lines.start >= trace.firstLine && spot.lines.start <= trace.line,
    );
  }
  if (item.kind !== "copied-code" || item.file !== trace.unit) return false;
  const { origins } = item.facts as unknown as { origins: readonly CopyOrigin[] };
  return origins.some(
    (origin) =>
      (origin.signal === "copy-comment" || origin.signal === "readme") &&
      origin.written.file === trace.file &&
      origin.written.lines.start === trace.line,
  );
}

function sameIssue(a: WorkaroundFacts["issue"], b: WrittenTrace["issue"]): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.owner.toLowerCase() === b.owner.toLowerCase() &&
    a.repo.toLowerCase() === b.repo.toLowerCase() &&
    a.number === b.number
  );
}

/** Whether two items are the same by identity and facts, places aside. */
function sameItem(a: Item, b: Item): boolean {
  return a.id === b.id && canonical(a.facts as JsonValue) === canonical(b.facts as JsonValue);
}

/** A value as one string, its keys in order, every place and every line span left out. */
function canonical(value: JsonValue): string {
  return JSON.stringify(withoutPlaces(value));
}

function withoutPlaces(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(withoutPlaces);
  if (typeof value !== "object" || value === null) return value;
  const out: Record<string, JsonValue> = {};
  for (const key of Object.keys(value).sort()) {
    const inner = (value as Record<string, JsonValue>)[key] ?? null;
    if ((key === "place" || key === "lines") && isSpan(inner)) continue;
    out[key] = withoutPlaces(inner);
  }
  return out;
}

function isSpan(value: JsonValue): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as Record<string, JsonValue>).start === "number" &&
    typeof (value as Record<string, JsonValue>).end === "number"
  );
}
