/** A dependency's value read for its registry range. */
export type Specifier =
  /** A registry range, or the range inside an `npm:` alias, with the package it is for. */
  | { readonly type: "range"; readonly package: string; readonly range: string }
  /** A Yarn `patch:` value: a patch, never a cap. */
  | { readonly type: "patch" }
  /** Anything that names no registry range: a workspace, a path, git, a URL, a catalog, a tag. */
  | { readonly type: "other" };

/** Reads a dependency's value. `name` is the dependency's own name. */
export function readSpecifier(name: string, value: string): Specifier {
  const text = value.trim();
  if (text.startsWith("patch:")) return { type: "patch" };
  if (text.startsWith("npm:")) {
    const { name: target, rest } = splitName(text.slice("npm:".length));
    if (target === "" || rest === undefined) return { type: "other" };
    return { type: "range", package: target, range: rest };
  }
  // A protocol (`workspace:`, `file:`, `github:`, `git+https:`, `catalog:` …) or a path or a
  // GitHub shorthand (`owner/repo`) names no registry range.
  if (/^[a-z][a-z0-9+.-]*:/i.test(text) || text.includes("/") || text.startsWith(".")) {
    return { type: "other" };
  }
  return { type: "range", package: name, range: text };
}

/**
 * Splits `name@rest` into the package name and what follows its `@`. A scope's leading `@` is
 * part of the name.
 */
export function splitName(text: string): { name: string; rest: string | undefined } {
  const at = text.indexOf("@", text.startsWith("@") ? 1 : 0);
  if (at === -1) return { name: text, rest: undefined };
  return { name: text.slice(0, at), rest: text.slice(at + 1) };
}
