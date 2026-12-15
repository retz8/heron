/** The opening words of a `workaround for` line, read past leading whitespace and punctuation. */
const WORKAROUND_LINE = /^([\s\p{P}\p{S}]*)(workaround\s+for(?![\p{L}\p{N}_])[\s:]*(.*))$/iu;

/** The marks that close a comment written on one line. */
const CLOSING_MARK = /\s*(?:\*+\/|--\]\]|-->|#>|-\})$/;

/** A `workaround for` line. */
export interface WorkaroundLine {
  /** What stands before the opening words: the marks and the indentation of the line. */
  readonly lead: string;
  /** The line from its opening words on. */
  readonly text: string;
  /** The text after `workaround for`; empty when the line has none. */
  readonly after: string;
}

/** Reads a line as a `workaround for` line; undefined when it is not one. */
export function readWorkaroundLine(line: string): WorkaroundLine | undefined {
  const match = WORKAROUND_LINE.exec(line.trimEnd());
  if (match === null) return undefined;
  const [, lead = "", text = "", after = ""] = match;
  return { lead, text, after };
}

/** Reads a line of a file whose comments are not known, without the mark that closes it. */
export function readRawWorkaroundLine(line: string): WorkaroundLine | undefined {
  const lead = readWorkaroundLine(line)?.lead;
  if (lead === undefined) return undefined;
  let text = line.trimEnd().replace(CLOSING_MARK, "");
  const quote = lead.at(-1) ?? "";
  if (/["'`]/.test(quote) && text.lastIndexOf(quote) >= lead.length) {
    text = text.slice(0, text.lastIndexOf(quote));
  }
  return readWorkaroundLine(text);
}
