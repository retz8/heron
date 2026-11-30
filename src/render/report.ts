import { compareText } from "../scan/checkout.js";
import type { Item, Kind } from "../scan/item.js";
import type { ScanResult } from "../scan/scan.js";

/** How one item reads in the report: what it concerns, and what is written. */
export interface ReportLine {
  readonly concerns: string;
  readonly written: string;
}

/** The kinds whose line is written by the part that owns the kind. */
export type OwnedKind = "patch" | "copied-code" | "workaround";

export type LineWriter = (item: Extract<Item, { kind: OwnedKind }>) => ReportLine;

export interface ReportOptions {
  /** How a line is written for each kind the frame does not own. */
  readonly lines?: Partial<Record<OwnedKind, LineWriter>>;
}

const SECTIONS: readonly { kind: Kind; title: string }[] = [
  { kind: "patch", title: "Patches" },
  { kind: "override", title: "Overrides" },
  { kind: "version-cap", title: "Version caps" },
  { kind: "copied-code", title: "Copied code" },
  { kind: "workaround", title: "Workaround candidates" },
];

/** The result as plain text for a person, grouped by kind and then by file. */
export function renderReport(result: ScanResult, options: ReportOptions = {}): string {
  const out: string[] = [];
  const { scanned } = result;
  const at = scanned.commit === null ? "with no commit yet" : `at ${scanned.commit}`;
  out.push(scanned.repo === undefined ? `Heron scan ${at}` : `Heron scan of ${scanned.repo} ${at}`);
  if (scanned.uncommittedChanges) {
    out.push("Tracked files have uncommitted changes; the files were read as they are on disk.");
  }
  out.push("");

  const counts: [string, number][] = SECTIONS.map(({ kind, title }) => [
    title,
    result.items.filter((item) => item.kind === kind).length,
  ]);
  counts.push(["Warnings", result.warnings.length]);
  const width = Math.max(...counts.map(([title]) => title.length));
  for (const [title, count] of counts) out.push(`${title.padEnd(width)}  ${count}`);

  for (const { kind, title } of SECTIONS) {
    const items = result.items.filter((item) => item.kind === kind);
    if (items.length === 0) continue;
    out.push("", kind === "workaround" ? `${title}, for reading to confirm` : title);
    const files = [...new Set(items.map((item) => item.file))].sort(compareText);
    for (const file of files) {
      out.push(`  ${file}`);
      for (const item of items.filter((i) => i.file === file)) {
        out.push(`    ${itemLine(item, options)}`);
      }
    }
  }

  if (result.warnings.length > 0) {
    out.push("", "Warnings");
    for (const warning of result.warnings) {
      const where = warning.file ?? "(no file)";
      const who = warning.finder === null ? "" : ` [${warning.finder}]`;
      out.push(`  ${where}${who}: ${oneLine(warning.message)}`);
    }
  }
  return `${out.join("\n")}\n`;
}

function itemLine(item: Item, options: ReportOptions): string {
  const { concerns, written } = describe(item, options);
  const fields = [
    `${item.file}:${item.place.start}`,
    concerns,
    written,
    ...item.links.map((l) => l.link),
  ];
  return fields
    .map(oneLine)
    .filter((field) => field !== "")
    .join("  ");
}

function describe(item: Item, options: ReportOptions): ReportLine {
  switch (item.kind) {
    case "version-cap": {
      const { package: pkg, range, form } = item.facts;
      const concerns = pkg.match === "pattern" ? `${pkg.name} (a name pattern)` : pkg.name;
      const formNote =
        form === "constraint"
          ? " (a constraint)"
          : form === "update-bot-rule"
            ? " (an update-bot rule)"
            : "";
      return { concerns, written: `${range}${formNote}` };
    }
    case "override": {
      const { package: pkg, selector, value } = item.facts;
      return { concerns: pkg, written: `${selector.join(" > ")}: ${value}` };
    }
    default: {
      const writer = options.lines?.[item.kind];
      return writer === undefined ? { concerns: item.key, written: "" } : writer(item);
    }
  }
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
