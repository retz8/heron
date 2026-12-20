import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import {
  ANSWER_SCHEMA,
  beforeAction,
  CONTRACT_VERSION,
  checkPaths,
  INSTRUCTIONS,
  isUnderPaths,
  PathsRefused,
  parsePaths,
  prepareMaterial,
  ScanRefused,
} from "../src/index.js";
import { makeRepo, tempDir } from "./helpers/repo.js";
import { lines } from "./helpers/workarounds.js";

const BUNDLE = resolve(import.meta.dirname, "../actions/before/index.js");

const listing = (files: string[]) => ({
  isTracked: (path: string) => files.includes(path),
  isTrackedDirectory: (path: string) => files.some((file) => file.startsWith(`${path}/`)),
});

/** A repo with a workaround in `src/` and one in `lib/`, and a copied directory in `vendor/`. */
async function sampleRepo() {
  const repo = await makeRepo({
    "src/a.ts": lines("// workaround for the timer firing twice — up/stream#7", "const a = 1;"),
    "lib/b.ts": lines("// up/stream#8", "const b = 2;"),
    "vendor/thing/index.js": "module.exports = 1;\n",
  });
  repo.git("remote", "add", "origin", "https://github.com/own/repo.git");
  return repo;
}

/** The scan's result as the prompt carries it. */
function scannedIn(prompt: string) {
  const match = /^(`{3,})json\n([\s\S]*?)\n\1$/m.exec(prompt);
  if (match?.[2] === undefined) throw new Error("the prompt carries no scan result");
  return JSON.parse(match[2]);
}

describe("the paths of a run", () => {
  it("reads paths separated by commas or newlines, each trimmed, empty ones skipped", () => {
    expect(parsePaths("src\r\n\n  lib/b.ts  \n")).toEqual(["src", "lib/b.ts"]);
    expect(parsePaths("src, lib/b.ts,,docs/my notes.md ,")).toEqual([
      "src",
      "lib/b.ts",
      "docs/my notes.md",
    ]);
    expect(parsePaths("src,\nlib")).toEqual(["src", "lib"]);
    expect(parsePaths("")).toEqual([]);
  });

  it("takes tracked files and directories, written from the root", () => {
    const tracked = listing(["src/a.ts", "src/deep/b.ts", "c.ts"]);
    expect(checkPaths(["src/", "./c.ts", "src", "src/deep/b.ts"], tracked)).toEqual([
      "src",
      "c.ts",
      "src/deep/b.ts",
    ]);
  });

  it("reads no paths, or the root, as the whole repo", () => {
    const tracked = listing(["a.ts"]);
    expect(checkPaths([], tracked)).toEqual([]);
    expect(checkPaths(["a.ts", "."], tracked)).toEqual([]);
  });

  it("refuses a path that is absolute, leaves the repo or matches no tracked file, naming each", () => {
    const tracked = listing(["src/a.ts"]);
    const refuse = () =>
      checkPaths(["/etc/passwd", "../up", "src/../../x", "nope.ts", "src/*.ts", "src"], tracked);
    expect(refuse).toThrow(PathsRefused);
    expect(refuse).toThrow(
      "The paths cannot be read: /etc/passwd is absolute; a path is written from the repo's root; ../up leaves the repo; src/../../x leaves the repo; nope.ts matches no tracked file; src/*.ts matches no tracked file; a path is read as written, with no globs.",
    );
  });

  it("puts a file under a path that is it or a directory above it", () => {
    expect(isUnderPaths("src/a.ts", ["src"])).toBe(true);
    expect(isUnderPaths("src/a.ts", ["src/a.ts"])).toBe(true);
    expect(isUnderPaths("src2/a.ts", ["src"])).toBe(false);
    expect(isUnderPaths("anything", [])).toBe(true);
  });
});

describe("the material", () => {
  it("carries only the scan's items under the paths, with the version, the commit and the paths", async () => {
    const repo = await sampleRepo();
    const commit = repo.git("rev-parse", "HEAD").trim();
    const material = await prepareMaterial(repo.root, ["src", "vendor"]);
    expect(material.commit).toBe(commit);
    expect(material.paths).toEqual(["src", "vendor"]);
    expect(material.prompt.startsWith(INSTRUCTIONS.trimEnd())).toBe(true);
    expect(material.prompt).toContain(`- The contract's version: ${CONTRACT_VERSION}\n`);
    expect(material.prompt).toContain(`- The commit: ${commit}\n`);
    expect(material.prompt).toContain("## The paths\n\n- `src`\n- `vendor`\n");
    const scanned = scannedIn(material.prompt);
    expect(scanned.scanned.commit).toBe(commit);
    expect(scanned.items.map((item: { id: string }) => item.id)).toEqual([
      "workaround:src/a.ts:up/stream#7",
      "copied-code:vendor/thing:copy",
    ]);
    expect(material.items).toBe(2);
  });

  it("reads the whole repo when the run names no paths", async () => {
    const repo = await sampleRepo();
    const material = await prepareMaterial(repo.root, []);
    expect(material.prompt).toContain("## The paths\n\n- the whole repository\n");
    expect(scannedIn(material.prompt).items).toHaveLength(3);
  });

  it("gives the same bytes on every run", async () => {
    const repo = await sampleRepo();
    const first = await prepareMaterial(repo.root, ["src"]);
    const second = await prepareMaterial(repo.root, ["src"]);
    expect(second.prompt).toBe(first.prompt);
    expect(second.schema).toBe(first.schema);
  });

  it("fences the scan's result longer than any run of backticks it quotes", async () => {
    const repo = await makeRepo({ "a.ts": "// ```` up/stream#7\nconst a = 1;\n" });
    const material = await prepareMaterial(repo.root, []);
    expect(material.prompt).toContain("\n`````json\n");
    expect(scannedIn(material.prompt).items).toHaveLength(1);
  });

  it("refuses paths before scanning, and a checkout with no commit", async () => {
    const repo = await sampleRepo();
    await expect(prepareMaterial(repo.root, ["missing"])).rejects.toThrow(PathsRefused);
    const empty = await makeRepo({ "a.ts": "const a = 1;\n" }, { commit: false });
    empty.git("add", "-A");
    await expect(prepareMaterial(empty.root, [])).rejects.toThrow(ScanRefused);
  });
});

