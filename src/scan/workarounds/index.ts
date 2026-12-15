import { copyLines } from "../copied-code/comments.js";
import type { FoundItem, Place } from "../item.js";
import { baseName } from "../paths.js";
import type { FileContext, SecondStageFinder } from "../scan.js";
import { commentsOf } from "../text/comments.js";
import { isDoc, paragraphsOf } from "../text/docs.js";
import { type Issue, type Link, linksIn } from "../text/links.js";
import { type Passage, textOf } from "../text/passage.js";
import { syntaxOf } from "../text/syntax.js";
import { parseJsonConfig, stringsOf } from "../update-bots/tree.js";
import type { WorkaroundFacts, WorkaroundSpot } from "./facts.js";
import { readRawWorkaroundLine, readWorkaroundLine } from "./line.js";
import { type Attached, attach, patchHeaderLength } from "./own-place.js";
import { type WorkaroundView, workaroundView } from "./view.js";

export type { WorkaroundFacts, WorkaroundSpot } from "./facts.js";

const NO_ORIGIN =
  "there is no origin remote on GitHub, so links to the project's own repo may be among the workarounds";

/** What a file must hold for its comments to be worth reading: a link or the opening words. */
const WORTH_READING = /https?:\/\/|\/[\w.-]+#\d|workaround\s+for/i;

/**
 * Workarounds, and the links at an item's own place, which attach to that item and are not
 * workarounds.
 */
export const workaroundFinder: SecondStageFinder = {
  name: "workarounds",
  pick: async (context, items) => {
    const view = await workaroundView(context, items);
    if (view.ownRepo === undefined) context.warn(null, NO_ORIGIN);
    return context.files.filter((file) => view.lookedIn.has(file) || view.items.has(file));
  },
  find: async (context, items) => {
    const view = await workaroundView(context, items);
    const { file } = context;
    const text = await context.readIfText(file);
    if (text === undefined) return {};
    const own = view.items.get(file) ?? [];
    const pointsElsewhere = own.some((item) => item.kind === "patch");
    if (!pointsElsewhere && !WORTH_READING.test(text)) return {};

    const syntax = syntaxOf(file, view.requirementsFiles.has(file));
    const comments = syntax === undefined ? [] : commentsOf(text, syntax);
    const attached = await attach(context, text, own, comments);
    if (!view.lookedIn.has(file)) return { links: attached.links };
    const passages = passagesIn(context, text, comments);
    return { items: workaroundsIn(view, file, text, passages, attached), links: attached.links };
  },
};

/** The passages of a file that a link is looked for in. */
function passagesIn(
  context: FileContext,
  text: string,
  comments: readonly Passage[],
): readonly Passage[] {
  if (isDoc(context.file)) return paragraphsOf(text);
  if (baseName(context.file) === "package.json") return manifestNotes(context, text);
  return comments;
}

/** The top-level keys of a `package.json` that begin with `//`, each read as a comment. */
function manifestNotes(context: FileContext, text: string): Passage[] {
  const parsed = parseJsonConfig(text, "json");
  if ("error" in parsed) {
    context.warn(parsed.error);
    return [];
  }
  const notes: Passage[] = [];
  for (const { key, value } of parsed.tree.entries) {
    if (!key.startsWith("//")) continue;
    const lines = stringsOf(value).flatMap((entry) =>
      entry.value.split("\n").map((line) => ({ text: line.trim(), line: entry.place.start })),
    );
    if (lines.length > 0) notes.push({ in: "comment", place: value.place, lines, wholeLine: true });
  }
  return notes;
}

/** A link written in a passage, with what the passage says it works around. */
interface PlacedLink extends Link {
  readonly line: number;
  readonly index: number;
  worksAround: string | null;
}

/** One spot found, before the spots of one workaround are put together. */
interface Mention {
  readonly issue: Issue | null;
  readonly worksAround: string | null;
  readonly spot: WorkaroundSpot;
}

