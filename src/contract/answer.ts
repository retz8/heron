/**
 * The contract's version: one integer, starting at 1. Removing or changing a field of the answer
 * form, or of the scan's output the material carries, moves it; adding to either keeps it. The
 * wording of the instructions is not part of it.
 */
export const CONTRACT_VERSION = 1;

/** The line span of an item's code, 1-based and inclusive, in the file at the material's commit. */
export interface AnswerPlace {
  readonly start: number;
  readonly end: number;
}

/** An issue or a pull request on GitHub, and where the checkout writes it. */
export interface AnswerLink {
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
  /** The file and the line, 1-based, the checkout writes the link on. */
  readonly written: { readonly file: string; readonly line: number };
}

/** A repository on GitHub and a path in it, a file or a directory; `""` for its root. */
export interface AnswerOrigin {
  readonly owner: string;
  readonly repo: string;
  readonly path: string;
}

/** A workaround with no trace. */
export interface WorkaroundEntry {
  readonly type: "workaround";
  readonly file: string;
  readonly place: AnswerPlace;
  /** The `<what>` of `workaround for <what>`: one non-empty line. */
  readonly what: string;
  /** Null when the checkout writes no link for it. */
  readonly link: AnswerLink | null;
  /** What in the code shows the tie to an upstream: one non-empty line. */
  readonly why: string;
}

/** Copied code with no trace. */
export interface CopiedCodeEntry {
  readonly type: "copied-code";
  readonly file: string;
  /** Null when the copy is the whole file, or a whole directory. */
  readonly place: AnswerPlace | null;
  readonly origin: AnswerOrigin;
  readonly why: string;
}

/** The origin of a copy the scan finds with no written origin. */
export interface OriginEntry {
  readonly type: "origin";
  /** The scan item's `id`. */
  readonly id: string;
  readonly origin: AnswerOrigin;
  readonly why: string;
}

export type AnswerEntry = WorkaroundEntry | CopiedCodeEntry | OriginEntry;

/** What the agent returns. */
export interface Answer {
  /** The contract's version, copied from the material. */
  readonly version: number;
  /** The commit, copied from the material. */
  readonly commit: string;
  readonly entries: readonly AnswerEntry[];
}

/** One non-empty line. */
const LINE = {
  type: "string",
  pattern: "^[^\\r\\n]*\\S[^\\r\\n]*$",
} as const;

/** A path from the repo's root. */
const REPO_PATH = {
  type: "string",
  pattern: "^[^\\r\\n]+$",
  description: "A path from the repository's root, as the scan's result writes paths.",
} as const;

const LINE_NUMBER = { type: "integer", minimum: 1 } as const;

const PLACE = {
  type: "object",
  description:
    "The line span of the item's code, 1-based and inclusive, in the file at the material's commit. The trace goes on its own line directly above the first line.",
  properties: { start: LINE_NUMBER, end: LINE_NUMBER },
  required: ["start", "end"],
  additionalProperties: false,
} as const;

const OWNER = { type: "string", pattern: "^[A-Za-z0-9_.-]+$" } as const;
const REPO = { type: "string", pattern: "^[A-Za-z0-9_.-]+$" } as const;

const WHY = {
  ...LINE,
  description:
    "What in the code shows the item's tie to an upstream, in one line. It goes in the pull request's description, never in the code.",
} as const;

const ORIGIN = {
  type: "object",
  description:
    "A repository on GitHub and the path in it the code was copied from, a file or a directory.",
  properties: {
    owner: OWNER,
    repo: REPO,
    path: {
      type: "string",
      pattern: "^[^\\r\\n]*$",
      description: "The path in the repository; empty for the repository's root.",
    },
  },
  required: ["owner", "repo", "path"],
  additionalProperties: false,
} as const;

/** The answer form, as a JSON schema. */
export const ANSWER_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "Heron's answer",
  type: "object",
  properties: {
    version: {
      const: CONTRACT_VERSION,
      description: "The contract's version, copied from the material.",
    },
    commit: {
      type: "string",
      pattern: "^[0-9a-f]{40}(?:[0-9a-f]{24})?$",
      description: "The commit, copied from the material.",
    },
    entries: {
      type: "array",
      items: {
        anyOf: [
          { $ref: "#/$defs/workaround" },
          { $ref: "#/$defs/copied-code" },
          { $ref: "#/$defs/origin" },
        ],
      },
    },
  },
  required: ["version", "commit", "entries"],
  additionalProperties: false,
  $defs: {
    workaround: {
      type: "object",
      description: "A workaround with no trace.",
      properties: {
        type: { const: "workaround" },
        file: REPO_PATH,
        place: PLACE,
        what: {
          ...LINE,
          description: "The <what> of the trace `workaround for <what>`, in one line.",
        },
        link: {
          description:
            "The upstream issue or pull request the checkout writes for this workaround, and the file and line it is written on; null when the checkout writes none.",
          anyOf: [
            {
              type: "object",
              properties: {
                owner: OWNER,
                repo: REPO,
                number: LINE_NUMBER,
                written: {
                  type: "object",
                  properties: { file: REPO_PATH, line: LINE_NUMBER },
                  required: ["file", "line"],
                  additionalProperties: false,
                },
              },
              required: ["owner", "repo", "number", "written"],
              additionalProperties: false,
            },
            { type: "null" },
          ],
        },
        why: WHY,
      },
      required: ["type", "file", "place", "what", "link", "why"],
      additionalProperties: false,
    },
    "copied-code": {
      type: "object",
      description: "Copied code with no trace.",
      properties: {
        type: { const: "copied-code" },
        file: REPO_PATH,
        place: {
          description: "Null when the copy is the whole file, or when `file` is a directory.",
          anyOf: [PLACE, { type: "null" }],
        },
        origin: ORIGIN,
        why: WHY,
      },
      required: ["type", "file", "place", "origin", "why"],
      additionalProperties: false,
    },
    origin: {
      type: "object",
      description: "The origin of a copy the scan finds with no written origin.",
      properties: {
        type: { const: "origin" },
        id: { type: "string", description: "The scan item's `id`." },
        origin: ORIGIN,
        why: WHY,
      },
      required: ["type", "id", "origin", "why"],
      additionalProperties: false,
    },
  },
} as const;
