import type { JsonValue, Place } from "../item.js";

/** The signals that find a copied unit, in the order the facts list them. */
export const SIGNALS = [
  "vendor-directory-name",
  "git-subtree",
  "copy-comment",
  "git-subrepo",
  "vendir",
  "vendoring",
  "readme",
] as const;

export type CopySignal = (typeof SIGNALS)[number];

/** Where an origin is written in a file: the file and its lines. */
export interface WrittenInFile {
  readonly file: string;
  readonly lines: Place;
}

/** Where a subtree's origin is written: the commit that holds the trailers. */
export interface WrittenInCommit {
  readonly commit: string;
}

/** One origin of a copied unit, as the signal that wrote it writes it. */
export type CopyOrigin =
  | {
      /** A copy line: a copy comment in a file, or a line of a README at a directory's top. */
      readonly signal: "copy-comment" | "readme";
      /** The link as written. */
      readonly link: string;
      readonly written: WrittenInFile;
    }
  | {
      readonly signal: "git-subtree";
      /** `git-subtree-split` as written; null when the commit has none. */
      readonly split: string | null;
      /** `git-subtree-mainline` as written; null when the commit has none. */
      readonly mainline: string | null;
      readonly written: WrittenInCommit;
    }
  | {
      readonly signal: "git-subrepo";
      readonly remote: string | null;
      readonly branch: string | null;
      readonly commit: string | null;
      readonly written: WrittenInFile;
    }
  | {
      readonly signal: "vendir";
      /** The source's kind: `git`, `hg`, `http`, `image` and so on. */
      readonly kind: string;
      /** The source as written. */
      readonly source: JsonValue;
      /** The commit `vendir.lock.yml` locks the content at; null when none is written there. */
      readonly commit: string | null;
      readonly written: WrittenInFile;
    }
  | {
      readonly signal: "vendoring";
      /** The PyPI package name as written. */
      readonly package: string;
      /** The version as written; null when the line writes none. */
      readonly version: string | null;
      readonly written: WrittenInFile;
    };

/** The facts of a copied-code item. */
export interface CopiedCodeFacts {
  readonly unit: "directory" | "file";
  /** Every signal that points at the unit, in the order of {@link SIGNALS}. */
  readonly foundBy: readonly CopySignal[];
  /** Every origin written for the unit, none chosen over another. */
  readonly origins: readonly CopyOrigin[];
}