/** The workarounds of one file: one item for each issue and for each text, at its first spot. */
function workaroundsIn(
  view: WorkaroundView,
  file: string,
  text: string,
  passages: readonly Passage[],
  attached: Attached,
): FoundItem[] {
  const rawLines = text.split("\n");
  const taken: Place[] = [...attached.lines];
  if (view.patchFiles.has(file)) taken.push({ start: 1, end: patchHeaderLength(text) });
  const isTaken = (line: number) => taken.some((p) => p.start <= line && line <= p.end);

  const copyLinkLines = new Set(
    copyLines(file, text).flatMap(({ written }) => ("lines" in written ? [written.lines.end] : [])),
  );
  const upstream = ({ issue }: Link) =>
    issue !== null && `${issue.owner}/${issue.repo}`.toLowerCase() !== view.ownRepo;
  const linksOn = (line: string, number: number) =>
    linksIn(line).filter((link) => link.form !== "url" || !copyLinkLines.has(number));

  const free = passages.filter((passage) => !attached.comments.has(passage));
  const linksOf = new Map<Passage, PlacedLink[]>();
  const onLine = new Map<number, PlacedLink[]>();
  for (const passage of free) {
    const links = passage.lines.flatMap((line, index) =>
      linksOn(line.text, line.line).map((link) => {
        const placed: PlacedLink = { ...link, line: line.line, index, worksAround: null };
        onLine.set(line.line, [...(onLine.get(line.line) ?? []), placed]);
        return placed;
      }),
    );
    linksOf.set(passage, links);
  }

  const mentions: Mention[] = [];
  /** A `workaround for` line with its links: it says what they work around, or stands by its text. */
  const addLine = (
    what: string,
    links: readonly PlacedLink[],
    spot: Omit<WorkaroundSpot, "link">,
  ) => {
    const issues = links.filter((link) => upstream(link));
    for (const link of issues) link.worksAround ??= what === "" ? null : what;
    if (issues.length > 0 || what === "") return;
    for (const link of links.length === 0 ? [null] : links) {
      const written = link === null ? null : link.written;
      mentions.push({ issue: null, worksAround: what, spot: { ...spot, link: written } });
    }
  };

  const read = new Set<number>();
  for (const passage of passages) {
    const starts = passage.lines.flatMap((line, index) => {
      const opening = readWorkaroundLine(line.text);
      if (opening !== undefined) read.add(line.line);
      return opening === undefined ? [] : [{ index, line: line.line, after: opening.after }];
    });
    if (attached.comments.has(passage)) continue;
    const spot = { lines: passage.place, comment: textOf(passage), in: passage.in };
    for (const [nth, { index, line, after }] of starts.entries()) {
      if (passage.in === "doc") {
        const what = after || (rawLines[line] ?? "").trim();
        addLine(what, onLine.get(line) ?? onLine.get(line + 1) ?? [], spot);
        continue;
      }
      // Each line of one comment has the links up to the next such line; the first, those before.
      const from = nth === 0 ? 0 : index;
      const to = starts[nth + 1]?.index ?? passage.lines.length;
      const links = (linksOf.get(passage) ?? []).filter((l) => l.index >= from && l.index < to);
      addLine(after || (passage.lines[index + 1]?.text ?? ""), links, spot);
    }
  }
  for (const [passage, links] of linksOf) {
    const spot = { lines: passage.place, comment: textOf(passage), in: passage.in };
    for (const link of links) {
      if (!upstream(link)) continue;
      const { issue, worksAround, written } = link;
      mentions.push({ issue, worksAround, spot: { ...spot, link: written } });
    }
  }

  // The lines of a file whose comments are not known, and those no comment holds.
  for (const [index, raw] of rawLines.entries()) {
    const line = index + 1;
    if (read.has(line) || isTaken(line)) continue;
    const opening = readRawWorkaroundLine(raw);
    if (opening === undefined) continue;
    const next = withoutLead(rawLines[line] ?? "", opening.lead);
    let links = linksOn(opening.text, line);
    let last = line;
    if (links.length === 0) {
      links = linksOn(next, line + 1);
      if (links.length > 0) last = line + 1;
    }
    const spot = {
      lines: { start: line, end: last },
      comment: last === line ? opening.text : `${opening.text}\n${next}`,
      in: "comment" as const,
    };
    const placed = links.map((link) => ({ ...link, line, index, worksAround: null }));
    addLine(opening.after || next, placed, spot);
    for (const link of placed) {
      if (!upstream(link)) continue;
      const { issue, worksAround, written } = link;
      mentions.push({ issue, worksAround, spot: { ...spot, link: written } });
    }
  }
  return gather(mentions);
}

function withoutLead(line: string, lead: string): string {
  const mark = lead.trim();
  const trimmed = line.trim();
  return (mark !== "" && trimmed.startsWith(mark) ? trimmed.slice(mark.length) : trimmed).trim();
}

/** Puts the spots of one issue, or of one text, together into one item. */
function gather(mentions: Mention[]): FoundItem[] {
  mentions.sort((a, b) => a.spot.lines.start - b.spot.lines.start);
  const byKey = new Map<string, Mention[]>();
  for (const mention of mentions) {
    const { issue, worksAround, spot } = mention;
    const key =
      issue === null
        ? `text:${worksAround}`
        : `issue:${issue.owner}/${issue.repo}#${issue.number}`.toLowerCase();
    const same = byKey.get(key) ?? [];
    byKey.set(key, same);
    const known = same.some(
      ({ spot: s }) =>
        s.link === spot.link &&
        s.lines.start === spot.lines.start &&
        s.lines.end === spot.lines.end,
    );
    if (!known) same.push(mention);
  }
  return [...byKey].flatMap(([key, same]): FoundItem[] => {
    const [first] = same;
    if (first === undefined) return [];
    const facts: WorkaroundFacts = {
      issue: first.issue,
      worksAround: same.find((mention) => mention.worksAround !== null)?.worksAround ?? null,
      spots: same.map((mention) => mention.spot),
    };
    return [
      {
        kind: "workaround",
        key: key.slice(key.indexOf(":") + 1),
        place: first.spot.lines,
        links: same.map(({ spot }) => ({ link: spot.link, comment: spot.comment })),
        facts,
      },
    ];
  });
}
