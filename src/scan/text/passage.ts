import type { Place } from "../item.js";

/** One line of a passage, its comment markers and its indentation removed. */
export interface PassageLine {
  readonly text: string;
  /** The line of the file it is written on. */
  readonly line: number;
}

/** A piece of text a person wrote that stands together: one comment, or one paragraph of a doc. */
export interface Passage {
  readonly in: "comment" | "doc";
  /** The passage's line span in its file. */
  readonly place: Place;
  readonly lines: readonly PassageLine[];
  /** Whether nothing else is written on the passage's lines. */
  readonly wholeLine: boolean;
}

/** The text of a passage, without blank lines at its ends. */
export function textOf(passage: Passage): string {
  return passage.lines
    .map((line) => line.text)
    .join("\n")
    .trim();
}

/** Turns an offset in a text into its 1-based line. */
export function lineFinder(text: string): (offset: number) => number {
  const starts = [0];
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) starts.push(at + 1);
  return (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if ((starts[mid] ?? 0) <= offset) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  };
}
