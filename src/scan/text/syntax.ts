import { baseName } from "../paths.js";

/** One form of string literal, which a comment marker inside does not count in. */
export interface StringForm {
  readonly open: string;
  readonly close: string;
  /** Whether a backslash takes the next character as it is. */
  readonly escapes: boolean;
  /** Whether the string may go over a line's end; one that may not ends there at the latest. */
  readonly multiline: boolean;
  /** Whether `${…}` inside it is code again. */
  readonly holes?: boolean;
}

/** How a family of files writes comments and strings. */
export interface TokenSyntax {
  readonly type: "tokens";
  /** Markers that begin a comment anywhere outside a string. */
  readonly line?: readonly string[];
  /** Markers that begin a comment only at a line's start or after a space. */
  readonly spacedLine?: readonly string[];
  /** Markers that begin a comment only at a line's start. */
  readonly startLine?: readonly string[];
  readonly block?: readonly (readonly [open: string, close: string])[];
  /** Whether a block comment may hold another. */
  readonly nested?: boolean;
  readonly strings?: readonly StringForm[];
  /** Whether `'` is written around one character alone, and otherwise opens nothing. */
  readonly char?: boolean;
  /** Whether the language has regular expression literals between slashes. */
  readonly regex?: boolean;
  /** Whether the language is a shell: heredocs, and a backslash outside a string. */
  readonly shell?: boolean;
}

/** The comment syntax of a file: a family of tokens, or a format read by its own parser. */
export type Syntax =
  | TokenSyntax
  | { readonly type: "python" }
  | { readonly type: "yaml" }
  | { readonly type: "markup" };

const quoted = (
  open: string,
  options: { close?: string; escapes?: boolean; multiline?: boolean; holes?: boolean } = {},
): StringForm => ({
  open,
  close: options.close ?? open,
  escapes: options.escapes ?? true,
  multiline: options.multiline ?? false,
  ...(options.holes === true ? { holes: true } : {}),
});

const DOUBLE = quoted('"');
const SINGLE = quoted("'");
const TRIPLE = quoted('"""', { multiline: true });
const TRIPLE_SINGLE = quoted("'''", { multiline: true });
const SLASHES = { line: ["//"], block: [["/*", "*/"]] } as const;

const C: TokenSyntax = {
  type: "tokens",
  ...SLASHES,
  strings: [quoted('R"(', { close: ')"', escapes: false, multiline: true }), DOUBLE],
  char: true,
};
/** Java, Kotlin, Scala, Swift and C#, whose text blocks are written between `"""`. */
const TEXT_BLOCKS: TokenSyntax = {
  type: "tokens",
  ...SLASHES,
  strings: [TRIPLE, quoted('@"', { close: '"', escapes: false, multiline: true }), DOUBLE],
  char: true,
};
const SINGLE_AND_TRIPLE: TokenSyntax = {
  type: "tokens",
  ...SLASHES,
  strings: [TRIPLE, TRIPLE_SINGLE, DOUBLE, SINGLE],
};
export const JAVASCRIPT: TokenSyntax = {
  type: "tokens",
  ...SLASHES,
  strings: [DOUBLE, SINGLE, quoted("`", { multiline: true, holes: true })],
  regex: true,
};
const GO: TokenSyntax = {
  type: "tokens",
  ...SLASHES,
  strings: [DOUBLE, quoted("`", { escapes: false, multiline: true })],
  char: true,
};
const RUST: TokenSyntax = {
  type: "tokens",
  ...SLASHES,
  nested: true,
  strings: [
    quoted('r##"', { close: '"##', escapes: false, multiline: true }),
    quoted('r#"', { close: '"#', escapes: false, multiline: true }),
    quoted('r"', { close: '"', escapes: false, multiline: true }),
    quoted('"', { multiline: true }),
  ],
  char: true,
};
const PHP: TokenSyntax = {
  type: "tokens",
  line: ["//", "#"],
  block: [["/*", "*/"]],
  strings: [quoted('"', { multiline: true }), quoted("'", { multiline: true })],
};
const JSON_WITH_COMMENTS: TokenSyntax = { type: "tokens", ...SLASHES, strings: [DOUBLE, SINGLE] };
export const CSS: TokenSyntax = {
  type: "tokens",
  block: [["/*", "*/"]],
  strings: [DOUBLE, SINGLE],
};
const SCSS: TokenSyntax = { type: "tokens", ...SLASHES, strings: [DOUBLE, SINGLE] };
const SHELL: TokenSyntax = {
  type: "tokens",
  spacedLine: ["#"],
  strings: [quoted('"', { multiline: true }), quoted("'", { escapes: false, multiline: true })],
  shell: true,
};
const RUBY: TokenSyntax = {
  type: "tokens",
  spacedLine: ["#"],
  block: [["\n=begin", "\n=end"]],
  strings: [DOUBLE, SINGLE],
  shell: true,
};
const POWERSHELL: TokenSyntax = {
  type: "tokens",
  spacedLine: ["#"],
  block: [["<#", "#>"]],
  strings: [quoted('"', { escapes: false }), quoted("'", { escapes: false })],
};
/** Perl, R, Elixir, Julia, Nix, CMake, GraphQL and others whose comments begin with `#`. */
const HASH: TokenSyntax = {
  type: "tokens",
  spacedLine: ["#"],
  strings: [TRIPLE, DOUBLE, SINGLE],
};
const TOML: TokenSyntax = {
  type: "tokens",
  line: ["#"],
  strings: [
    TRIPLE,
    quoted("'''", { escapes: false, multiline: true }),
    DOUBLE,
    quoted("'", { escapes: false }),
  ],
};
const HCL: TokenSyntax = {
  type: "tokens",
  line: ["#", "//"],
  block: [["/*", "*/"]],
  strings: [DOUBLE],
};
/** Settings files: `#` after a space or at a line's start, `;` at a line's start, no strings. */
const SETTINGS: TokenSyntax = { type: "tokens", spacedLine: ["#"], startLine: [";"] };
/** Lists of one entry a line, such as a requirements file or a `.gitignore`. */
const HASH_LIST: TokenSyntax = { type: "tokens", spacedLine: ["#"] };
const SQL: TokenSyntax = {
  type: "tokens",
  line: ["--"],
  block: [["/*", "*/"]],
  strings: [quoted("'", { escapes: false, multiline: true }), quoted('"', { escapes: false })],
};
const LUA: TokenSyntax = {
  type: "tokens",
  line: ["--"],
  block: [["--[[", "]]"]],
  strings: [quoted("[[", { close: "]]", escapes: false, multiline: true }), DOUBLE, SINGLE],
};
const HASKELL: TokenSyntax = {
  type: "tokens",
  line: ["--"],
  block: [["{-", "-}"]],
  nested: true,
  strings: [DOUBLE],
  char: true,
};
const LISP: TokenSyntax = {
  type: "tokens",
  line: [";"],
  strings: [quoted('"', { multiline: true })],
};
const PERCENT: TokenSyntax = { type: "tokens", spacedLine: ["%"] };
const PYTHON: Syntax = { type: "python" };
const YAML: Syntax = { type: "yaml" };
const MARKUP: Syntax = { type: "markup" };

