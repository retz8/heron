import type { AnswerEntry, AnswerOrigin, AnswerPlace } from "../contract/answer.js";
import { isUnderPaths, type RunPaths } from "../contract/paths.js";
import { lineCountOf, type OpenCheckout } from "../scan/checkout.js";
import { isReadme, NEW_README, readmeToWrite } from "../scan/copied-code/readme.js";
import type { Item } from "../scan/item.js";
import { baseName, isInside } from "../scan/paths.js";
import type { ScanResult } from "../scan/scan.js";
import { type Syntax, syntaxOf } from "../scan/text/syntax.js";
import type { WorkaroundFacts } from "../scan/workarounds/facts.js";
import {
  type CommentForm,
  commentForm,
  indentOf,
  topLine,
  unwritableAt,
  unwritableText,
} from "./traces.js";

/** An entry left out, with why. */
export interface LeftOut {
  /** The entry's place in the answer, from 1. */
  readonly number: number;
  readonly entry: AnswerEntry;
  readonly why: string;
}

/** An entry kept, and where its trace goes. */
export interface Planned {
  readonly number: number;
  readonly entry: AnswerEntry;
  readonly kind: "workaround" | "copy";
  /** The file the trace is written in. */
  readonly file: string;
  /** For a copy, the copied unit: the file, or a directory. */
  readonly unit: string;
  /** For a copy, its origin. */
  readonly origin: AnswerOrigin | undefined;
  /** Whether a copy is a line span of its file, not the whole of it. */
  readonly partial: boolean;
  /**
   * For a copied directory, its README the trace is written in, as a plain line at the end, and
   * whether the README is created.
   */
  readonly readme: { readonly created: boolean } | undefined;
  /** The line, at the material's commit, the trace goes directly above; unused for a README. */
  readonly above: number;
  readonly indent: string;
  readonly form: CommentForm;
}

/** What judging the entries needs of the run. */
export interface Judging {
  readonly checkout: OpenCheckout;
  readonly result: ScanResult;
  readonly paths: RunPaths;
  /** The requirements and constraints files, whatever their names. */
  readonly requirementsFiles: ReadonlyMap<string, unknown>;
}

/**
 * Judges one entry on what the checkout and the scan hold, against the entries already kept:
 * the planned trace, or why it is left out.
 */
export async function judge(
  run: Judging,
  entry: AnswerEntry,
  number: number,
  kept: readonly Planned[],
): Promise<Planned | LeftOut> {
  const out = (why: string): LeftOut => ({ number, entry, why });
  switch (entry.type) {
    case "workaround": {
      const { file, place } = entry;
      const common = commonChecks(run, file);
      if (common !== undefined) return out(common);
      const read = await readSpan(run.checkout, file, place);
      if ("why" in read) return out(read.why);
      const covering = coveringItem(run.result, file, place);
      if (covering !== undefined) return out(`the scan already covers its place: ${covering}`);
      const repeated = kept.find(
        (k) =>
          k.entry.type === "workaround" &&
          k.entry.file === file &&
          k.entry.place.start === place.start &&
          k.entry.place.end === place.end &&
          k.entry.what === entry.what,
      );
      if (repeated !== undefined) return out(`it repeats entry ${repeated.number}`);
      const syntax = syntaxFor(run, file);
      if (syntax === undefined) return out(NO_SYNTAX);
      const unwritable = unwritableAt(read.text, syntax, place.start);
      if (unwritable !== undefined) return out(`a trace cannot be written: ${unwritable}`);
      const form = commentForm(read.text, syntax, place.start);
      const text = unwritableText(`workaround for ${entry.what}`, form);
      if (text !== undefined) return out(`a trace cannot be written: ${text}`);
      return {
        number,
        entry,
        kind: "workaround",
        file,
        unit: file,
        origin: undefined,
        partial: false,
        readme: undefined,
        above: place.start,
        indent: indentOf(read.text, place.start),
        form,
      };
    }
    case "copied-code": {
      const { file, place } = entry;
      const common = commonChecks(run, file);
      if (common !== undefined) return out(common);
      const directory = run.checkout.isTrackedDirectory(file);
      if (!directory && !run.checkout.isTracked(file)) {
        return out(`${file} is not a tracked file or a directory that holds one`);
      }
      if (directory && place !== null) return out(`${file} is a directory, which has no lines`);
      const unit = coveringUnit(run.result, file);
      if (unit !== undefined) return out(`the scan already covers its place: ${unit}`);
      const repeated = kept.find((k) => k.kind === "copy" && k.unit === file);
      if (repeated !== undefined) return out(`it repeats entry ${repeated.number}`);
      if (directory) return planReadme(run, entry, number, file);
      if (isReadme(file)) return out(README_NOT_COPIED);
      return planCopy(run, entry, number, file, place);
    }
    case "origin": {
      const item = run.result.items.find((i) => i.id === entry.id);
      if (item === undefined) return out("its id names no item of the scan");
      if (item.kind !== "copied-code") return out(`its id names a ${item.kind}, not a copy`);
      if (originsOf(item) > 0) return out("the copy it names already has a written origin");
      const common = commonChecks(run, item.file);
      if (common !== undefined) return out(common);
      const repeated = kept.find(
        (k) => (k.entry.type === "origin" && k.entry.id === entry.id) || k.unit === item.file,
      );
      if (repeated !== undefined) return out(`it repeats entry ${repeated.number}`);
      if (item.place === null) return planReadme(run, entry, number, item.file);
      return planCopy(run, entry, number, item.file, null);
    }
  }
}

