import {
  type Node as JsonNode,
  type ParseError,
  parseTree,
  printParseErrorCode,
} from "jsonc-parser";
import { isMap, isScalar, isSeq, LineCounter, parseDocument, Scalar } from "yaml";
import type { Place } from "../item.js";

/**
 * A parsed manifest, the same shape whether it was JSON or YAML: an object's entries keep their
 * order and their place in the file.
 */
export type TreeNode = ObjectNode | StringNode | OtherNode;

export interface ObjectNode {
  readonly type: "object";
  readonly entries: readonly Entry[];
}

export interface StringNode {
  readonly type: "string";
  /** The value as written: for a YAML plain scalar, its source text, so `18` stays `18`. */
  readonly value: string;
}

/** A number, a boolean, a null or a list: nothing an npm finder reads as a value. */
export interface OtherNode {
  readonly type: "other";
  readonly value: unknown;
}

export interface Entry {
  readonly key: string;
  readonly value: TreeNode;
  /** The lines from the entry's key to the end of its value. */
  readonly place: Place;
}

export type Parsed = { readonly tree: ObjectNode } | { readonly error: string };

/** The entries of an object, or none when the node is not an object. */
export function entriesOf(node: TreeNode | undefined): readonly Entry[] {
  return node?.type === "object" ? node.entries : [];
}

/** The entry of an object with the given key; the last one when the key is written twice. */
export function entryOf(node: TreeNode | undefined, key: string): Entry | undefined {
  return entriesOf(node).findLast((entry) => entry.key === key);
}

/** The value at a path of keys, or undefined. */
export function valueAt(node: TreeNode | undefined, ...keys: string[]): TreeNode | undefined {
  let current = node;
  for (const key of keys) current = entryOf(current, key)?.value;
  return current;
}

/** The string at a path of keys, or undefined when it is absent or not a string. */
export function stringAt(node: TreeNode | undefined, ...keys: string[]): string | undefined {
  const value = valueAt(node, ...keys);
  return value?.type === "string" ? value.value : undefined;
}

/** Turns an offset in a text into its 1-based line. */
function lineFinder(text: string): (offset: number) => number {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") starts.push(i + 1);
  return (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if ((starts[mid] ?? 0) <= offset) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  };
}

/** Parses a JSON manifest. A file whose top is not an object is an error. */
export function parseJson(text: string): Parsed {
  const errors: ParseError[] = [];
  const root = parseTree(text, errors, { disallowComments: true, allowTrailingComma: false });
  const first = errors[0];
  if (first !== undefined) {
    const line = lineFinder(text)(first.offset);
    return {
      error: `could not be parsed as JSON: ${printParseErrorCode(first.error)} at line ${line}`,
    };
  }
  if (root?.type !== "object") return { error: "could not be read: its top is not a JSON object" };
  const line = lineFinder(text);
  return { tree: fromJson(root, line) as ObjectNode };
}

function fromJson(node: JsonNode, line: (offset: number) => number): TreeNode {
  if (node.type === "string") return { type: "string", value: node.value as string };
  if (node.type !== "object") return { type: "other", value: node.value };
  const entries: Entry[] = [];
  for (const property of node.children ?? []) {
    const [keyNode, valueNode] = property.children ?? [];
    if (keyNode === undefined || valueNode === undefined) continue;
    entries.push({
      key: keyNode.value as string,
      value: fromJson(valueNode, line),
      place: {
        start: line(property.offset),
        end: line(property.offset + Math.max(property.length - 1, 0)),
      },
    });
  }
  return { type: "object", entries };
}

/** Parses a YAML manifest. An empty file is an empty object; a top that is not a map is an error. */
export function parseYaml(text: string): Parsed {
  const lineCounter = new LineCounter();
  const document = parseDocument(text, { lineCounter, uniqueKeys: false });
  const first = document.errors[0];
  if (first !== undefined) {
    const at = first.linePos?.[0]?.line;
    const where = at === undefined ? "" : ` at line ${at}`;
    return { error: `could not be parsed as YAML: ${first.code}${where}` };
  }
  const line = (offset: number) => lineCounter.linePos(offset).line;
  const contents = document.contents;
  if (contents === null || (isScalar(contents) && contents.value === null)) {
    return { tree: { type: "object", entries: [] } };
  }
  if (!isMap(contents)) return { error: "could not be read: its top is not a YAML map" };
  return { tree: fromYaml(contents, text, line) as ObjectNode };
}

function fromYaml(node: unknown, text: string, line: (offset: number) => number): TreeNode {
  if (isScalar(node)) {
    if (node.type === Scalar.PLAIN && node.range !== undefined && node.range !== null) {
      if (node.value === null) return { type: "other", value: null };
      return { type: "string", value: text.slice(node.range[0], node.range[1]) };
    }
    if (typeof node.value === "string") return { type: "string", value: node.value };
    return { type: "other", value: node.value };
  }
  if (isSeq(node)) return { type: "other", value: node.toJSON() };
  if (!isMap(node)) return { type: "other", value: null };
  const entries: Entry[] = [];
  for (const pair of node.items) {
    const key = pair.key;
    if (!isScalar(key) || key.range === undefined || key.range === null) continue;
    const valueRange = (pair.value as { range?: [number, number, number] } | null)?.range;
    const end = valueRange === undefined ? key.range[1] : valueRange[1];
    entries.push({
      key: String(key.value),
      value: fromYaml(pair.value, text, line),
      place: { start: line(key.range[0]), end: line(Math.max(end - 1, key.range[0])) },
    });
  }
  return { type: "object", entries };
}
