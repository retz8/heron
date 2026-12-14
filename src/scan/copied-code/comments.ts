import type { CopyOrigin } from "./facts.js";

/** The opening words of a copy line, read past leading whitespace and punctuation. */
const COPY_LINE =
  /^[\s\p{P}\p{S}]*(?:copied|vendored|adapted|ported|taken|borrowed)\s+from(?![\p{L}\p{N}_])/iu;

const URL = /https?:\/\/[^\s<>"'`]+/giu;

/** Closing brackets dropped from a link's end when the link does not open them. */
const CLOSERS: Readonly<Record<string, string>> = { ")": "(", "]": "[", "}": "{" };

/** Punctuation that ends a sentence or a clause after a link, not part of it. */
const TRAILING = new Set([".", ",", ";", ":", "!", "?", "*", "'", '"']);

/**
 * The copy lines of a file: each line whose text, past leading whitespace and punctuation,
 * begins with the opening words, and has a link on it or, when it has none, on the next line.
 * Each link is one origin, in file order.
 */
export function copyLines(file: string, text: string): CopyOrigin[] {
  const lines = text.split("\n");
  const origins: CopyOrigin[] = [];
  for (const [index, line] of lines.entries()) {
    if (!COPY_LINE.test(line)) continue;
    let links = linksIn(line);
    let end = index + 1;
    if (links.length === 0 && index + 1 < lines.length) {
      links = linksIn(lines[index + 1] ?? "");
      end = index + 2;
    }
    for (const link of links) {
      origins.push({
        signal: "copy-comment",
        link,
        written: { file, lines: { start: index + 1, end } },
      });
    }
  }
  return origins;
}

/** Every `http` or `https` link on a line, as written, without the punctuation after it. */
export function linksIn(line: string): string[] {
  const links: string[] = [];
  for (const match of line.matchAll(URL)) {
    const link = trimEnd(match[0]);
    if (/^https?:\/\/[^/?#]/iu.test(link)) links.push(link);
  }
  return links;
}

function trimEnd(link: string): string {
  let end = link.length;
  for (;;) {
    const last = link[end - 1] ?? "";
    if (TRAILING.has(last)) {
      end--;
      continue;
    }
    const opener = CLOSERS[last];
    if (
      opener !== undefined &&
      count(link.slice(0, end), opener) < count(link.slice(0, end), last)
    ) {
      end--;
      continue;
    }
    return link.slice(0, end);
  }
}

function count(text: string, char: string): number {
  return text.split(char).length - 1;
}
