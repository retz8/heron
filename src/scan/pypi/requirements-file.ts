import type { Place } from "../item.js";

/** One meaningful line of a requirements file, its continuations joined. */
export type RequirementsLine =
  | { readonly type: "requirement"; readonly text: string; readonly place: Place }
  | {
      readonly type: "include";
      /** `-r` pulls in requirements; `-c` pulls in constraints. */
      readonly constraint: boolean;
      readonly path: string;
      readonly place: Place;
    };

const COMMENT = /(^|\s+)#.*$/;

/**
 * Reads a requirements or constraints file as pip does: a line ending in `\` goes on on the next,
 * a `#` at the start or after a space begins a comment. Requirements, and the files pulled in
 * with `-r` and `-c`, are given; `-e`, other options and blank lines are not.
 */
export function readRequirementsFile(text: string): RequirementsLine[] {
  const lines = text.split(/\r?\n/);
  const result: RequirementsLine[] = [];
  let i = 0;
  while (i < lines.length) {
    const start = i + 1;
    let joined = "";
    let line = lines[i] ?? "";
    while (line.endsWith("\\") && i + 1 < lines.length) {
      joined += line.slice(0, -1);
      i++;
      line = lines[i] ?? "";
    }
    joined += line.endsWith("\\") ? line.slice(0, -1) : line;
    const place: Place = { start, end: i + 1 };
    i++;
    const content = joined.replace(COMMENT, "").trim();
    if (content === "") continue;
    if (content.startsWith("-")) {
      const include = readInclude(content);
      if (include !== undefined) result.push({ type: "include", ...include, place });
      continue;
    }
    // Options written after a requirement, such as `--hash`, are not part of it.
    const requirement = content.split(/\s+--?[A-Za-z]/)[0]?.trim() ?? "";
    if (requirement !== "") result.push({ type: "requirement", text: requirement, place });
  }
  return result;
}

function readInclude(content: string): { constraint: boolean; path: string } | undefined {
  const match = /^(-r|--requirement|-c|--constraint)(?:\s*=\s*|\s+|(?<=^-[rc]))(\S.*)$/.exec(
    content,
  );
  if (match === null) return undefined;
  const option = match[1] ?? "";
  return {
    constraint: option === "-c" || option === "--constraint",
    path: (match[2] ?? "").trim(),
  };
}
