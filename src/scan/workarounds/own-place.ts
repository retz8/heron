import type { Item, Place, WrittenLink } from "../item.js";
import type { AddedLinks, FileContext } from "../scan.js";
import { linksIn } from "../text/links.js";
import { type Passage, textOf } from "../text/passage.js";
import { ruleDescriptions } from "../update-bots/renovate.js";
import { readWorkaroundLine } from "./line.js";
import { patchFileOf } from "./view.js";

/** What attaches to the items of one file. */
export interface Attached {
  readonly links: readonly AddedLinks[];
  /** The comments that sit at an item's own place. */
  readonly comments: ReadonlySet<Passage>;
  /** The lines of an item's own place that are not a comment's: a Renovate rule's description. */
  readonly lines: readonly Place[];
}

/** Attaches the links at the own place of each item of a file. */
export async function attach(
  context: FileContext,
  text: string,
  items: readonly Item[],
  comments: readonly Passage[],
): Promise<Attached> {
  const taken = new Set<Passage>();
  const lines: Place[] = [];
  const links: AddedLinks[] = [];
  const descriptions = items.some(isRenovateRule) ? ruleDescriptions(text, context.file) : [];
  for (const item of items) {
    const { place } = item;
    if (place === null) continue;
    const patchFile = patchFileOf(item);
    const written: WrittenLink[] = [];
    if (patchFile !== context.file) {
      for (const comment of commentsAt(place, comments)) {
        taken.add(comment);
        written.push(...writtenIn(textOf(comment)));
      }
    }
    if (isRenovateRule(item)) {
      for (const { rule, keys, texts } of descriptions) {
        if (rule.start !== place.start || rule.end !== place.end || !keys.has(item.key)) continue;
        lines.push(...texts.map((entry) => entry.place));
        written.push(...writtenIn(texts.map((entry) => entry.value).join("\n")));
      }
    }
    if (patchFile !== undefined) {
      const patch = await context.readIfText(patchFile);
      if (patch !== undefined) written.push(...writtenIn(patchHeader(patch)));
    }
    if (written.length > 0) links.push({ to: item.id, links: written });
  }
  return { links, comments: taken, lines };
}

/**
 * The comments at an entry's own place: those on its own lines, after the block directly above,
 * which is whole-line comments with no blank line between them and the entry.
 */
function commentsAt(place: Place, comments: readonly Passage[]): Passage[] {
  const above: Passage[] = [];
  let next = place.start;
  for (const comment of comments.toReversed()) {
    if (comment.place.end >= next) continue;
    if (!comment.wholeLine || comment.place.end !== next - 1) break;
    above.unshift(comment);
    next = comment.place.start;
  }
  const own = comments.filter(
    (comment) => comment.place.start <= place.end && comment.place.end >= place.start,
  );
  return [...above, ...own];
}

/**
 * The written links of a text at an item's own place: each of its links; with none, the text
 * alone when it is a `workaround for` comment, and nothing otherwise.
 */
function writtenIn(comment: string): WrittenLink[] {
  const links = new Set(linksIn(comment).map((link) => link.written));
  if (links.size > 0) return [...links].map((link) => ({ link, comment }));
  const waits = comment.split("\n").some((line) => readWorkaroundLine(line) !== undefined);
  return waits ? [{ link: null, comment }] : [];
}

function isRenovateRule(item: Item): boolean {
  return (
    item.kind === "version-cap" &&
    item.facts.form === "update-bot-rule" &&
    item.facts.bot === "renovate"
  );
}

/** How many lines a patch file's header has: those before its first diff. */
export function patchHeaderLength(patch: string): number {
  const lines = patch.split("\n");
  const first = lines.findIndex(
    (line, index) =>
      /^(?:diff |Index: |@@ )/.test(line) ||
      (line.startsWith("--- ") && (lines[index + 1] ?? "").startsWith("+++ ")),
  );
  return first === -1 ? lines.length : first;
}

/** A patch file's header, without comment marks and indentation. */
function patchHeader(patch: string): string {
  return patch
    .split("\n")
    .slice(0, patchHeaderLength(patch))
    .map((line) => line.trim().replace(/^(?:#+|\/\/+)\s*/, ""))
    .join("\n")
    .trim();
}
