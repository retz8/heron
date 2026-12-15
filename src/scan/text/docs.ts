import type { Passage } from "./passage.js";

const DOC = /\.(?:md|markdown|mdx|rst|adoc)$/i;

/** Whether a file is a doc, told by its extension. */
export function isDoc(file: string): boolean {
  return DOC.test(file);
}

/** A blank line, also inside a block quote. */
const BLANK = /^[\s>]*$/;

/** A heading on one line: Markdown's `#` and AsciiDoc's `=`. */
const HEADING = /^\s*(?:#{1,6}|={1,6})\s+\S/;

/** A line of one repeated mark: the line under a heading, a rule or a block's delimiter. */
const RULE = /^\s*([=\-~^"*+#_])\1{2,}\s*$/;

const LIST_ITEM = /^[\s>]*(?:[-*+]|\d{1,9}[.)]|#\.|\*{2,5}|\.{1,5})\s+\S/;

const TABLE_ROW = /^[\s>]*\|/;

/** The row under a Markdown table's head, in a table written without its outer pipes. */
const TABLE_DELIMITER = /^\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+$/;

/**
 * The paragraphs of a doc: the lines up to a blank line or a heading, with each heading, list
 * item and table row standing alone.
 */
export function paragraphsOf(text: string): Passage[] {
  const lines = text.split("\n").map((line) => line.replace(/\r$/, ""));
  const passages: Passage[] = [];
  let start: number | undefined;
  const close = (end: number) => {
    if (start !== undefined) passages.push(paragraph(lines, start, end));
    start = undefined;
  };
  let inTable = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const next = lines[i + 1] ?? "";
    if (BLANK.test(line)) {
      close(i);
      inTable = false;
    } else if (HEADING.test(line)) {
      close(i);
      passages.push(paragraph(lines, i, i + 1));
    } else if (RULE.test(line)) {
      close(i);
    } else if (start === undefined && !LIST_ITEM.test(line) && RULE.test(next)) {
      passages.push(paragraph(lines, i, i + 2));
      i++;
    } else if (inTable || TABLE_ROW.test(line) || TABLE_DELIMITER.test(next)) {
      close(i);
      passages.push(paragraph(lines, i, i + 1));
      inTable ||= TABLE_DELIMITER.test(next);
    } else if (start === undefined || LIST_ITEM.test(line)) {
      close(i);
      start = i;
    }
  }
  close(lines.length);
  return passages;
}

/** The passage of the lines from `start` up to `end`, as 0-based indexes. */
function paragraph(lines: readonly string[], start: number, end: number): Passage {
  return {
    in: "doc",
    place: { start: start + 1, end },
    lines: lines
      .slice(start, end)
      .map((line, index) => ({ text: line.trim(), line: start + index + 1 })),
    wholeLine: true,
  };
}
