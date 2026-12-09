/** A PEP 508 requirement, read into its parts. */
export interface Requirement {
  /** The name as written. */
  readonly name: string;
  /** Everything after the name, as written: extras, specifier or direct reference, marker. */
  readonly rest: string;
  /** The version specifier as written, without parentheses; `""` when there is none. */
  readonly specifier: string;
  /** Whether the requirement is a direct reference, `name @ <url>`. */
  readonly direct: boolean;
}

const NAME = /^\s*([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)/;

/** Reads a PEP 508 requirement; undefined when the text is not one. */
export function parseRequirement(text: string): Requirement | undefined {
  const match = NAME.exec(text);
  if (match === null) return undefined;
  const name = match[1] ?? "";
  const rest = text.slice(match[0].length).trim();
  let after = rest;
  if (after.startsWith("[")) {
    const close = after.indexOf("]");
    if (close === -1) return undefined;
    after = after.slice(close + 1).trim();
  }
  if (after.startsWith("@")) return { name, rest, specifier: "", direct: true };
  const semicolon = after.indexOf(";");
  let specifier = (semicolon === -1 ? after : after.slice(0, semicolon)).trim();
  if (specifier.startsWith("(")) {
    if (!specifier.endsWith(")")) return undefined;
    specifier = specifier.slice(1, -1).trim();
  }
  if (specifier !== "" && !/^(~=|===|==|!=|<=|>=|<|>)/.test(specifier)) return undefined;
  return { name, rest, specifier, direct: false };
}

/** A package name as PyPI compares it: lowercase, every run of `-`, `_` and `.` one `-`. */
export function normalizeName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[-_.]+/g, "-");
}
