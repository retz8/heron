import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { afterAction, CONTRACT_VERSION, scanRepo } from "../src/index.js";
import { type Fixtures, standInGitHub } from "./helpers/github.js";
import { type Files, makeRepo, type TestRepo, tempDir } from "./helpers/repo.js";
import { lines } from "./helpers/workarounds.js";

const BUNDLE = resolve(import.meta.dirname, "../actions/after/index.js");

/** A repo holding `files`, its `origin` at `github.com/own/repo`. */
async function repoWith(files: Files): Promise<TestRepo> {
  const repo = await makeRepo(files);
  repo.git("remote", "add", "origin", "https://github.com/own/repo.git");
  return repo;
}

const head = (repo: TestRepo) => repo.git("rev-parse", "HEAD").trim();

interface Setup {
  readonly repo: TestRepo;
  readonly entries: unknown[];
  readonly fixtures?: Fixtures;
  readonly paths?: string;
  readonly answer?: unknown;
}

/** Runs the after action on a repo with an answer of `entries`, against a stand-in GitHub. */
async function runAfter(setup: Setup) {
  const github = await standInGitHub(setup.fixtures);
  const dir = await tempDir();
  const answerFile = join(dir, "answer.json");
  const summary = join(dir, "summary.md");
  await writeFile(summary, "");
  const answer = setup.answer ?? {
    version: CONTRACT_VERSION,
    commit: head(setup.repo),
    entries: setup.entries,
  };
  await writeFile(answerFile, JSON.stringify(answer));
  const env = envFor(github.url, answerFile, summary, setup.paths ?? "");
  const sleeps: number[] = [];
  const output = await afterAction(env, setup.repo.root, {
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  const read = (path: string) => readFile(join(setup.repo.root, path), "utf8");
  return { output, github, summary: await readFile(summary, "utf8"), sleeps, read, env };
}

function envFor(api: string, answer: string, summary: string, paths: string) {
  return {
    INPUT_ANSWER: answer,
    INPUT_PATHS: paths,
    INPUT_TOKEN: "test-token",
    GITHUB_API_URL: api,
    GITHUB_SERVER_URL: "https://github.com",
    GITHUB_REPOSITORY: "own/repo",
    GITHUB_REF: "refs/heads/main",
    GITHUB_RUN_ID: "42",
    GITHUB_RUN_ATTEMPT: "2",
    GITHUB_STEP_SUMMARY: summary,
  };
}

const UPSTREAM: Fixtures = {
  repos: { "up/stream": { fullName: "Up/Stream", issues: { 7: "issue", 8: "pull" } } },
};

/** A file whose code works around an upstream bug, the issue written in a string below it. */
const TIMER = lines(
  "export function start(tick: () => void) {",
  "  let first = true;",
  "  setInterval(() => {",
  "    if (first) return void (first = false);",
  "    tick();",
  "  }, 10);",
  "}",
  'const ISSUE = "https://github.com/up/stream/issues/7";',
);

const timerEntry = (link: unknown = timerLink) => ({
  type: "workaround",
  file: "src/timer.ts",
  place: { start: 2, end: 6 },
  what: "the first tick firing twice",
  link,
  why: "the first tick is skipped, and the issue is named below",
});
const timerLink = {
  owner: "up",
  repo: "stream",
  number: 7,
  written: { file: "src/timer.ts", line: 8 },
};

describe("the after action", () => {
  it("writes a workaround's trace with its link, and opens the draft pull request", async () => {
    const repo = await repoWith({ "src/timer.ts": TIMER });
    const commit = head(repo);
    const { output, github, summary, read } = await runAfter({
      repo,
      entries: [timerEntry()],
      fixtures: UPSTREAM,
    });
    const trace =
      "workaround for the first tick firing twice — https://github.com/Up/Stream/issues/7";
    expect((await read("src/timer.ts")).split("\n").slice(0, 3)).toEqual([
      "export function start(tick: () => void) {",
      `  // ${trace}`,
      "  let first = true;",
    ]);
    expect(output.traces).toEqual([
      {
        file: "src/timer.ts",
        line: 2,
        text: trace,
        why: "the first tick is skipped, and the issue is named below",
      },
    ]);
    expect(output.leftOut).toEqual([]);

    const { blobs, trees, commits, refs, pulls } = github.made;
    expect(blobs.map((blob) => blob.content)).toEqual([await read("src/timer.ts")]);
    expect(trees).toEqual([
      {
        base_tree: repo.git("rev-parse", "HEAD^{tree}").trim(),
        tree: [{ path: "src/timer.ts", mode: "100644", type: "blob", sha: blobs[0]?.sha }],
      },
    ]);
    expect(commits).toEqual([
      {
        message: "Heron: traces for the whole repository",
        tree: expect.any(String),
        parents: [commit],
      },
    ]);
    expect(refs).toEqual([{ ref: "refs/heads/heron/traces-42-2", sha: expect.any(String) }]);
    expect(pulls).toEqual([
      {
        title: "Heron: traces for the whole repository",
        head: "heron/traces-42-2",
        base: "main",
        body: output.description,
        draft: true,
      },
    ]);
    expect(output.pullRequest?.url).toBe("https://github.com/own/repo/pull/1");
    expect(summary).toBe(`${output.description}\n`);
    expect(output.description).toContain(`- Commit scanned: \`${commit}\``);
    expect(output.description).toContain("- Paths read: the whole repository");
    expect(output.description).toContain(`- \`src/timer.ts\`, line 2: \`${trace}\``);
    expect(github.calls.every((call) => call.authorization === "Bearer test-token")).toBe(true);
  });

  it("names the paths read in the title and the description", async () => {
    const repo = await repoWith({ "src/timer.ts": TIMER, "lib/other.ts": "export {};\n" });
    const { github, output } = await runAfter({
      repo,
      entries: [timerEntry()],
      fixtures: UPSTREAM,
      paths: "src\nlib/other.ts",
    });
    expect(github.made.pulls[0]?.title).toBe("Heron: traces for src, lib/other.ts");
    expect(output.description).toContain("- Paths read: `src`, `lib/other.ts`");
  });

  it("drops a link that is not written where the answer says, is the project's own, or is not found", async () => {
    const repo = await repoWith({
      "src/timer.ts": TIMER,
      "src/own.ts": lines("let a = 1;", 'const OWN = "own/repo#3";'),
      "src/gone.ts": lines("let b = 2;", 'const GONE = "up/stream#99";'),
    });
    const { output, read } = await runAfter({
      repo,
      fixtures: UPSTREAM,
      entries: [
        timerEntry({ ...timerLink, written: { file: "src/timer.ts", line: 7 } }),
        {
          type: "workaround",
          file: "src/own.ts",
          place: { start: 1, end: 1 },
          what: "our own bug",
          link: { owner: "Own", repo: "Repo", number: 3, written: { file: "src/own.ts", line: 2 } },
          why: "it names our issue",
        },
        {
          type: "workaround",
          file: "src/gone.ts",
          place: { start: 1, end: 1 },
          what: "a deleted issue",
          link: {
            owner: "up",
            repo: "stream",
            number: 99,
            written: { file: "src/gone.ts", line: 2 },
          },
          why: "it names an issue",
        },
      ],
    });
    expect((await read("src/timer.ts")).split("\n")[1]).toBe(
      "  // workaround for the first tick firing twice",
    );
    expect((await read("src/own.ts")).split("\n")[0]).toBe("// workaround for our own bug");
    expect((await read("src/gone.ts")).split("\n")[0]).toBe("// workaround for a deleted issue");
    expect(output.dropped).toEqual([
      {
        file: "src/timer.ts",
        line: 2,
        link: "up/stream#7",
        why: "it is not written on src/timer.ts line 7",
      },
      {
        file: "src/own.ts",
        line: 1,
        link: "Own/Repo#3",
        why: "it is in the project's own repository",
      },
      {
        file: "src/gone.ts",
        line: 1,
        link: "up/stream#99",
        why: "it is not found with the run's token",
      },
    ]);
    expect(output.description).toContain("## Links dropped from the traces");
    expect(output.description).toContain(
      "- `up/stream#99`, from the trace on `src/gone.ts` line 1: it is not found with the run's token.",
    );
  });

  it("opens no pull request when no entry can be written, and lists what was dropped", async () => {
    const repo = await repoWith({ "src/timer.ts": TIMER });
    const { output, github, summary } = await runAfter({
      repo,
      entries: [{ ...timerEntry(), file: "src/missing.ts" }],
    });
    expect(output.pullRequest).toBeUndefined();
    expect(github.calls.filter((call) => call.method === "POST")).toEqual([]);
    expect(summary).toContain("No pull request was opened: no entry could be written.");
    expect(summary).toContain(
      "- Entry 1, the workaround in `src/missing.ts`, lines 2–6: src/missing.ts is not a tracked file.",
    );
    expect(repo.git("status", "--porcelain")).toBe("");
  });
});

describe("the answer", () => {
  it.each([
    ["is not JSON", "{", "The answer is not JSON"],
    [
      "does not keep the form",
      { version: CONTRACT_VERSION, commit: "x", entries: [] },
      "does not keep the answer form",
    ],
    [
      "is written to another version",
      { version: CONTRACT_VERSION + 1, commit: "x", entries: [] },
      `written to the contract's version ${CONTRACT_VERSION + 1}`,
    ],
  ])("fails the run when it %s", async (_, answer, message) => {
    const repo = await repoWith({ "a.ts": "let a;\n" });
    const github = await standInGitHub();
    const dir = await tempDir();
    const file = join(dir, "answer.json");
    await writeFile(file, typeof answer === "string" ? answer : JSON.stringify(answer));
    const env = envFor(github.url, file, join(dir, "summary.md"), "");
    await expect(afterAction(env, repo.root)).rejects.toThrow(message);
    expect(github.calls).toEqual([]);
  });

  it("fails the run when it is missing, or written for another commit", async () => {
    const repo = await repoWith({ "a.ts": "let a;\n" });
    const github = await standInGitHub();
    const dir = await tempDir();
    const env = envFor(github.url, join(dir, "none.json"), "", "");
    await expect(afterAction(env, repo.root)).rejects.toThrow("cannot be read (ENOENT)");
    const file = join(dir, "answer.json");
    const other = "0".repeat(40);
    await writeFile(
      file,
      JSON.stringify({ version: CONTRACT_VERSION, commit: other, entries: [] }),
    );
    await expect(afterAction({ ...env, INPUT_ANSWER: file }, repo.root)).rejects.toThrow(
      `written for the commit ${other}, and the after action scanned ${head(repo)}`,
    );
  });
});

describe("the committed bundle", () => {
  it("runs as the action, opening the pull request", async () => {
    const repo = await repoWith({ "src/timer.ts": TIMER });
    const github = await standInGitHub(UPSTREAM);
    const dir = await tempDir();
    const answer = join(dir, "answer.json");
    await writeFile(
      answer,
      JSON.stringify({ version: CONTRACT_VERSION, commit: head(repo), entries: [timerEntry()] }),
    );
    const summary = join(dir, "summary.md");
    await writeFile(summary, "");
    const run = await runBundle(repo.root, envFor(github.url, answer, summary, ""));
    expect(run.stdout).toContain(
      "Heron opened https://github.com/own/repo/pull/1 with 1 trace; 0 entries left out.",
    );
    expect(run.code).toBe(0);
    expect(github.made.pulls).toHaveLength(1);
    expect(await readFile(summary, "utf8")).toContain("## Traces written");
  });

  it("fails the step with the error", async () => {
    const repo = await repoWith({ "a.ts": "let a;\n" });
    const run = await runBundle(repo.root, {
      INPUT_ANSWER: "/nowhere.json",
      INPUT_TOKEN: "t",
      GITHUB_REPOSITORY: "own/repo",
      GITHUB_REF: "refs/heads/main",
      GITHUB_RUN_ID: "1",
    });
    expect(run.code).toBe(1);
    expect(run.stdout).toContain("::error::The answer file /nowhere.json cannot be read (ENOENT).");
  });
});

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

const PAD = lines("module.exports = function pad(s, n) {", "  return String(s).padStart(n);", "};");

/** `left/pad`'s history of `index.js`, newest first: the copy is the version at `c2`. */
const padHistory = (copy: string) => [
  { commit: "c3".padEnd(40, "0"), content: `${copy}// newer\n` },
  { commit: "c2".padEnd(40, "0"), content: copy },
  { commit: "c1".padEnd(40, "0"), content: "module.exports = 1;\n" },
];

const padEntry = (place: unknown = null) => ({
  type: "copied-code",
  file: "lib/pad.js",
  place,
  origin: { owner: "left", repo: "pad", path: "index.js" },
  why: "the function is left-pad's own",
});

describe("a copy's trace", () => {
  it("is pinned at the newest commit whose blob is the copy's", async () => {
    const repo = await repoWith({ "lib/pad.js": PAD });
    const { output, read, github } = await runAfter({
      repo,
      entries: [padEntry()],
      fixtures: {
        repos: { "left/pad": { fullName: "Left/pad", history: { "index.js": padHistory(PAD) } } },
      },
    });
    const pinned = `copied from https://github.com/Left/pad/blob/${"c2".padEnd(40, "0")}/index.js`;
    expect((await read("lib/pad.js")).split("\n")[0]).toBe(`// ${pinned}`);
    expect(output.traces).toEqual([
      {
        file: "lib/pad.js",
        line: 1,
        text: pinned,
        why: "the function is left-pad's own",
        copy: {},
      },
    ]);
    expect(output.description).toContain(
      "The original's commit was found: the link is pinned at it.",
    );
    const contents = github.calls.filter((call) => call.path.includes("/contents"));
    expect(contents.map((call) => call.query.ref?.slice(0, 2))).toEqual(["c3", "c2"]);
  });

  it("gets HEAD when no version is the copy, with why", async () => {
    const repo = await repoWith({ "lib/pad.js": PAD });
    const { output, read } = await runAfter({
      repo,
      entries: [padEntry()],
      fixtures: { repos: { "left/pad": { history: { "index.js": padHistory("other\n") } } } },
    });
    expect((await read("lib/pad.js")).split("\n")[0]).toBe(
      "// copied from https://github.com/left/pad/blob/HEAD/index.js",
    );
    expect(output.traces[0]?.copy).toEqual({
      notPinned:
        "no version of index.js in the history of left/pad's default branch is the same as the copy",
    });
  });

  it("walks the history page by page", async () => {
    const repo = await repoWith({ "lib/pad.js": PAD });
    const { output } = await runAfter({
      repo,
      entries: [padEntry()],
      fixtures: {
        pageSize: 1,
        repos: { "left/pad": { history: { "index.js": padHistory(PAD) } } },
      },
    });
    expect(output.traces[0]?.text).toContain(`/blob/${"c2".padEnd(40, "0")}/`);
  });

  it("stops the walk early, keeping enough calls for the rest of the run", async () => {
    const repo = await repoWith({ "lib/pad.js": PAD });
    const { output, github } = await runAfter({
      repo,
      entries: [padEntry()],
      // The repo, the history and the newest version leave five calls, what the blob, the tree,
      // the commit, the branch and the pull request need.
      fixtures: {
        remaining: (calls) => 7 - calls,
        repos: { "left/pad": { history: { "index.js": padHistory(PAD) } } },
      },
    });
    expect(output.traces[0]?.text).toContain("/blob/HEAD/index.js");
    expect(output.traces[0]?.copy?.notPinned).toBe(
      "the history was not walked to its end, so that enough calls to GitHub remain for the rest of the run",
    );
    expect(github.made.pulls).toHaveLength(1);
  });

  it("is not walked for a copy that is part of a file", async () => {
    const repo = await repoWith({
      "lib/util.js": lines(
        "const a = 1;",
        "function pad(s, n) {",
        "  return String(s).padStart(n);",
        "}",
      ),
    });
    const { output, read, github } = await runAfter({
      repo,
      entries: [{ ...padEntry({ start: 2, end: 4 }), file: "lib/util.js" }],
      fixtures: { repos: { "left/pad": { history: { "index.js": padHistory(PAD) } } } },
    });
    expect((await read("lib/util.js")).split("\n")[1]).toBe(
      "// copied from https://github.com/left/pad/blob/HEAD/index.js",
    );
    expect(output.traces[0]?.copy?.notPinned).toBe(
      "the commit was not looked for, because the copy is part of a file",
    );
    expect(github.calls.filter((call) => call.path.includes("/contents"))).toHaveLength(1);
  });

  it("says when the original's path is no longer on the default branch", async () => {
    const repo = await repoWith({ "lib/pad.js": PAD });
    const { output } = await runAfter({
      repo,
      entries: [padEntry()],
      fixtures: {
        repos: {
          "left/pad": {
            history: { "index.js": [{ commit: "c4".padEnd(40, "0") }, ...padHistory(PAD)] },
          },
        },
      },
    });
    expect(output.traces[0]?.copy?.gone).toBe(
      "The original's path, index.js, is no longer on left/pad's default branch",
    );
    expect(output.traces[0]?.text).toContain(`/blob/${"c2".padEnd(40, "0")}/`);
  });

  it("is left out when its origin does not exist", async () => {
    const repo = await repoWith({ "lib/pad.js": PAD, "lib/two.js": PAD });
    const { output } = await runAfter({
      repo,
      entries: [
        padEntry(),
        { ...padEntry(), file: "lib/two.js", origin: { owner: "no", repo: "where", path: "x.js" } },
      ],
      fixtures: { repos: { "left/pad": { history: {} } } },
    });
    expect(output.pullRequest).toBeUndefined();
    expect(output.leftOut.map(({ number, why }) => [number, why])).toEqual([
      [1, "its origin does not exist: index.js is in no commit of left/pad's default branch"],
      [2, "its origin does not exist: the repository no/where is not found with the run's token"],
    ]);
  });

  it("gives an origin to a copy the scan finds with none, after a shebang", async () => {
    const copy = lines("#!/usr/bin/env node", "console.log(1);");
    const repo = await repoWith({ "vendor/tool.js": copy, "vendor/dir/index.js": "1;\n" });
    const { output, read } = await runAfter({
      repo,
      entries: [
        {
          type: "origin",
          id: "copied-code:vendor/tool.js:copy",
          origin: { owner: "left", repo: "pad", path: "index.js" },
          why: "the tool is left-pad's",
        },
      ],
      fixtures: { repos: { "left/pad": { history: { "index.js": padHistory(copy) } } } },
    });
    expect((await read("vendor/tool.js")).split("\n").slice(0, 2)).toEqual([
      "#!/usr/bin/env node",
      `// copied from https://github.com/left/pad/blob/${"c2".padEnd(40, "0")}/index.js`,
    ]);
    expect(output.traces.map((trace) => [trace.file, trace.line])).toEqual([["vendor/tool.js", 2]]);
    const rescanned = await scanRepo(repo.root);
    const item = rescanned.items.find((i) => i.id === "copied-code:vendor/tool.js:copy");
    expect((item?.facts as { origins?: unknown[] } | undefined)?.origins).toHaveLength(1);
  });
});

const origins = (result: Awaited<ReturnType<typeof scanRepo>>, id: string) =>
  ((result.items.find((i) => i.id === id)?.facts ?? {}) as { origins?: unknown[] }).origins;

const dirEntry = (file: string, path = "lib") => ({
  type: "copied-code",
  file,
  place: null,
  origin: { owner: "left", repo: "pad", path },
  why: "the directory is left-pad's lib",
});

/** `left/pad`'s history of `lib`, newest first: the copy is the version at `d2`. */
const libHistory = (tree: string) => [
  { commit: "d3".padEnd(40, "0"), tree: "e".repeat(40) },
  { commit: "d2".padEnd(40, "0"), tree },
];

describe("a copied directory's trace", () => {
  it("creates the directory's README.md, its link pinned where the tree matched", async () => {
    const repo = await repoWith({ "vendor/dir/index.js": "1;\n" });
    const tree = repo.git("rev-parse", "HEAD:vendor/dir").trim();
    const { output, read, github } = await runAfter({
      repo,
      entries: [
        {
          type: "origin",
          id: "copied-code:vendor/dir:copy",
          origin: { owner: "left", repo: "pad", path: "lib" },
          why: "the directory is left-pad's lib",
        },
      ],
      fixtures: { repos: { "left/pad": { history: { lib: libHistory(tree) } } } },
    });
    const trace = `copied from https://github.com/left/pad/tree/${"d2".padEnd(40, "0")}/lib`;
    expect(output.leftOut).toEqual([]);
    expect(await read("vendor/dir/README.md")).toBe(`${trace}\n`);
    expect(output.traces).toEqual([
      {
        file: "vendor/dir/README.md",
        line: 1,
        text: trace,
        why: "the directory is left-pad's lib",
        copy: {},
      },
    ]);
    const rescanned = await scanRepo(repo.root);
    expect(origins(rescanned, "copied-code:vendor/dir:copy")).toEqual([
      {
        signal: "readme",
        link: `https://github.com/left/pad/tree/${"d2".padEnd(40, "0")}/lib`,
        written: { file: "vendor/dir/README.md", lines: { start: 1, end: 1 } },
      },
    ]);
    expect(github.made.blobs.map((blob) => blob.content)).toEqual([`${trace}\n`]);
    expect(github.made.trees).toEqual([
      expect.objectContaining({
        tree: [expect.objectContaining({ path: "vendor/dir/README.md", mode: "100644" })],
      }),
    ]);
  });

  it("appends to an existing README as its own paragraph, keeping its line ending and BOM", async () => {
    const repo = await repoWith({
      "lib/fmt/README.md": "\uFEFF# fmt\r\n\r\nA formatter.",
      "lib/fmt/a.js": "a\n",
    });
    const { output, read } = await runAfter({
      repo,
      entries: [dirEntry("lib/fmt")],
      fixtures: { repos: { "left/pad": { history: { lib: libHistory("f".repeat(40)) } } } },
    });
    const trace = "copied from https://github.com/left/pad/tree/HEAD/lib";
    expect(await read("lib/fmt/README.md")).toBe(
      `\uFEFF# fmt\r\n\r\nA formatter.\r\n\r\n${trace}\r\n`,
    );
    expect(output.traces.map((t) => [t.file, t.line, t.copy?.notPinned])).toEqual([
      [
        "lib/fmt/README.md",
        5,
        "no version of lib in the history of left/pad's default branch is the same as the copy",
      ],
    ]);
    expect(origins(await scanRepo(repo.root), "copied-code:lib/fmt:copy")).toHaveLength(1);
  });

  it("adds no blank line where the README already ends with one", async () => {
    const repo = await repoWith({ "lib/fmt/README": "fmt\n\n", "lib/fmt/a.js": "a\n" });
    const { read } = await runAfter({
      repo,
      entries: [dirEntry("lib/fmt")],
      fixtures: { repos: { "left/pad": { history: { lib: libHistory("f".repeat(40)) } } } },
    });
    expect(await read("lib/fmt/README")).toBe(
      "fmt\n\ncopied from https://github.com/left/pad/tree/HEAD/lib\n",
    );
  });

  it("writes in README.md among several READMEs, and in the only one when it is not", async () => {
    const repo = await repoWith({
      "a/README.zh.md": "zh\n",
      "a/readme.MD": "main\n",
      "a/README": "plain\n",
      "a/x.js": "x\n",
      "b/README.zh.md": "zh\n",
      "b/x.js": "x\n",
    });
    const history = { lib: libHistory("f".repeat(40)) };
    const { output } = await runAfter({
      repo,
      entries: [dirEntry("a"), dirEntry("b")],
      fixtures: { repos: { "left/pad": { history } } },
    });
    expect(output.traces.map((t) => t.file)).toEqual(["a/readme.MD", "b/README.zh.md"]);
  });

  it("links a whole repository's root, pinned where its root tree matched", async () => {
    const repo = await repoWith({ "vendor/pad/index.js": "1;\n" });
    const tree = repo.git("rev-parse", "HEAD:vendor/pad").trim();
    const { output, read, github } = await runAfter({
      repo,
      entries: [
        {
          type: "origin",
          id: "copied-code:vendor/pad:copy",
          origin: { owner: "left", repo: "pad", path: "" },
          why: "the directory is the whole of left-pad",
        },
      ],
      fixtures: { repos: { "left/pad": { history: { "": libHistory(tree) } } } },
    });
    const trace = `copied from https://github.com/left/pad/tree/${"d2".padEnd(40, "0")}`;
    expect(output.leftOut).toEqual([]);
    expect(await read("vendor/pad/README.md")).toBe(`${trace}\n`);
    const commits = github.calls.find((call) => call.path === "/repos/left/pad/commits");
    expect(commits?.query.path).toBeUndefined();
  });

  it("leaves out a whole repository named as a copied file's origin", async () => {
    const repo = await repoWith({ "lib/pad.js": PAD });
    const { output } = await runAfter({
      repo,
      entries: [{ ...padEntry(), origin: { owner: "left", repo: "pad", path: "" } }],
      fixtures: { repos: { "left/pad": { history: { "": libHistory("f".repeat(40)) } } } },
    });
    expect(output.leftOut.map(({ why }) => why)).toEqual([
      "its origin's empty path names its repository's root, a directory, and the copy is a file",
    ]);
  });

  it("leaves out a README named as a copied file", async () => {
    const repo = await repoWith({ "lib/fmt/README.md": "fmt\n" });
    const { output } = await runAfter({
      repo,
      entries: [{ ...padEntry(), file: "lib/fmt/README.md" }],
      fixtures: { repos: { "left/pad": { history: { "index.js": padHistory(PAD) } } } },
    });
    expect(output.leftOut.map(({ why }) => why)).toEqual([
      "a README's copy line gives its directory's origin, so a README is not a copied file",
    ]);
  });

  it("takes away a README it created when the scan run again finds another item changed", async () => {
    const repo = await repoWith({
      "lib/x/a.js": lines("// Copied from https://example.com/a", "a"),
      "lib/x/b.js": "b\n",
    });
    const { output } = await runAfter({
      repo,
      entries: [dirEntry("lib/x")],
      fixtures: { repos: { "left/pad": { history: { lib: libHistory("f".repeat(40)) } } } },
    });
    expect(output.pullRequest).toBeUndefined();
    expect(output.leftOut.map(({ why }) => why)).toEqual([
      "after the traces were written, the scan's item copied-code:lib/x/a.js:copy is gone; the file was put back",
    ]);
    expect(repo.git("status", "--porcelain")).toBe("");
  });
});

const work = (file: string, start: number, end: number, what = "an upstream bug") => ({
  type: "workaround",
  file,
  place: { start, end },
  what,
  link: null,
  why: "the code says so",
});

describe("an entry left out", () => {
  it("is listed with why, and the others are written", async () => {
    const repo = await repoWith({
      "src/ok.ts": lines("let a = 1;", "let b = 2;"),
      "src/linked.ts": lines("// see up/stream#9", "run();"),
      "src/template.ts": lines("const t = `", "inside", "`;"),
      "src/style.css": lines(".a { color: red; }"),
      "package.json": lines("{", '  "name": "x"', "}"),
      ".github/workflows/ci.yml": lines("on: push"),
      "action.yml": lines("name: x"),
      "vendor/dir/index.js": "1;\n",
    });
    const { output, read } = await runAfter({
      repo,
      fixtures: UPSTREAM,
      entries: [
        work("src/ok.ts", 2, 2),
        work("src/ok.ts", 2, 2),
        work("src/ok.ts", 2, 2, "another upstream bug"),
        work("src/linked.ts", 1, 2),
        work("src/template.ts", 2, 2),
        work("src/style.css", 1, 1, "a comment ending */ early"),
        work("package.json", 2, 2),
        work(".github/workflows/ci.yml", 1, 1),
        work("action.yml", 1, 1),
        work("src/ok.ts", 2, 9),
        work("src/ok.ts", 2, 1),
        { ...padEntry(), file: "vendor/dir/index.js" },
        { ...padEntry({ start: 1, end: 1 }), file: "vendor/dir" },
        { type: "origin", id: "copied-code:nothing:copy", origin: padEntry().origin, why: "x" },
        {
          type: "origin",
          id: "workaround:src/linked.ts:up/stream#9",
          origin: padEntry().origin,
          why: "x",
        },
      ],
    });
    expect(output.leftOut.map(({ number, why }) => `${number}: ${why}`)).toEqual([
      "2: it repeats entry 1",
      "4: the scan already covers its place: workaround:src/linked.ts:up/stream#9",
      "5: a trace cannot be written: line 2 begins inside a string or a comment",
      "6: a trace cannot be written: the trace's text holds */, which closes the file's comments",
      "7: a trace cannot be written: the file's type has no comment syntax Heron writes in",
      "8: .github/workflows/ci.yml is a workflow file, which Heron never touches",
      "9: action.yml is a workflow file, which Heron never touches",
      "10: its place, lines 2–9, runs past the file's last line, 2",
      "11: its place ends before it starts",
      "12: the scan already covers its place: copied-code:vendor/dir:copy",
      "13: vendor/dir is a directory, which has no lines",
      "14: its id names no item of the scan",
      "15: its id names a workaround, not a copy",
    ]);
    expect((await read("src/ok.ts")).split("\n")).toEqual([
      "let a = 1;",
      "// workaround for an upstream bug",
      "// workaround for another upstream bug",
      "let b = 2;",
      "",
    ]);
    expect(output.traces.map((trace) => trace.line)).toEqual([2, 3]);
    expect(output.description).toContain(
      "- Entry 13, the copied code in `vendor/dir`, lines 1–1: vendor/dir is a directory, which has no lines.",
    );
  });

  it("is left out when its file lies outside the paths", async () => {
    const repo = await repoWith({ "src/ok.ts": "let a;\n", "lib/ok.ts": "let b;\n" });
    const { output } = await runAfter({
      repo,
      paths: "src",
      entries: [work("lib/ok.ts", 1, 1), work("src/ok.ts", 1, 1)],
    });
    expect(output.leftOut.map(({ why }) => why)).toEqual([
      "lib/ok.ts lies outside the paths of this run",
    ]);
    expect(output.traces).toHaveLength(1);
  });

  it("is left out, its file put back, when the scan run again finds another item changed", async () => {
    const original = lines("// see up/stream#9", "run();");
    const repo = await repoWith({ "src/joined.ts": original, "src/ok.ts": "let a;\n" });
    const { output, read, github } = await runAfter({
      repo,
      entries: [work("src/joined.ts", 2, 2), work("src/ok.ts", 1, 1)],
    });
    expect(await read("src/joined.ts")).toBe(original);
    expect(output.leftOut).toHaveLength(1);
    expect(output.leftOut[0]?.why).toMatch(
      /^after the traces were written, .*; the file was put back$/,
    );
    expect(output.leftOut[0]?.why).toContain(
      "the scan's item workaround:src/joined.ts:up/stream#9 changes",
    );
    expect(github.made.blobs.map((blob) => blob.content)).toEqual([
      lines("// workaround for an upstream bug", "let a;"),
    ]);
    expect(github.made.trees).toEqual([
      { base_tree: expect.any(String), tree: [expect.objectContaining({ path: "src/ok.ts" })] },
    ]);
  });
});

describe("a trace's comment", () => {
  it.each([
    ["a.css", lines(".a {}"), "/* workaround for an upstream bug */"],
    ["a.html", lines("<div></div>"), "<!-- workaround for an upstream bug -->"],
    ["a.yml", lines("a: 1"), "# workaround for an upstream bug"],
    ["a.py", lines("a = 1"), "# workaround for an upstream bug"],
    ["a.sql", lines("select 1;"), "-- workaround for an upstream bug"],
    ["a.ini", lines("a = 1"), "# workaround for an upstream bug"],
    ["requirements-dev.txt", lines("left-pad==1.0"), "# workaround for an upstream bug"],
  ])("is written in %s's own syntax", async (file, text, trace) => {
    const repo = await repoWith({ [file]: text });
    const { output, read } = await runAfter({ repo, entries: [work(file, 1, 1)] });
    expect(output.leftOut).toEqual([]);
    expect((await read(file)).split("\n")[0]).toBe(trace);
  });

  it("is written in a script's syntax inside markup", async () => {
    const vue = lines("<template><div /></template>", "<script>", "  const a = 1;", "</script>");
    const repo = await repoWith({ "a.vue": vue });
    const { output, read } = await runAfter({ repo, entries: [work("a.vue", 3, 3)] });
    expect(output.leftOut).toEqual([]);
    expect((await read("a.vue")).split("\n")[2]).toBe("  // workaround for an upstream bug");
  });

  it("keeps the file's line ending and its byte order mark", async () => {
    const repo = await repoWith({ "a.ts": "\uFEFFlet a = 1;\r\n  let b = 2;\r\n" });
    const { output } = await runAfter({ repo, entries: [work("a.ts", 2, 2)] });
    expect(output.leftOut).toEqual([]);
    const bytes = await readFile(join(repo.root, "a.ts"));
    expect(bytes.toString("utf8")).toBe(
      "\uFEFFlet a = 1;\r\n  // workaround for an upstream bug\r\n  let b = 2;\r\n",
    );
  });

  it("goes after a Python file's encoding line for a whole-file copy", async () => {
    const copy = lines("#!/usr/bin/env python", "# -*- coding: utf-8 -*-", "x = 1");
    const repo = await repoWith({ "tool.py": copy });
    const { output, read } = await runAfter({
      repo,
      entries: [{ ...padEntry(), file: "tool.py" }],
      fixtures: { repos: { "left/pad": { history: { "index.js": padHistory(PAD) } } } },
    });
    expect(output.leftOut).toEqual([]);
    expect((await read("tool.py")).split("\n")[2]).toBe(
      "# copied from https://github.com/left/pad/blob/HEAD/index.js",
    );
  });
});

describe("a call to GitHub", () => {
  it("is made again when GitHub asks to wait", async () => {
    const repo = await repoWith({ "src/timer.ts": TIMER });
    const { output, sleeps } = await runAfter({
      repo,
      entries: [timerEntry()],
      fixtures: {
        ...UPSTREAM,
        failures: [
          { path: /\/issues\/7$/, status: 429, headers: { "retry-after": "3" }, times: 1 },
        ],
      },
    });
    expect(sleeps).toEqual([3000]);
    expect(output.traces[0]?.text).toContain("https://github.com/Up/Stream/issues/7");
  });

  it("fails the run on any other error, and opens no pull request", async () => {
    const repo = await repoWith({ "src/timer.ts": TIMER });
    const failing = { ...UPSTREAM, failures: [{ path: /\/issues\/7$/, status: 500 }] };
    await expect(runAfter({ repo, entries: [timerEntry()], fixtures: failing })).rejects.toThrow(
      "GitHub answered 500 to GET /repos/up/stream/issues/7: stand-in 500",
    );
  });

  it("fails the run when making the pull request fails", async () => {
    const repo = await repoWith({ "src/timer.ts": TIMER });
    const failing = { ...UPSTREAM, failures: [{ method: "POST", path: /\/pulls$/, status: 422 }] };
    await expect(runAfter({ repo, entries: [timerEntry()], fixtures: failing })).rejects.toThrow(
      "GitHub answered 422 to POST /repos/own/repo/pulls: stand-in 422",
    );
  });

  it("names the repository's setting and the branch pushed when GitHub refuses the pull request for it", async () => {
    const repo = await repoWith({ "src/timer.ts": TIMER });
    const refused = {
      ...UPSTREAM,
      failures: [
        {
          method: "POST",
          path: /\/pulls$/,
          status: 403,
          message: "GitHub Actions is not permitted to create or approve pull requests.",
        },
      ],
    };
    const run = runAfter({ repo, entries: [timerEntry()], fixtures: refused });
    await expect(run).rejects.toThrow(
      /"Allow GitHub Actions to create and approve pull requests", under Settings, Actions, General, Workflow permissions, is off/,
    );
    await expect(run).rejects.toThrow(
      /on the branch heron\/traces-\d+-\d+, pushed before the refusal/,
    );
  });

  it("fails with GitHub's own error on any other refusal of the pull request", async () => {
    const repo = await repoWith({ "src/timer.ts": TIMER });
    const refused = {
      ...UPSTREAM,
      failures: [
        {
          method: "POST",
          path: /\/pulls$/,
          status: 403,
          message: "Resource not accessible by integration",
        },
      ],
    };
    await expect(runAfter({ repo, entries: [timerEntry()], fixtures: refused })).rejects.toThrow(
      "GitHub answered 403 to POST /repos/own/repo/pulls: Resource not accessible by integration",
    );
  });
});
