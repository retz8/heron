import { parser as pythonParser } from "@lezer/python";
import { Lexer as YamlLexer } from "yaml";
import { lineFinder, type Passage, type PassageLine } from "./passage.js";
import { CSS, JAVASCRIPT, type StringForm, type Syntax, type TokenSyntax } from "./syntax.js";

/** One comment as it is written: its offsets, and how long its opening and closing marks are. */
interface Token {
  readonly from: number;
  readonly to: number;
  readonly open: number;
  readonly close: number;
  readonly type: "line" | "block";
}

/**
 * The comments of a file, in order: a run of adjacent whole-line comments is one, and so is a
 * block comment, and a trailing comment.
 */
export function commentsOf(text: string, syntax: Syntax): Passage[] {
  const tokens = tokensOf(text, syntax);
  const lineAt = lineFinder(text);
  const passages: Passage[] = [];
  let run: { end: number; lines: PassageLine[] } | undefined;
  const closeRun = () => {
    const first = run?.lines[0];
    if (run !== undefined && first !== undefined) {
      const place = { start: first.line, end: run.end };
      passages.push({ in: "comment", place, lines: run.lines, wholeLine: true });
    }
    run = undefined;
  };
  for (const token of tokens) {
    const start = lineAt(token.from);
    const wholeLine = isAlone(text, token);
    if (token.type === "line" && wholeLine) {
      if (run !== undefined && run.end !== start - 1) closeRun();
      run ??= { end: start, lines: [] };
      run.lines.push({ text: lineText(text, token), line: start });
      run.end = start;
      continue;
    }
    closeRun();
    const lines =
      token.type === "line"
        ? [{ text: lineText(text, token), line: start }]
        : blockLines(text, token, start);
    const end = lineAt(Math.max(token.to - 1, token.from));
    passages.push({ in: "comment", place: { start, end }, lines, wholeLine });
  }
  closeRun();
  return passages;
}

/** Whether nothing but spaces stands before a comment on its first line and after it on its last. */
function isAlone(text: string, token: Token): boolean {
  const lineStart = text.lastIndexOf("\n", token.from - 1) + 1;
  const newline = text.indexOf("\n", token.to);
  const lineEnd = newline === -1 ? text.length : newline;
  const before = token.from === 0 ? "" : text.slice(lineStart, token.from);
  return before.trim() === "" && text.slice(token.to, lineEnd).trim() === "";
}

/** A line comment's text: its marker, also written many times over, and its indentation removed. */
function lineText(text: string, token: Token): string {
  const marker = text[token.from + token.open - 1] ?? "";
  let from = token.from + token.open;
  while (from < token.to && text[from] === marker) from++;
  if (text[from] === "!") from++;
  return text.slice(from, token.to).trim();
}

/** A block comment's lines, without the `*` that starts each line of one written in that style. */
function blockLines(text: string, token: Token, start: number): PassageLine[] {
  const lines = text
    .slice(token.from + token.open, token.to - token.close)
    .split("\n")
    .map((line) => line.trim());
  if (text.startsWith("/*", token.from)) {
    const starred = lines.slice(1).every((line) => line === "" || line.startsWith("*"));
    for (const [index, line] of lines.entries()) {
      let clean = line;
      if (index === lines.length - 1) clean = clean.replace(/\*+$/, "");
      if (index === 0) clean = clean.replace(/^[*!]+/, "");
      else if (starred) clean = clean.replace(/^\*+/, "");
      lines[index] = clean.trim();
    }
  }
  return lines.map((line, index) => ({ text: line, line: start + index }));
}

/** A stretch of a text by its offsets, `to` excluded. */
export interface Range {
  readonly from: number;
  readonly to: number;
}

/**
 * Whether a line, 1-based, begins inside a comment or a string: one that opens on an earlier line
 * and goes on past the line's start.
 */
export function beginsInside(text: string, syntax: Syntax, line: number): boolean {
  const start = lineStart(text, line);
  if (start === undefined) return false;
  const strings: Range[] = [];
  const tokens = tokensOf(text, syntax, strings);
  return [...tokens, ...strings].some((range) => range.from < start && start < range.to);
}

