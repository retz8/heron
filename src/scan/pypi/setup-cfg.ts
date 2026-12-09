import type { Place } from "../item.js";

/** One option of a `setup.cfg` section, with each of its lines. */
export interface CfgOption {
  /** The key, lowercased as configparser reads it. */
  readonly key: string;
  /** The value's lines: the text after the delimiter, then each continuation line. */
  readonly lines: readonly { readonly text: string; readonly line: number }[];
  readonly place: Place;
}

export interface CfgSection {
  readonly name: string;
  readonly options: CfgOption[];
}

/** One element of a list option, with its line. */
export interface CfgElement {
  readonly text: string;
  readonly place: Place;
}

/** Reads a `setup.cfg` as configparser does: sections, options, indented continuation lines. */
export function parseSetupCfg(text: string): CfgSection[] {
  const sections: CfgSection[] = [];
  let section: CfgSection | undefined;
  let option:
    | { key: string; lines: { text: string; line: number }[]; start: number; end: number }
    | undefined;
  const close = () => {
    if (option !== undefined && section !== undefined) {
      section.options.push({
        key: option.key,
        lines: option.lines,
        place: { start: option.start, end: option.end },
      });
    }
    option = undefined;
  };
  const lines = text.split(/\r?\n/);
  for (const [index, raw] of lines.entries()) {
    const line = index + 1;
    const stripped = raw.trim();
    if (stripped.startsWith("#") || stripped.startsWith(";")) continue;
    if (option !== undefined && /^\s/.test(raw)) {
      if (stripped !== "") {
        option.lines.push({ text: stripped, line });
        option.end = line;
      }
      continue;
    }
    if (stripped === "") continue;
    const header = /^\[(.+)\]$/.exec(stripped);
    if (header !== null) {
      close();
      section = { name: (header[1] ?? "").trim(), options: [] };
      sections.push(section);
      continue;
    }
    close();
    const delimiter = stripped.search(/[=:]/);
    if (delimiter === -1 || section === undefined) continue;
    const key = stripped.slice(0, delimiter).trim().toLowerCase();
    const value = stripped.slice(delimiter + 1).trim();
    option = { key, lines: value === "" ? [] : [{ text: value, line }], start: line, end: line };
  }
  close();
  return sections;
}

/** The option of a section, or undefined; the last one when it is written twice. */
export function cfgOption(
  sections: readonly CfgSection[],
  section: string,
  key: string,
): CfgOption | undefined {
  return sections
    .filter((s) => s.name === section)
    .flatMap((s) => s.options)
    .findLast((o) => o.key === key);
}

/**
 * A list option as setuptools reads `install_requires`: one element per line when the value has
 * more than one line, split on `;` when it has one.
 */
export function cfgList(option: CfgOption): CfgElement[] {
  const elements: CfgElement[] = [];
  if (option.lines.length === 1) {
    const only = option.lines[0];
    if (only === undefined) return elements;
    for (const part of only.text.split(";")) {
      const text = part.trim();
      if (text !== "" && !text.startsWith("#")) {
        elements.push({ text, place: { start: only.line, end: only.line } });
      }
    }
    return elements;
  }
  for (const { text, line } of option.lines) {
    if (text !== "" && !text.startsWith("#")) {
      elements.push({ text, place: { start: line, end: line } });
    }
  }
  return elements;
}

/** The files a `file:` value names, or undefined when the value is not one. */
export function cfgFiles(option: CfgOption): string[] | undefined {
  const value = option.lines
    .map((l) => l.text)
    .join(" ")
    .trim();
  if (!value.startsWith("file:")) return undefined;
  return value
    .slice("file:".length)
    .split(",")
    .map((path) => path.trim())
    .filter((path) => path !== "");
}
