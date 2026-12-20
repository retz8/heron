import { urlsIn } from "../text/links.js";
import type { CopyOrigin } from "./facts.js";

/** The opening words of a copy line, read past leading whitespace and punctuation. */
const COPY_LINE =
  /^[\s\p{P}\p{S}]*(?:copied|vendored|adapted|ported|taken|borrowed)\s+from(?![\p{L}\p{N}_])/iu;

/**
 * The copy lines of a file: each line whose text, past leading whitespace and punctuation,
 * begins with the opening words, and has a link on it or, when it has none, on the next line.
 * Each link is one origin, in file order.
 */
export function copyLines(
  file: string,
  text: string,
  signal: "copy-comment" | "readme" = "copy-comment",
): CopyOrigin[] {
  const lines = text.split("\n");
  const origins: CopyOrigin[] = [];
  for (const [index, line] of lines.entries()) {
    if (!COPY_LINE.test(line)) continue;
    let links = urlsIn(line);
    let end = index + 1;
    if (links.length === 0 && index + 1 < lines.length) {
      links = urlsIn(lines[index + 1] ?? "");
      end = index + 2;
    }
    for (const link of links) {
      origins.push({
        signal,
        link,
        written: { file, lines: { start: index + 1, end } },
      });
    }
  }
  return origins;
}