/**
 * The family of tokens a trace is written in at the start of a line, 1-based: the file's own, or
 * for markup, that of the script or style the line sits in. Undefined for a format read by its
 * own parser, outside markup's scripts and styles.
 */
export function tokensAt(text: string, syntax: Syntax, line: number): TokenSyntax | undefined {
  if (syntax.type === "tokens") return syntax;
  if (syntax.type !== "markup") return undefined;
  const start = lineStart(text, line) ?? text.length;
  for (const match of text.matchAll(MARKUP_PART)) {
    const [whole, comment, , opening, element, body, fence, front] = match;
    if (comment !== undefined) continue;
    const from = match.index + (opening ?? fence ?? "").length;
    const to = from + (body ?? front ?? "").length;
    if (from <= start && start <= to && start < match.index + whole.length) {
      return element?.toLowerCase() === "style" ? CSS : JAVASCRIPT;
    }
  }
  return undefined;
}

/** The offset a line, 1-based, starts at; undefined past the text's end. */
function lineStart(text: string, line: number): number | undefined {
  let at = 0;
  for (let n = 1; n < line; n++) {
    const newline = text.indexOf("\n", at);
    if (newline === -1) return undefined;
    at = newline + 1;
  }
  return at;
}

/** The comments of a text; the stretches its strings take are added to `strings` when given. */
function tokensOf(text: string, syntax: Syntax, strings?: Range[]): Token[] {
  switch (syntax.type) {
    case "python":
      return pythonTokens(text, strings);
    case "yaml":
      return yamlTokens(text, strings);
    case "markup":
      return markupTokens(text, strings);
    default:
      return scanTokens(text, syntax, strings);
  }
}

/**
 * Python's comments, and its docstrings: a triple-quoted string that stands as a statement of
 * its own.
 */
