/** One place in the file where a workaround is written. */
export type WorkaroundSpot = {
  /** The line span of the comment, or of the doc's paragraph. */
  readonly lines: { readonly start: number; readonly end: number };
  /** The link as written; null when a `workaround for` comment has none. */
  readonly link: string | null;
  /** The whole comment, or the doc's paragraph, its markers and indentation removed. */
  readonly comment: string;
  readonly in: "comment" | "doc";
};

/** The facts of a workaround. */
export type WorkaroundFacts = {
  /** The upstream issue or pull request; null on an item keyed by its text. */
  readonly issue: { readonly owner: string; readonly repo: string; readonly number: number } | null;
  /** The text after `workaround for`; null on an item found by its link alone. */
  readonly worksAround: string | null;
  /** Every spot in the file, in order. */
  readonly spots: readonly WorkaroundSpot[];
};