describe("the answer form", () => {
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(ANSWER_SCHEMA);
  const commit = "0123456789abcdef0123456789abcdef01234567";
  const origin = { owner: "up", repo: "stream", path: "lib/thing.js" };
  const workaround = {
    type: "workaround",
    file: "src/a.ts",
    place: { start: 3, end: 5 },
    what: "the timer firing twice",
    link: { owner: "up", repo: "stream", number: 7, written: { file: "src/a.ts", line: 2 } },
    why: "the comment above says the timer fires twice until upstream fixes it",
  };
  const answer = (entries: unknown[]) => ({ version: CONTRACT_VERSION, commit, entries });

  it("takes the three entry types, and an empty answer", () => {
    const entries = [
      workaround,
      { ...workaround, link: null },
      { type: "copied-code", file: "src/b.ts", place: null, origin, why: "a header names it" },
      { type: "copied-code", file: "src/c.ts", place: { start: 1, end: 9 }, origin, why: "x" },
      { type: "origin", id: "copied-code:vendor/thing:copy", origin, why: "the code is it" },
      {
        type: "origin",
        id: "copied-code:vendor/whole:copy",
        origin: { ...origin, path: "" },
        why: "the directory is the whole repository",
      },
    ];
    expect(validate(answer(entries)), JSON.stringify(validate.errors)).toBe(true);
    expect(validate(answer([]))).toBe(true);
    expect(validate({ ...answer([]), commit: "a".repeat(64) })).toBe(true);
  });

  it.each([
    ["another version", { ...answer([]), version: CONTRACT_VERSION + 1 }],
    ["a short commit", { ...answer([]), commit: "abc123" }],
    ["no entries", { version: CONTRACT_VERSION, commit }],
    ["a field of its own", { ...answer([]), note: "hi" }],
    ["an entry with no why", answer([{ ...workaround, why: undefined }])],
    ["a why of two lines", answer([{ ...workaround, why: "one\ntwo" }])],
    ["an empty what", answer([{ ...workaround, what: "  " }])],
    [
      "a link not saying where it is written",
      answer([{ ...workaround, link: { owner: "up", repo: "stream", number: 7 } }]),
    ],
    ["a place at line 0", answer([{ ...workaround, place: { start: 0, end: 1 } }])],
    ["a workaround with no place", answer([{ ...workaround, place: null }])],
    [
      "an origin with no path",
      answer([{ type: "origin", id: "x", origin: { owner: "up", repo: "stream" }, why: "y" }]),
    ],
    ["an unknown entry type", answer([{ ...workaround, type: "patch" }])],
  ])("refuses %s", (_, value) => {
    expect(validate(JSON.parse(JSON.stringify(value)))).toBe(false);
  });
});