function pythonTokens(text: string, strings?: Range[]): Token[] {
  const tokens: Token[] = [];
  pythonParser.parse(text).iterate({
    enter: (node) => {
      if (node.name === "String" || node.name === "FormatString") {
        strings?.push({ from: node.from, to: node.to });
      }
      if (node.name === "Comment") {
        tokens.push({ from: node.from, to: node.to, open: 1, close: 0, type: "line" });
        return;
      }
      if (node.name !== "ExpressionStatement") return;
      const only = node.node.firstChild;
      if (only === null || only.nextSibling !== null) return;
      if (only.name !== "String" && only.name !== "FormatString") return;
      const source = text.slice(only.from, only.to);
      const quotes = /^[a-z]*("""|''')/i.exec(source);
      if (quotes === null) return;
      const open = quotes[0].length;
      const closed = source.length >= open + 3 && source.endsWith(quotes[1] ?? "");
      tokens.push({ from: only.from, to: only.to, open, close: closed ? 3 : 0, type: "block" });
    },
  });
  return tokens;
}

/** YAML's comments, by its lexer, which tells a `#` inside a scalar from a comment. */
function yamlTokens(text: string, strings?: Range[]): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  let scalar = false;
  /** Where the header of a block scalar, `|` or `>`, stands, while its body is still to come. */
  let header: number | undefined;
  for (const lexeme of new YamlLexer().lex(text)) {
    // The lexer puts control marks, which are not in the text, between the pieces of it.
    if (!text.startsWith(lexeme, at)) {
      scalar = lexeme === "\x1f";
      continue;
    }
    const to = at + lexeme.length;
    // A quoted scalar comes with no control mark before it.
    if (scalar || /^["']/.test(lexeme)) {
      strings?.push({ from: header ?? at, to });
      header = undefined;
    } else if (lexeme.startsWith("#")) {
      tokens.push({ from: at, to, open: 1, close: 0, type: "line" });
    } else if (/^[|>]/.test(lexeme)) {
      header = at;
    }
    scalar = false;
    at = to;
  }
  return tokens;
}

const MARKUP_PART =
  /<!--([\s\S]*?)(-->|$)|(<(script|style)\b[^>]*>)([\s\S]*?)<\/\4\s*>|(^---\r?\n)([\s\S]*?)\r?\n---/gi;

/**
 * Markup's comments, with those of its scripts and styles and of the script an Astro file opens
 * with.
 */
function markupTokens(text: string, strings?: Range[]): Token[] {
  const tokens: Token[] = [];
  for (const match of text.matchAll(MARKUP_PART)) {
    const [whole, comment, close = "", opening, element, body, fence, front] = match;
    if (comment !== undefined) {
      const to = match.index + whole.length;
      tokens.push({ from: match.index, to, open: 4, close: close.length, type: "block" });
      continue;
    }
    const inner = body ?? front ?? "";
    const offset = match.index + (opening ?? fence ?? "").length;
    const syntax = element?.toLowerCase() === "style" ? CSS : JAVASCRIPT;
    const innerStrings: Range[] = [];
    for (const token of scanTokens(inner, syntax, innerStrings)) {
      tokens.push({ ...token, from: token.from + offset, to: token.to + offset });
    }
    for (const range of innerStrings) {
      strings?.push({ from: range.from + offset, to: range.to + offset });
    }
  }
  return tokens;
}

/** What an opening mark found in the text begins. */
type Opening =
  | { readonly type: "line"; readonly at: "anywhere" | "space" | "line-start" }
  | { readonly type: "block"; readonly close: string }
  | { readonly type: "string"; readonly form: StringForm }
  | { readonly type: "char" | "regex" | "heredoc" | "newline" | "brace" | "backslash" };

/** A syntax's opening marks, and the expression that finds the next one; built once each. */
const scanners = new WeakMap<TokenSyntax, { next: RegExp; openings: Map<string, Opening> }>();

function scannerOf(syntax: TokenSyntax) {
  let scanner = scanners.get(syntax);
  if (scanner !== undefined) return scanner;
  const openings = new Map<string, Opening>();
  for (const [open, close] of syntax.block ?? []) openings.set(open, { type: "block", close });
  for (const mark of syntax.line ?? []) openings.set(mark, { type: "line", at: "anywhere" });
  for (const mark of syntax.spacedLine ?? []) openings.set(mark, { type: "line", at: "space" });
  for (const mark of syntax.startLine ?? []) openings.set(mark, { type: "line", at: "line-start" });
  for (const form of syntax.strings ?? []) openings.set(form.open, { type: "string", form });
  if (syntax.strings?.some((form) => form.holes === true)) {
    openings.set("{", { type: "brace" });
    openings.set("}", { type: "brace" });
  }
  if (syntax.char === true) openings.set("'", { type: "char" });
  if (syntax.regex === true) openings.set("/", { type: "regex" });
  if (syntax.shell === true) {
    openings.set("<<", { type: "heredoc" });
    openings.set("\n", { type: "newline" });
    openings.set("\\", { type: "backslash" });
  }
  const marks = [...openings.keys()].sort((a, b) => b.length - a.length);
  const next = new RegExp(
    marks.map((m) => m.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")).join("|"),
    "g",
  );
  scanner = { next, openings };
  scanners.set(syntax, scanner);
  return scanner;
}

const HEREDOC = /<<[-~]?[ \t]*(?:"([A-Za-z_]\w*)"|'([A-Za-z_]\w*)'|\\?([A-Za-z_]\w*))/y;
const CHAR = /'(?:\\[^\n]{1,10}?|[^\\'\n])'/y;
const REGEX = /\/(?![/*])(?:\\[^\n]|\[(?:\\[^\n]|[^\]\\\n])*\]|[^/\\[\n])+\//y;

/** The comments of a text in a family of tokens, its strings skipped. */
function scanTokens(text: string, syntax: TokenSyntax, strings?: Range[]): Token[] {
  const { next, openings } = scannerOf(syntax);
  const tokens: Token[] = [];
  /** For each template string being read, how many braces its current hole has open. */
  const holes: { form: StringForm; depth: number }[] = [];
  let heredocs: string[] = [];
  let at = 0;

  /** Moves past a string; a hole in it leaves the string open and goes on as code. */
  const skipString = (form: StringForm, from: number): number => {
    for (let i = from; i < text.length; i++) {
      const char = text[i];
      if (form.escapes && char === "\\") i++;
      else if (text.startsWith(form.close, i)) return i + form.close.length;
      else if (char === "\n" && !form.multiline) return i;
      else if (form.holes === true && char === "$" && text[i + 1] === "{") {
        holes.push({ form, depth: 0 });
        return i + 2;
      }
    }
    return text.length;
  };

  while (at < text.length) {
    next.lastIndex = at;
    const match = next.exec(text);
    if (match === null) break;
    const mark = match[0];
    const from = match.index;
    const opening = openings.get(mark);
    at = from + mark.length;
    switch (opening?.type) {
      case "line": {
        if (!standsAt(text, from, opening.at)) break;
        const newline = text.indexOf("\n", from);
        const to = newline === -1 ? text.length : newline;
        tokens.push({ from, to, open: mark.length, close: 0, type: "line" });
        at = to;
        break;
      }
      case "block": {
        const end = blockEnd(text, at, mark, opening.close, syntax.nested === true);
        // A mark that begins with a line's end, such as Ruby's `=begin`, starts after it.
        const lead = mark.startsWith("\n") ? 1 : 0;
        const close = end.closed ? opening.close.length : 0;
        tokens.push({
          from: from + lead,
          to: end.at,
          open: mark.length - lead,
          close,
          type: "block",
        });
        at = end.at;
        break;
      }
      case "string":
        at = skipString(opening.form, at);
        strings?.push({ from, to: at });
        break;
      case "char":
        at = stickyEnd(CHAR, text, from) ?? at;
        break;
      case "regex":
        if (mayStartRegex(text, from)) at = stickyEnd(REGEX, text, from) ?? at;
        break;
      case "brace": {
        const hole = holes.at(-1);
        if (hole === undefined) break;
        if (mark === "{") hole.depth++;
        else if (hole.depth > 0) hole.depth--;
        else {
          holes.pop();
          const resumed = at;
          at = skipString(hole.form, at);
          strings?.push({ from: resumed, to: at });
        }
        break;
      }
      case "heredoc": {
        HEREDOC.lastIndex = from;
        const read = HEREDOC.exec(text);
        if (read === null) {
          while (text[at] === "<") at++;
          break;
        }
        heredocs.push(read[1] ?? read[2] ?? read[3] ?? "");
        at = from + read[0].length;
        break;
      }
      case "newline":
        for (const word of heredocs) {
          const body = at;
          at = heredocEnd(text, at, word);
          strings?.push({ from: body - 1, to: at });
        }
        heredocs = [];
        break;
      case "backslash":
        at++;
        break;
      default:
    }
  }
  return tokens;
}

function standsAt(text: string, from: number, where: "anywhere" | "space" | "line-start"): boolean {
  if (where === "anywhere" || from === 0) return true;
  if (where === "space") return /[\s;(]/.test(text[from - 1] ?? "");
  return text.slice(text.lastIndexOf("\n", from - 1) + 1, from).trim() === "";
}

function blockEnd(
  text: string,
  from: number,
  open: string,
  close: string,
  nested: boolean,
): { at: number; closed: boolean } {
  let depth = 1;
  let at = from;
  for (;;) {
    const end = text.indexOf(close, at);
    if (end === -1) return { at: text.length, closed: false };
    const inner = nested ? text.indexOf(open, at) : -1;
    if (inner !== -1 && inner < end) {
      depth++;
      at = inner + open.length;
      continue;
    }
    at = end + close.length;
    if (--depth === 0) return { at, closed: true };
  }
}

function stickyEnd(expression: RegExp, text: string, from: number): number | undefined {
  expression.lastIndex = from;
  const match = expression.exec(text);
  return match === null ? undefined : from + match[0].length;
}

/** Whether a `/` begins a regular expression and not a division, told by what stands before it. */
function mayStartRegex(text: string, from: number): boolean {
  const before = text.slice(Math.max(0, from - 40), from).trimEnd();
  if (before === "") return true;
  if (/[(,=:[!&|?{;+\-*%~^>]$/.test(before)) return true;
  return /(?:^|[^\w$.])(?:return|typeof|case|in|of|do|else|void|delete|throw|await|yield)$/.test(
    before,
  );
}

/** Where a heredoc's body ends; where it starts, when its closing word is never written. */
function heredocEnd(text: string, from: number, word: string): number {
  const closing = new RegExp(`^[ \\t]*${word}[ \\t]*\\r?$`, "gm");
  closing.lastIndex = from;
  const match = closing.exec(text);
  return match === null ? from : match.index + match[0].length;
}
