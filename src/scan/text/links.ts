/** An issue or a pull request on GitHub, as a link names it. */
export interface Issue {
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
}

/** A link written in a text. */
export interface Link {
  /** The link as written, without the punctuation after it. */
  readonly written: string;
  readonly form: "url" | "shorthand";
  /** The issue or pull request it names; null when it names neither. */
  readonly issue: Issue | null;
}

/** An `http` or `https` URL; a Markdown link's text, `[url](url)`, ends at its bracket. */
const URL = /https?:\/\/(?:(?!\]\()[^\s<>"'`])+/giu;

const ISSUE_URL =
  /^https?:\/\/(?:www\.)?github\.com\/([\w-]+)\/([\w.-]+)\/(?:issues|pull)\/([1-9]\d*)(?![\p{L}\p{N}_])[^[\](){}|\\]*/iu;

/** `owner/repo#123`, not the end of a longer path or of a scoped name. */
const SHORTHAND =
  /(?<![\w./@#:~%&=+-])([a-z\d][\w-]{0,38})\/([\w.-]{1,100})#([1-9]\d*)(?![\p{L}\p{N}_])/giu;

/** Closing brackets dropped from a link's end when the link does not open them. */
const CLOSERS: Readonly<Record<string, string>> = { ")": "(", "]": "[", "}": "{" };

/** Punctuation that ends a sentence or a clause after a link, not part of it. */
const TRAILING = new Set([".", ",", ";", ":", "!", "?", "*", "'", '"']);

/** Every `http` or `https` link in a text, as written, without the punctuation after it. */
export function urlsIn(text: string): string[] {
  return urlMatches(text).map(({ url }) => url);
}

/** Every URL and every `owner/repo#123` in a text, in order. */
export function linksIn(text: string): Link[] {
  const links: { at: number; link: Link }[] = [];
  let rest = text;
  for (const { at, raw, url } of urlMatches(text)) {
    const match = ISSUE_URL.exec(url);
    const link: Link =
      match === null
        ? { written: url, form: "url", issue: null }
        : { written: match[0], form: "url", issue: issueOf(match) };
    links.push({ at, link });
    rest = rest.slice(0, at) + " ".repeat(raw.length) + rest.slice(at + raw.length);
  }
  for (const match of rest.matchAll(SHORTHAND)) {
    const link: Link = { written: match[0], form: "shorthand", issue: issueOf(match) };
    links.push({ at: match.index, link });
  }
  return links.sort((a, b) => a.at - b.at).map(({ link }) => link);
}

function issueOf(match: RegExpExecArray): Issue {
  return { owner: match[1] ?? "", repo: match[2] ?? "", number: Number(match[3]) };
}

function urlMatches(text: string): { at: number; raw: string; url: string }[] {
  const found: { at: number; raw: string; url: string }[] = [];
  for (const match of text.matchAll(URL)) {
    const url = trimEnd(match[0]);
    if (/^https?:\/\/[^/?#]/iu.test(url)) found.push({ at: match.index, raw: match[0], url });
  }
  return found;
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
