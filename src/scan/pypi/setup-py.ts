import { parser } from "@lezer/python";
import type { Place } from "../item.js";

type SyntaxNode = ReturnType<typeof parser.parse>["topNode"];

/** One string of a literal list, with its lines. */
export interface PyElement {
  readonly text: string;
  readonly place: Place;
}

export type SetupPy =
  | { readonly error: string }
  | {
      /** Absent when no `setup()` call passes `install_requires`. */
      readonly installRequires: readonly PyElement[] | "not-literal" | undefined;
      /** The package's `name`, when the call passes a string literal. */
      readonly name: string | undefined;
    };

/** Reads `install_requires` and `name` out of the `setup()` calls of a `setup.py`'s syntax tree. */
export function readSetupPy(text: string): SetupPy {
  const tree = parser.parse(text);
  const line = lineFinder(text);
  let error: number | undefined;
  tree.iterate({
    enter: (node) => {
      if (node.type.isError && error === undefined) error = node.from;
    },
  });
  if (error !== undefined) {
    return { error: `could not be parsed as Python at line ${line(error)}` };
  }
  const script = tree.topNode;
  const source = (node: SyntaxNode) => text.slice(node.from, node.to);

  let installRequires: readonly PyElement[] | "not-literal" | undefined;
  let name: string | undefined;
  for (const call of setupCalls(script, source)) {
    const args = keywordArguments(call, source);
    const requires = args.get("install_requires");
    if (requires !== undefined) {
      installRequires =
        literalList(requires, source, line) ??
        boundList(script, requires, source, line) ??
        "not-literal";
    }
    const named = args.get("name");
    if (named !== undefined) name = stringValue(named, source) ?? name;
  }
  return { installRequires, name };
}

/** The `setup()` and `<module>.setup()` calls anywhere in the file. */
function setupCalls(script: SyntaxNode, source: (node: SyntaxNode) => string): SyntaxNode[] {
  const calls: SyntaxNode[] = [];
  const cursor = script.cursor();
  do {
    if (cursor.name !== "CallExpression") continue;
    const callee = cursor.node.firstChild;
    if (callee === null) continue;
    if (callee.name === "VariableName" && source(callee) === "setup") calls.push(cursor.node);
    if (callee.name === "MemberExpression" && callee.lastChild?.name === "PropertyName") {
      if (source(callee.lastChild) === "setup") calls.push(cursor.node);
    }
  } while (cursor.next());
  return calls;
}

/** A call's keyword arguments: each name with the node of its value. */
function keywordArguments(
  call: SyntaxNode,
  source: (node: SyntaxNode) => string,
): Map<string, SyntaxNode> {
  const args = new Map<string, SyntaxNode>();
  const list = call.getChild("ArgList");
  let child = list?.firstChild ?? null;
  while (child !== null) {
    const next = child.nextSibling;
    if (child.name === "VariableName" && next?.name === "AssignOp" && next.nextSibling !== null) {
      args.set(source(child), next.nextSibling);
      child = next.nextSibling.nextSibling;
      continue;
    }
    child = next;
  }
  return args;
}

/** The strings of a list or tuple of string literals; undefined when the node is not one. */
function literalList(
  node: SyntaxNode,
  source: (node: SyntaxNode) => string,
  line: (offset: number) => number,
): PyElement[] | undefined {
  if (node.name !== "ArrayExpression" && node.name !== "TupleExpression") return undefined;
  const elements: PyElement[] = [];
  let child = node.firstChild;
  while (child !== null) {
    if (!["[", "]", "(", ")", ",", "Comment"].includes(child.name)) {
      const text = stringValue(child, source);
      if (text === undefined) return undefined;
      elements.push({ text, place: { start: line(child.from), end: line(child.to) } });
    }
    child = child.nextSibling;
  }
  return elements;
}

/**
 * The list a name passed to `setup()` is bound to: a name bound once in the file, at module
 * level, to a literal list.
 */
function boundList(
  script: SyntaxNode,
  node: SyntaxNode,
  source: (node: SyntaxNode) => string,
  line: (offset: number) => number,
): PyElement[] | undefined {
  if (node.name !== "VariableName") return undefined;
  const wanted = source(node);
  const bindings: SyntaxNode[] = [];
  const cursor = script.cursor();
  do {
    if (cursor.name !== "AssignStatement" && cursor.name !== "UpdateStatement") continue;
    let child = cursor.node.firstChild;
    while (child !== null && child.name !== "AssignOp" && child.name !== "UpdateOp") {
      if (child.name === "VariableName" && source(child) === wanted) bindings.push(cursor.node);
      child = child.nextSibling;
    }
  } while (cursor.next());
  const [only] = bindings;
  if (bindings.length !== 1 || only === undefined || only.parent?.name !== "Script") {
    return undefined;
  }
  if (only.name !== "AssignStatement") return undefined;
  const value = only.lastChild;
  return value === null ? undefined : literalList(value, source, line);
}

/** The value of a plain string literal; undefined for anything else, f-strings and bytes included. */
function stringValue(node: SyntaxNode, source: (node: SyntaxNode) => string): string | undefined {
  if (node.name !== "String") return undefined;
  const match = /^([rRuU]?)('''|"""|'|")([\s\S]*)\2$/.exec(source(node));
  if (match === null) return undefined;
  const body = match[3] ?? "";
  if ((match[1] ?? "").toLowerCase() === "r") return body;
  return body.replace(/\\(.)/g, (_, char: string) =>
    char === "n" ? "\n" : char === "t" ? "\t" : char,
  );
}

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
