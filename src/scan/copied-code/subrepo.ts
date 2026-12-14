import type { CopyOrigin } from "./facts.js";

export type ReadSubrepo = { readonly origin: CopyOrigin } | { readonly error: string };

/**
 * Reads a git-subrepo `.gitrepo` file, which git-subrepo writes in git's config format through
 * `git config --file`: its `[subrepo]` section's `remote`, `branch` and `commit`, the last value
 * of each when one is written twice, and the lines from the section's header to its last entry.
 */
export function readGitrepo(file: string, text: string): ReadSubrepo {
  const values = new Map<string, string>();
  let section: string | undefined;
  let start: number | undefined;
  let end: number | undefined;
  for (const [index, raw] of text.split("\n").entries()) {
    const line = index + 1;
    const trimmed = raw.trim();
    if (trimmed === "" || trimmed.startsWith(";") || trimmed.startsWith("#")) continue;
    const header = /^\[\s*([A-Za-z0-9.-]+)(?:\s+"(?:[^"\\]|\\.)*")?\s*\]\s*(?:[;#].*)?$/.exec(
      trimmed,
    );
    if (header !== null) {
      section = header[1]?.toLowerCase();
      if (section === "subrepo") {
        start ??= line;
        end = line;
      }
      continue;
    }
    const entry = /^([A-Za-z][A-Za-z0-9-]*)\s*(?:=(.*))?$/.exec(trimmed);
    if (entry === null || section === undefined) {
      return { error: `could not be parsed as git config: line ${line} cannot be read` };
    }
    const value = configValue(entry[2] ?? "true");
    if (value === undefined) {
      return { error: `could not be parsed as git config: line ${line} has an unclosed quote` };
    }
    if (section !== "subrepo") continue;
    values.set((entry[1] ?? "").toLowerCase(), value);
    end = line;
  }
  if (start === undefined || end === undefined) return { error: "has no [subrepo] section" };
  const value = (key: string) => {
    const written = values.get(key);
    return written === undefined || written === "" ? null : written;
  };
  return {
    origin: {
      signal: "git-subrepo",
      remote: value("remote"),
      branch: value("branch"),
      commit: value("commit"),
      written: { file, lines: { start, end } },
    },
  };
}

/** A git config value: quotes removed, escapes read, a comment outside quotes dropped. */
function configValue(written: string): string | undefined {
  let value = "";
  let quoted = false;
  let pendingSpace = "";
  for (let i = 0; i < written.length; i++) {
    const char = written[i] ?? "";
    if (char === "\\") {
      const next = written[i + 1];
      if (next === undefined) break;
      value += pendingSpace + ({ n: "\n", t: "\t", b: "\b" }[next] ?? next);
      pendingSpace = "";
      i++;
      continue;
    }
    if (char === '"') {
      value += pendingSpace;
      pendingSpace = "";
      quoted = !quoted;
      continue;
    }
    if (!quoted && (char === ";" || char === "#")) break;
    if (!quoted && (char === " " || char === "\t")) {
      if (value !== "") pendingSpace += char;
      continue;
    }
    value += pendingSpace + char;
    pendingSpace = "";
  }
  return quoted ? undefined : value;
}