/** The families by the extensions they cover. */
const BY_EXTENSION = byName([
  [JAVASCRIPT, "js jsx mjs cjs ts tsx mts cts"],
  [C, "c h cc cpp cxx hh hpp hxx ino m mm proto sol zig v glsl"],
  [TEXT_BLOCKS, "java kt kts scala sbt swift cs"],
  [SINGLE_AND_TRIPLE, "dart groovy gradle"],
  [GO, "go"],
  [RUST, "rs"],
  [PHP, "php"],
  [JSON_WITH_COMMENTS, "jsonc json5 hujson code-workspace code-snippets"],
  [CSS, "css"],
  [SCSS, "scss sass less"],
  [PYTHON, "py pyi pyw bzl star bazel"],
  [SHELL, "sh bash zsh ksh bats"],
  [RUBY, "rb rake gemspec ru podspec cr"],
  [POWERSHELL, "ps1 psm1 psd1"],
  [HASH, "pl pm r ex exs jl nix cmake graphql gql tcl awk fish mk coffee nim"],
  [YAML, "yml yaml"],
  [TOML, "toml"],
  [HCL, "tf tfvars hcl"],
  [SETTINGS, "ini cfg conf properties env"],
  [SQL, "sql"],
  [LUA, "lua"],
  [HASKELL, "hs elm"],
  [LISP, "el lisp clj cljs cljc edn scm rkt"],
  [PERCENT, "tex sty erl hrl"],
  [MARKUP, "html htm xhtml xml svg xsl csproj props targets vue svelte astro"],
]);

/**
 * The families by whole file names, lowercase. The JSON files that take comments are those
 * Linguist lists as "JSON with Comments", and Renovate's config files.
 */
const BY_NAME = byName([
  [
    JSON_WITH_COMMENTS,
    ".babelrc .devcontainer.json .eslintrc .eslintrc.json .jscsrc .jshintrc .jslintrc",
  ],
  [JSON_WITH_COMMENTS, ".oxlintrc.json .swcrc api-extractor.json devcontainer.json jsconfig.json"],
  [JSON_WITH_COMMENTS, "language-configuration.json tsconfig.json tslint.json"],
  [JSON_WITH_COMMENTS, "renovate.json .renovaterc .renovaterc.json"],
  [PYTHON, "sconstruct sconscript wscript"],
  [SHELL, ".bashrc .bash_profile .profile .zshrc .envrc pkgbuild"],
  [RUBY, "gemfile rakefile podfile fastfile brewfile vagrantfile"],
  [HASH, "makefile gnumakefile justfile cmakelists.txt"],
  [TOML, "pipfile"],
  [SETTINGS, ".npmrc .yarnrc .editorconfig .gitconfig .gitmodules .env"],
  [HASH_LIST, ".gitignore .gitattributes .dockerignore .npmignore .prettierignore .eslintignore"],
  [HASH_LIST, ".git-blame-ignore-revs codeowners"],
]);

function byName(families: readonly (readonly [Syntax, string])[]): ReadonlyMap<string, Syntax> {
  return new Map(
    families.flatMap(([syntax, names]) => names.split(" ").map((name) => [name, syntax] as const)),
  );
}

/**
 * The comment syntax of a file by its name; undefined for a file type outside the table. A
 * requirements file may have any name, so the caller says when a file is one.
 */
export function syntaxOf(file: string, isRequirementsFile: boolean): Syntax | undefined {
  if (isRequirementsFile) return HASH_LIST;
  const name = baseName(file).toLowerCase();
  const named = BY_NAME.get(name);
  if (named !== undefined) return named;
  if (/^(?:docker|container)file(?:\.|$)|\.dockerfile$/.test(name)) return SHELL;
  if (/^tsconfig\..+\.json$|\.tsconfig\.json$/.test(name)) return JSON_WITH_COMMENTS;
  const dot = name.lastIndexOf(".");
  return dot === -1 ? undefined : BY_EXTENSION.get(name.slice(dot + 1));
}