describe("the instructions", () => {
  it("name no model and no tool of one agent runner", () => {
    expect(INSTRUCTIONS).not.toMatch(/claude|anthropic|openai|gpt|gemini|codex|copilot|cursor/i);
    expect(INSTRUCTIONS).not.toMatch(/`(?:Read|Grep|Glob|Bash|Edit|Write|WebFetch)`/);
  });
});

describe("the before action", () => {
  it("writes the prompt and the schema outside the checkout and gives their paths", async () => {
    const repo = await sampleRepo();
    const runnerTemp = await tempDir();
    const output = join(await tempDir(), "output");
    await writeFile(output, "");
    const env = { INPUT_PATHS: "src\n", RUNNER_TEMP: runnerTemp, GITHUB_OUTPUT: output };
    const result = await beforeAction(env, repo.root);
    expect(relative(runnerTemp, result.prompt).startsWith("..")).toBe(false);
    expect(relative(repo.root, result.prompt).startsWith("..")).toBe(true);
    expect(await readFile(result.prompt, "utf8")).toBe(result.material.prompt);
    expect(JSON.parse(await readFile(result.schema, "utf8"))).toEqual(ANSWER_SCHEMA);
    expect(outputsOf(await readFile(output, "utf8"))).toEqual({
      prompt: result.prompt,
      schema: result.schema,
    });
    expect(repo.git("status", "--porcelain", "--ignored")).toBe("");
  });

  it("fails on a path that cannot be read, writing nothing", async () => {
    const repo = await sampleRepo();
    const output = join(await tempDir(), "output");
    await writeFile(output, "");
    const env = {
      INPUT_PATHS: "../elsewhere",
      RUNNER_TEMP: await tempDir(),
      GITHUB_OUTPUT: output,
    };
    await expect(beforeAction(env, repo.root)).rejects.toThrow("../elsewhere leaves the repo");
    expect(await readFile(output, "utf8")).toBe("");
  });
});

describe("the committed bundle", () => {
  it("runs as the action, giving the same prompt as the source", async () => {
    const repo = await sampleRepo();
    const output = join(await tempDir(), "output");
    await writeFile(output, "");
    const env = { INPUT_PATHS: "src", RUNNER_TEMP: await tempDir(), GITHUB_OUTPUT: output };
    const run = await runBundle(repo.root, env);
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("1 item of the scan under src.");
    const outputs = outputsOf(await readFile(output, "utf8"));
    const material = await prepareMaterial(repo.root, ["src"]);
    expect(await readFile(outputs.prompt ?? "", "utf8")).toBe(material.prompt);
    expect(await readFile(outputs.schema ?? "", "utf8")).toBe(material.schema);
  });

  it("fails the step with the error", async () => {
    const repo = await sampleRepo();
    const run = await runBundle(repo.root, { INPUT_PATHS: "/abs", RUNNER_TEMP: await tempDir() });
    expect(run.code).toBe(1);
    expect(run.stdout).toContain("::error::The paths cannot be read: /abs is absolute");
  });
});

/** The outputs an action set in GitHub's output file. */
function outputsOf(text: string): Record<string, string> {
  const outputs: Record<string, string> = {};
  for (const match of text.matchAll(/^([\w-]+)<<(\S+)\n([\s\S]*?)\n\2$/gm)) {
    outputs[match[1] ?? ""] = match[3] ?? "";
  }
  return outputs;
}

function runBundle(cwd: string, env: Record<string, string>) {
  return new Promise<{ code: number; stdout: string }>((resolvePromise) => {
    execFile(
      process.execPath,
      [BUNDLE],
      { cwd, env: { PATH: process.env.PATH ?? "", ...env } },
      (error, stdout) => {
        const code = error === null ? 0 : typeof error.code === "number" ? error.code : -1;
        resolvePromise({ code, stdout });
      },
    );
  });
}
