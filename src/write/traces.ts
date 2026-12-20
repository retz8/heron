import { beginsInside, tokensAt } from "../scan/text/comments.js";
import type { Syntax } from "../scan/text/syntax.js";

/** How a trace is written as a comment on its own line: a line marker, or a block's two marks. */
export interface CommentForm {
  readonly open: string;
  /** Empty for a line comment. */
  readonly close: string;
}

/**
 * The comment a trace is written in at the start of a line, 1-based: the family's line marker,
 * or its block marks on one line when it has none.
 */
export function commentForm(text: string, syntax: Syntax, line: number): CommentForm {
  if (syntax.type === "python" || syntax.type === "yaml") return { open: "#", close: "" };
  const tokens = tokensAt(text, syntax, line);
  if (tokens === undefined) return { open: "<!--", close: "-->" };
  const marker = tokens.line?.[0] ?? tokens.spacedLine?.[0] ?? tokens.startLine?.[0];
  if (marker !== undefined) return { open: marker, close: "" };
  const [open = "/*", close = "*/"] = tokens.block?.[0] ?? [];
  return { open, close };
}

/** Why a trace cannot go above a line, 1-based, of a text; undefined when it can. */
export function unwritableAt(text: string, syntax: Syntax, line: number): string | undefined {
  if (beginsInside(text, syntax, line)) {
    return `line ${line} begins inside a string or a comment`;
  }
  return undefined;
}

/** Why a trace's text cannot be written in a comment form; undefined when it can. */
export function unwritableText(trace: string, form: CommentForm): string | undefined {
  if (form.close !== "" && trace.includes(form.close)) {
    return `the trace's text holds ${form.close}, which closes the file's comments`;
  }
  return undefined;
}

/** A coding declaration, as PEP 263 reads it on a Python file's first or second line. */
const CODING = /^[ \t\f]*#.*?coding[:=][ \t]*[-_.a-zA-Z0-9]+/;

/**
 * The line, 1-based, a whole-file copy's trace goes above: the first, or the one after a shebang,
 * a Python encoding line or an XML declaration.
 */
export function topLine(text: string, syntax: Syntax): number {
  const lines = text.split("\n", 3).map((line) => line.replace(/\r$/, ""));
  const [first = "", second = ""] = lines;
  let after = 0;
  if (first.startsWith("#!")) after = 1;
  if (/^<\?xml\b/.test(first)) after = 1;
  if (syntax.type === "python") {
    if (CODING.test(first)) after = 1;
    else if (first.startsWith("#") && CODING.test(second)) after = 2;
  }
  return after + 1;
}

/** A line's indentation. */
export function indentOf(text: string, line: number): string {
  const lines = text.split("\n");
  return /^[ \t]*/.exec(lines[line - 1] ?? "")?.[0] ?? "";
}

/** One trace to insert: the line, at the material's commit, it goes directly above. */
export interface Insertion {
  readonly above: number;
  readonly indent: string;
  readonly form: CommentForm;
  readonly text: string;
}

const BOM = [0xef, 0xbb, 0xbf] as const;

/**
 * The file with its traces inserted, each on its own line, in the order given for one line, and
 * the line each lands on. The file's own line ending and a leading byte order mark are kept.
 */
export function insertTraces(
  bytes: Uint8Array,
  insertions: readonly Insertion[],
): { content: Uint8Array; lines: number[] } {
  const bom = BOM.every((byte, index) => bytes[index] === byte);
  const text = new TextDecoder("utf-8").decode(bom ? bytes.subarray(3) : bytes);
  const newline = text.indexOf("\n");
  const carriage = newline > 0 && text[newline - 1] === "\r" ? "\r" : "";
  const lines = text.split("\n");
  const order = insertions
    .map((insertion, index) => ({ insertion, index }))
    .sort((a, b) => a.insertion.above - b.insertion.above || a.index - b.index);
  const out: string[] = [];
  const landed: number[] = new Array(insertions.length).fill(0);
  let next = 0;
  const insertUpTo = (line: number) => {
    for (; next < order.length && (order[next]?.insertion.above ?? 0) <= line; next++) {
      const at = order[next];
      if (at === undefined) continue;
      const { indent, form, text: trace } = at.insertion;
      const closing = form.close === "" ? "" : ` ${form.close}`;
      out.push(`${indent}${form.open} ${trace}${closing}${carriage}`);
      landed[at.index] = out.length;
    }
  };
  for (const [index, line] of lines.entries()) {
    insertUpTo(index + 1);
    out.push(line);
  }
  // A line past the text's end, after a shebang that ends the file with no line ending.
  insertUpTo(Number.POSITIVE_INFINITY);
  const written = new TextEncoder().encode(out.join("\n"));
  const content = bom ? new Uint8Array([...BOM, ...written]) : written;
  return { content, lines: landed };
}

/**
 * A README with a trace at its end, as its own paragraph: after a blank line unless the file
 * already ends with one, with the file's own line ending, a leading byte order mark kept, and
 * ending with a line ending. With no README, the file holds the trace alone. Gives the line the
 * trace lands on.
 */
export function appendTrace(
  bytes: Uint8Array | undefined,
  trace: string,
): { content: Uint8Array; line: number } {
  if (bytes === undefined) {
    return { content: new TextEncoder().encode(`${trace}\n`), line: 1 };
  }
  const bom = BOM.every((byte, index) => bytes[index] === byte);
  const text = new TextDecoder("utf-8").decode(bom ? bytes.subarray(3) : bytes);
  const newline = text.indexOf("\n");
  const ending = newline > 0 && text[newline - 1] === "\r" ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  // A text that ends with a line ending splits into a last empty part.
  if (lines.at(-1) === "") lines.pop();
  let head = text;
  if (text !== "" && !/\r?\n$/.test(text)) head += ending;
  if (lines.length > 0 && lines.at(-1)?.trim() !== "") {
    head += ending;
    lines.push("");
  }
  const written = new TextEncoder().encode(`${head}${trace}${ending}`);
  const content = bom ? new Uint8Array([...BOM, ...written]) : written;
  return { content, line: lines.length + 1 };
}
