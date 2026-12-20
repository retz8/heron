import type { AnswerEntry } from "../contract/answer.js";
import type { RunPaths } from "../contract/paths.js";
import type { LeftOut } from "./entries.js";

/** A trace written, as the description tells it. */
export interface TraceTold {
  readonly file: string;
  readonly line: number;
  readonly text: string;
  readonly why: string;
  /** For a copy, what became of its commit; absent for a workaround. */
  readonly copy?: {
    /** Why the commit is not pinned; absent when it is. */
    readonly notPinned?: string;
    /** Set when the origin's path is no longer on its default branch. */
    readonly gone?: string;
  };
}

/** A link dropped from a trace, as the description tells it. */
export interface LinkDropped {
  readonly file: string;
  readonly line: number;
  /** The link as the answer gives it, `owner/repo#n`. */
  readonly link: string;
  readonly why: string;
}

export interface Told {
  readonly paths: RunPaths;
  readonly commit: string;
  readonly traces: readonly TraceTold[];
  readonly dropped: readonly LinkDropped[];
  readonly leftOut: readonly LeftOut[];
  /** Set when no pull request is opened, with why. */
  readonly noPullRequest?: string;
}

/** The longest description GitHub takes for a pull request, in characters. */
export const DESCRIPTION_LIMIT = 65_536;

/**
 * The pull request's description, which is also the run's summary: the paths read and the commit
 * scanned, each trace written, the links dropped, and the entries left out.
 */
export function describe(told: Told): string {
  return [...head(told), ...traces(told), ...dropped(told), ...leftOut(told)].join("\n");
}

/**
 * The description as a pull request takes it: when it is too long, its last part is replaced by
 * the count of entries left out and a link to the run's summary.
 */
export function describeForPullRequest(told: Told, summaryUrl: string): string {
  const whole = describe(told);
  if (whole.length <= DESCRIPTION_LIMIT) return whole;
  const count = told.leftOut.length;
  const entries = count === 1 ? "1 entry was" : `${count} entries were`;
  const note = [
    "",
    "## Entries left out",
    "",
    `${entries} left out. The run's summary lists each with why: ${summaryUrl}`,
    "",
  ].join("\n");
  const kept = [...head(told), ...traces(told), ...dropped(told)].join("\n");
  if (kept.length + note.length <= DESCRIPTION_LIMIT) return `${kept}${note}`;
  const cut = kept.slice(0, DESCRIPTION_LIMIT - note.length - 1);
  return `${cut.slice(0, cut.lastIndexOf("\n"))}\n${note}`;
}

function head(told: Told): string[] {
  const paths =
    told.paths.length === 0 ? "the whole repository" : told.paths.map((p) => code(p)).join(", ");
  const lines = [
    "Heron read the paths below for workarounds and copied code that carry no trace, and for copies whose origin is not written, and proposes a trace at each one's place.",
    "",
    `- Paths read: ${paths}`,
    `- Commit scanned: ${code(told.commit)}`,
    "",
  ];
  if (told.noPullRequest !== undefined)
    lines.push(`No pull request was opened: ${told.noPullRequest}.`, "");
  return lines;
}

function traces(told: Told): string[] {
  if (told.traces.length === 0) return [];
  const lines = ["## Traces written", ""];
  for (const trace of told.traces) {
    lines.push(`- ${code(trace.file)}, line ${trace.line}: ${code(trace.text)}`);
    lines.push(`  - Why: ${plain(trace.why)}`);
    if (trace.copy !== undefined) {
      const { notPinned, gone } = trace.copy;
      lines.push(
        notPinned === undefined
          ? "  - The original's commit was found: the link is pinned at it."
          : `  - The original's commit was not found: ${notPinned}.`,
      );
      if (gone !== undefined) lines.push(`  - ${gone}.`);
    }
  }
  lines.push("");
  return lines;
}

function dropped(told: Told): string[] {
  if (told.dropped.length === 0) return [];
  const lines = ["## Links dropped from the traces", ""];
  for (const link of told.dropped) {
    lines.push(
      `- ${code(link.link)}, from the trace on ${code(link.file)} line ${link.line}: ${link.why}.`,
    );
  }
  lines.push("");
  return lines;
}

function leftOut(told: Told): string[] {
  if (told.leftOut.length === 0) return [];
  const lines = ["## Entries left out", ""];
  for (const { number, entry, why } of told.leftOut) {
    lines.push(`- Entry ${number}, ${entryName(entry)}: ${plain(why)}.`);
  }
  lines.push("");
  return lines;
}

/** An entry as the description names it. */
function entryName(entry: AnswerEntry): string {
  switch (entry.type) {
    case "workaround":
      return `the workaround in ${code(entry.file)}, lines ${entry.place.start}–${entry.place.end}`;
    case "copied-code":
      return entry.place === null
        ? `the copied code ${code(entry.file)}`
        : `the copied code in ${code(entry.file)}, lines ${entry.place.start}–${entry.place.end}`;
    case "origin":
      return `the origin of ${code(entry.id)}`;
  }
}

/** Text in a code span, fenced longer than any run of backticks it holds. */
export function code(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((match) => match[0].length));
  const fence = "`".repeat(longest + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

/**
 * Text as plain text: Markdown's marks escaped, `@` written so that it mentions no one, and each
 * URL in a code span, so that it links to no issue and makes no reference on it.
 */
export function plain(text: string): string {
  return text
    .split(/(https?:\/\/\S+)/)
    .map((part, index) =>
      index % 2 === 1
        ? code(part)
        : part.replace(/[\\`*_[\]<>#|~]/g, "\\$&").replaceAll("@", "&#64;"),
    )
    .join("");
}
