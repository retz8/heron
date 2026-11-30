import type { FileContext, Finder, FoundItem, Repo } from "../../src/index.js";
import { entryKey } from "../../src/index.js";

/**
 * A made-up cap finder: in every `*.deps` file, a line `name range` is a cap, and a line
 * `[section]` starts a section. A `# comment` line directly above an entry carries its links.
 */
export const depsFinder: Finder = {
  name: "deps",
  pick: (repo: Repo) => repo.files.filter((file) => file.endsWith(".deps")),
  find: async (context: FileContext) => {
    const text = await context.read(context.file);
    if (text === undefined) return [];
    const items: FoundItem[] = [];
    let section: string[] = [];
    let comment: { text: string; line: number } | undefined;
    for (const [index, raw] of text.split("\n").entries()) {
      const line = index + 1;
      const trimmed = raw.trim();
      if (trimmed === "") continue;
      if (trimmed.startsWith("#")) {
        comment = { text: trimmed.slice(1).trim(), line };
        continue;
      }
      const header = /^\[(.+)\]$/.exec(trimmed);
      if (header?.[1] !== undefined) {
        section = header[1].split(".");
        comment = undefined;
        continue;
      }
      const entry = /^(\S+)\s+(\S+)$/.exec(trimmed);
      if (entry?.[1] === undefined || entry[2] === undefined) {
        throw new Error(`line ${line} cannot be parsed`);
      }
      const [, name, range] = entry;
      const start = comment?.line === line - 1 ? comment.line : line;
      const links =
        comment !== undefined && start === comment.line
          ? (comment.text.match(/https:\/\/\S+/g) ?? []).map((link) => ({
              link,
              comment: comment?.text ?? "",
            }))
          : [];
      items.push({
        kind: "version-cap",
        key: entryKey(section, name),
        place: { start, end: line },
        links,
        facts: {
          ecosystem: "npm",
          package: { name, match: name.includes("*") ? "pattern" : "name" },
          range,
          form: "dependency",
        },
      });
      comment = undefined;
    }
    return items;
  },
};

/** A made-up override finder: in every `*.over` file, a line `a>b=value` forces `b`. */
export const overFinder: Finder = {
  name: "over",
  pick: (repo) => repo.files.filter((file) => file.endsWith(".over")),
  find: async (context) => {
    const text = (await context.read(context.file)) ?? "";
    return text
      .split("\n")
      .map((raw, index) => ({ raw: raw.trim(), line: index + 1 }))
      .filter(({ raw }) => raw !== "")
      .map(({ raw, line }) => {
        const [selectorText = "", value = ""] = raw.split("=");
        const selector = selectorText.split(">");
        return {
          kind: "override" as const,
          key: entryKey(["overrides"], selector),
          place: { start: line, end: line },
          facts: { ecosystem: "npm" as const, package: selector.at(-1) ?? "", selector, value },
        };
      });
  },
};