const README_NOT_COPIED =
  "a README's copy line gives its directory's origin, so a README is not a copied file";

const NO_SYNTAX =
  "a trace cannot be written: the file's type has no comment syntax Heron writes in";

/** The checks every entry's file takes: under the paths, and not a workflow file. */
function commonChecks(run: Judging, file: string): string | undefined {
  if (!isUnderPaths(file, run.paths)) return `${file} lies outside the paths of this run`;
  if (isWorkflowFile(file)) return `${file} is a workflow file, which Heron never touches`;
  return undefined;
}

/**
 * A workflow file: any file under `.github/workflows/` or `.github/actions/`, and any
 * `action.yml` or `action.yaml`.
 */
export function isWorkflowFile(path: string): boolean {
  if (isInside(path, ".github/workflows") || isInside(path, ".github/actions")) return true;
  if (path === ".github/workflows" || path === ".github/actions") return true;
  const name = baseName(path);
  return name === "action.yml" || name === "action.yaml";
}

async function readSpan(
  checkout: OpenCheckout,
  file: string,
  place: AnswerPlace,
): Promise<{ text: string } | { why: string }> {
  if (!checkout.isTracked(file)) return { why: `${file} is not a tracked file` };
  const loaded = await checkout.load(file);
  if (loaded.state === "not-text") return { why: `a trace cannot be written: ${file} is not text` };
  if (loaded.state !== "text") return { why: `${file} cannot be read` };
  if (place.end < place.start) return { why: "its place ends before it starts" };
  const count = lineCountOf(loaded.text);
  if (place.end > count) {
    return {
      why: `its place, lines ${place.start}–${place.end}, runs past the file's last line, ${count}`,
    };
  }
  return { text: loaded.text };
}

async function planCopy(
  run: Judging,
  entry: AnswerEntry,
  number: number,
  file: string,
  place: AnswerPlace | null,
): Promise<Planned | LeftOut> {
  const out = (why: string): LeftOut => ({ number, entry, why });
  const read =
    place === null
      ? await readSpan(run.checkout, file, { start: 1, end: 1 })
      : await readSpan(run.checkout, file, place);
  if ("why" in read) return out(read.why);
  const syntax = syntaxFor(run, file);
  if (syntax === undefined) return out(NO_SYNTAX);
  const above = place === null ? topLine(read.text, syntax) : place.start;
  const unwritable = unwritableAt(read.text, syntax, above);
  if (unwritable !== undefined) return out(`a trace cannot be written: ${unwritable}`);
  return {
    number,
    entry,
    kind: "copy",
    file,
    unit: file,
    origin: entry.type === "workaround" ? undefined : entry.origin,
    partial: place !== null,
    readme: undefined,
    above,
    indent: place === null ? "" : indentOf(read.text, above),
    form: commentForm(read.text, syntax, above),
  };
}

/**
 * Plans a copied directory's trace: a plain line at the end of its README, which is created when
 * the directory has none.
 */
async function planReadme(
  run: Judging,
  entry: AnswerEntry,
  number: number,
  dir: string,
): Promise<Planned | LeftOut> {
  const out = (why: string): LeftOut => ({ number, entry, why });
  const existing = readmeToWrite(run.checkout.files, dir);
  if (existing !== undefined) {
    const loaded = await run.checkout.load(existing);
    if (loaded.state === "not-text") {
      return out(`a trace cannot be written: ${existing} is not text`);
    }
    if (loaded.state !== "text") return out(`${existing} cannot be read`);
  }
  return {
    number,
    entry,
    kind: "copy",
    file: existing ?? `${dir}/${NEW_README}`,
    unit: dir,
    origin: entry.type === "workaround" ? undefined : entry.origin,
    partial: false,
    readme: { created: existing === undefined },
    above: 0,
    indent: "",
    form: { open: "", close: "" },
  };
}

function syntaxFor(run: Judging, file: string): Syntax | undefined {
  return syntaxOf(file, run.requirementsFiles.has(file));
}

/**
 * The item whose place a workaround's span overlaps: a workaround item's spot, or the place of a
 * patch, an override or a version cap. A copied item does not cover a workaround inside it.
 */
function coveringItem(result: ScanResult, file: string, span: AnswerPlace): string | undefined {
  const overlaps = (lines: { start: number; end: number }) =>
    lines.start <= span.end && lines.end >= span.start;
  for (const item of result.items) {
    if (item.file !== file || item.kind === "copied-code" || item.place === null) continue;
    if (item.kind === "workaround") {
      const { spots } = item.facts as unknown as WorkaroundFacts;
      if (spots.some((spot) => overlaps(spot.lines))) return item.id;
    } else if (overlaps(item.place)) {
      return item.id;
    }
  }
  return undefined;
}

/** The copied unit a file or a directory is, or lies inside. */
function coveringUnit(result: ScanResult, path: string): string | undefined {
  return result.items.find(
    (item) => item.kind === "copied-code" && (item.file === path || isInside(path, item.file)),
  )?.id;
}

/** How many origins a copied-code item has written. */
export function originsOf(item: Item): number {
  const { origins } = (item.facts ?? {}) as { readonly origins?: unknown };
  return Array.isArray(origins) ? origins.length : 0;
}
