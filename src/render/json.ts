import type { Item, JsonValue } from "../scan/item.js";
import type { ScanResult } from "../scan/scan.js";

/** The version of the machine-readable output's format. */
export const FORMAT_VERSION = 1;

/** The result as one JSON document. The same result gives the same bytes. */
export function renderJson(result: ScanResult): string {
  const { scanned } = result;
  const document = {
    format: FORMAT_VERSION,
    scanned: {
      commit: scanned.commit,
      ...(scanned.repo === undefined ? {} : { repo: scanned.repo }),
      uncommittedChanges: scanned.uncommittedChanges,
    },
    items: result.items.map(renderItem),
    warnings: result.warnings.map(({ file, finder, message }) => ({ file, finder, message })),
  };
  return `${JSON.stringify(document, null, 2)}\n`;
}

function renderItem(item: Item) {
  return {
    id: item.id,
    identity: { kind: item.identity.kind, file: item.identity.file, key: item.identity.key },
    kind: item.kind,
    file: item.file,
    key: item.key,
    place: { start: item.place.start, end: item.place.end },
    links: item.links.map(({ link, comment }) => ({ link, comment })),
    facts: renderFacts(item),
  };
}

function renderFacts(item: Item): JsonValue {
  switch (item.kind) {
    case "version-cap": {
      const { ecosystem, package: pkg, range, form } = item.facts;
      return { ecosystem, package: { name: pkg.name, match: pkg.match }, range, form };
    }
    case "override": {
      const { ecosystem, package: pkg, selector, value } = item.facts;
      return { ecosystem, package: pkg, selector: [...selector], value };
    }
    default:
      return item.facts;
  }
}
