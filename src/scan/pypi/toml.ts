import { type AST, ParseError, parseTOML } from "toml-eslint-parser";
import type { Place } from "../item.js";

/** A parsed TOML file: tables keep their entries' order, and entries and elements their place. */
export type TomlNode = TomlTable | TomlArray | TomlString | TomlOther;

export interface TomlTable {
  readonly type: "table";
  readonly entries: TomlEntry[];
}

export interface TomlArray {
  readonly type: "array";
  readonly items: TomlElement[];
}

export interface TomlString {
  readonly type: "string";
  readonly value: string;
}

/** A number, a boolean or a date: nothing a PyPI finder reads as a value. */
export interface TomlOther {
  readonly type: "other";
}

export interface TomlEntry {
  readonly key: string;
  readonly value: TomlNode;
  /** The lines from the entry's key to the end of its value, or a table's header to its end. */
  readonly place: Place;
}

export interface TomlElement {
  readonly value: TomlNode;
  readonly place: Place;
}

export type ParsedToml = { readonly tree: TomlTable } | { readonly error: string };

/** Parses a TOML file. */
export function parseToml(text: string): ParsedToml {
  let program: AST.TOMLProgram;
  try {
    program = parseTOML(text);
  } catch (error) {
    if (error instanceof ParseError) {
      return { error: `could not be parsed as TOML: ${error.message} at line ${error.lineNumber}` };
    }
    throw error;
  }
  const root: TomlTable = { type: "table", entries: [] };
  for (const node of program.body[0].body) {
    if (node.type === "TOMLKeyValue") {
      insert(root, node);
      continue;
    }
    const table = tableAt(root, node.resolvedKey, placeOf(node));
    for (const pair of node.body) insert(table, pair);
  }
  return { tree: root };
}

function placeOf(node: AST.TOMLNode): Place {
  return { start: node.loc.start.line, end: node.loc.end.line };
}

function keyNames(key: AST.TOMLKey): string[] {
  return key.keys.map((part) => (part.type === "TOMLBare" ? part.name : part.value));
}

/** Puts a key-value pair into a table, making the tables of a dotted key on the way. */
function insert(table: TomlTable, pair: AST.TOMLKeyValue): void {
  const names = keyNames(pair.key);
  const last = names.pop();
  if (last === undefined) return;
  const place = placeOf(pair);
  const parent = tableAt(table, names, place);
  parent.entries.push({ key: last, value: convert(pair.value), place });
}

/**
 * The table at a path of keys, made where it is not there yet. A number in the path is an
 * element of an array of tables.
 */
function tableAt(root: TomlTable, path: readonly (string | number)[], place: Place): TomlTable {
  let current: TomlTable = root;
  for (let i = 0; i < path.length; i++) {
    const key = path[i];
    if (typeof key !== "string") continue;
    const next = path[i + 1];
    let entry = current.entries.find((e) => e.key === key);
    if (typeof next === "number") {
      if (entry === undefined || entry.value.type !== "array") {
        entry = { key, value: { type: "array", items: [] }, place };
        current.entries.push(entry);
      }
      const items = (entry.value as TomlArray).items;
      let element = items[next];
      if (element === undefined) {
        element = { value: { type: "table", entries: [] }, place };
        items[next] = element;
      }
      if (element.value.type !== "table") return { type: "table", entries: [] };
      current = element.value;
      i++;
      continue;
    }
    if (entry === undefined) {
      entry = { key, value: { type: "table", entries: [] }, place };
      current.entries.push(entry);
    }
    if (entry.value.type !== "table") return { type: "table", entries: [] };
    current = entry.value;
  }
  return current;
}

function convert(node: AST.TOMLContentNode): TomlNode {
  switch (node.type) {
    case "TOMLValue":
      return node.kind === "string" ? { type: "string", value: node.value } : { type: "other" };
    case "TOMLArray":
      return {
        type: "array",
        items: node.elements.map((element) => ({
          value: convert(element),
          place: placeOf(element),
        })),
      };
    case "TOMLInlineTable": {
      const table: TomlTable = { type: "table", entries: [] };
      for (const pair of node.body) insert(table, pair);
      return table;
    }
  }
}

/** The entries of a table, or none when the node is not a table. */
export function tomlEntries(node: TomlNode | undefined): readonly TomlEntry[] {
  return node?.type === "table" ? node.entries : [];
}

/** The value at a path of keys, or undefined. */
export function tomlAt(node: TomlNode | undefined, ...keys: string[]): TomlNode | undefined {
  let current = node;
  for (const key of keys) {
    current = tomlEntries(current).find((entry) => entry.key === key)?.value;
  }
  return current;
}

/** The string at a path of keys, or undefined when it is absent or not a string. */
export function tomlString(node: TomlNode | undefined, ...keys: string[]): string | undefined {
  const value = tomlAt(node, ...keys);
  return value?.type === "string" ? value.value : undefined;
}

/** The elements of an array, or none when the node is not an array. */
export function tomlItems(node: TomlNode | undefined): readonly TomlElement[] {
  return node?.type === "array" ? node.items : [];
}
