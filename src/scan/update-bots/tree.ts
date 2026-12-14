import { type AnyNode, parse as parseMomoa } from "@humanwhocodes/momoa";
import { isMap, isScalar, isSeq, LineCounter, parseDocument, Scalar } from "yaml";
import type { Place } from "../item.js";

/**
 * A parsed config file, the same shape whether it was JSON, JSON with comments, JSON5 or YAML:
 * every node keeps its place in the file.
 */
export type ConfigNode = ObjectNode | ArrayNode | StringNode | OtherNode;

export interface ObjectNode {
  readonly type: "object";
  readonly entries: readonly Member[];
  readonly place: Place;
}

export interface ArrayNode {
  readonly type: "array";
  readonly elements: readonly ConfigNode[];
  readonly place: Place;
}

export interface StringNode {
  readonly type: "string";
  /** The value as written: for a YAML plain scalar that is a number, its source text. */
  readonly value: string;
  readonly place: Place;
}

/** A boolean, a null or a number that is not a YAML plain scalar. */
export interface OtherNode {
  readonly type: "other";
  readonly value: boolean | number | null;
  readonly place: Place;
}

export interface Member {
  readonly key: string;
  readonly value: ConfigNode;
}

export type Parsed = { readonly tree: ObjectNode } | { readonly error: string };

/** The value of an object's member; the last one when the key is written twice. */
export function memberOf(node: ConfigNode | undefined, key: string): ConfigNode | undefined {
  if (node?.type !== "object") return undefined;
  return node.entries.findLast((member) => member.key === key)?.value;
}

/** The strings of a list, or of a single string written in its place; others are left out. */
export function stringsOf(node: ConfigNode | undefined): StringNode[] {
  if (node?.type === "string") return [node];
  if (node?.type !== "array") return [];
  return node.elements.filter((element) => element.type === "string");
}

export type JsonDialect = "json" | "jsonc" | "json5";

const DIALECT_NAMES: Record<JsonDialect, string> = {
  json: "JSON",
  jsonc: "JSON with comments",
  json5: "JSON5",
};

/** Parses a JSON file in one dialect. A file whose top is not an object is an error. */
export function parseJsonConfig(text: string, dialect: JsonDialect): Parsed {
  let root: AnyNode;
  try {
    root = parseMomoa(text, { mode: dialect, allowTrailingCommas: dialect !== "json" }).body;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { error: `could not be parsed as ${DIALECT_NAMES[dialect]}: ${reason}` };
  }
  if (root.type !== "Object") return { error: "could not be read: its top is not an object" };
  return { tree: fromMomoa(root) as ObjectNode };
}

function fromMomoa(node: AnyNode): ConfigNode {
  const place = { start: node.loc.start.line, end: node.loc.end.line };
  switch (node.type) {
    case "Object":
      return {
        type: "object",
        entries: node.members.map((member) => ({
          key: member.name.type === "String" ? member.name.value : member.name.name,
          value: fromMomoa(member.value),
        })),
        place,
      };
    case "Array":
      return { type: "array", elements: node.elements.map((e) => fromMomoa(e.value)), place };
    case "String":
      return { type: "string", value: node.value, place };
    case "Boolean":
    case "Number":
      return { type: "other", value: node.value, place };
    default:
      return { type: "other", value: null, place };
  }
}

/** Parses a YAML file. An empty file is an empty object; a top that is not a map is an error. */
export function parseYamlConfig(text: string): Parsed {
  const lineCounter = new LineCounter();
  const document = parseDocument(text, { lineCounter, uniqueKeys: false });
  const first = document.errors[0];
  if (first !== undefined) {
    const at = first.linePos?.[0]?.line;
    const where = at === undefined ? "" : ` at line ${at}`;
    return { error: `could not be parsed as YAML: ${first.code}${where}` };
  }
  const contents = document.contents;
  if (contents === null || (isScalar(contents) && contents.value === null)) {
    return { tree: { type: "object", entries: [], place: { start: 1, end: 1 } } };
  }
  if (!isMap(contents)) return { error: "could not be read: its top is not a YAML map" };
  const line = (offset: number) => lineCounter.linePos(offset).line;
  return { tree: fromYaml(contents, text, line) as ObjectNode };
}

function fromYaml(node: unknown, text: string, line: (offset: number) => number): ConfigNode {
  const range = (node as { range?: [number, number, number] | null } | null)?.range;
  const place =
    range === undefined || range === null
      ? { start: 1, end: 1 }
      : { start: line(range[0]), end: line(Math.max(range[1] - 1, range[0])) };
  if (isScalar(node)) {
    const value = node.value;
    if (typeof value === "string") return { type: "string", value, place };
    if (typeof value === "number" && node.type === Scalar.PLAIN && range) {
      return { type: "string", value: text.slice(range[0], range[1]), place };
    }
    if (typeof value === "boolean" || typeof value === "number") {
      return { type: "other", value, place };
    }
    return { type: "other", value: null, place };
  }
  if (isSeq(node)) {
    return { type: "array", elements: node.items.map((i) => fromYaml(i, text, line)), place };
  }
  if (!isMap(node)) return { type: "other", value: null, place };
  const entries: Member[] = [];
  for (const pair of node.items) {
    if (!isScalar(pair.key)) continue;
    entries.push({ key: String(pair.key.value), value: fromYaml(pair.value, text, line) });
  }
  return { type: "object", entries, place };
}
