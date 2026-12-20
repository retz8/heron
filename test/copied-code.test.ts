import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import type { CopiedCodeFacts, Item, ScanResult } from "../src/index.js";
import { copiedCodeFinder, npmFinders, renderJson, scan } from "../src/index.js";
import { type Files, makeRepo, type TestRepo, tempDir } from "./helpers/repo.js";

async function copies(files: Files): Promise<ScanResult> {
  const repo = await makeRepo(files);
  return scan({ directory: repo.root, finders: [copiedCodeFinder] });
}

const lines = (...text: string[]) => `${text.join("\n")}\n`;
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

const units = (result: ScanResult) => result.items.map((item) => item.file);

const item = (result: ScanResult, file: string): Item | undefined =>
  result.items.find((found) => found.file === file);

const facts = (result: ScanResult, file: string) =>
  item(result, file)?.facts as CopiedCodeFacts | undefined;

const messages = (result: ScanResult) => result.warnings.map((w) => `${w.file}: ${w.message}`);

describe("where a copied-code item sits", () => {
  it("sits at the unit, keyed by the fixed word copy, a directory with no place", async () => {
    const result = await copies({ "vendor/lib/a.js": "a\n", "vendor/lib/b.js": "b\n" });
    expect(result.items).toHaveLength(1);
    const found = result.items[0];
    expect(found?.id).toBe("copied-code:vendor/lib:copy");
    expect(found?.identity).toEqual({ kind: "copied-code", file: "vendor/lib", key: "copy" });
    expect(found?.place).toBeNull();
    expect(found?.links).toEqual([]);
    expect(found?.facts).toEqual({
      unit: "directory",
      foundBy: ["vendor-directory-name"],
      origins: [],
    });
  });

  it("gives a copied file the whole file as its place", async () => {
    const result = await copies({
      "src/util.js": lines("// Copied from https://github.com/o/r/blob/main/util.js", "a", "b"),
      "vendor/one.js": "x",
    });
    expect(item(result, "src/util.js")?.place).toEqual({ start: 1, end: 3 });
    expect(item(result, "vendor/one.js")?.place).toEqual({ start: 1, end: 1 });
    expect(facts(result, "src/util.js")?.unit).toBe("file");
  });

  it("counts the lines of a copied file that is not text", async () => {
    const result = await copies({ "vendor/blob.bin": new Uint8Array([0, 1, 10, 2, 10, 3]) });
    expect(item(result, "vendor/blob.bin")?.place).toEqual({ start: 1, end: 3 });
  });

  it("makes signals that point at one path one item, listing every signal", async () => {
    const repo = await makeRepo({ "vendor/lib/a.js": "a\n" });
    repo.commit("Add lib\n\ngit-subtree-dir: vendor/lib\ngit-subtree-split: 1111");
    await repo.write({
      "vendor/lib/.gitrepo": lines("[subrepo]", "\tremote = https://github.com/o/lib.git"),
    });
    repo.commit("subrepo");
    const result = await scan({ directory: repo.root, finders: [copiedCodeFinder] });
    expect(units(result)).toEqual(["vendor/lib"]);
    expect(facts(result, "vendor/lib")?.foundBy).toEqual([
      "vendor-directory-name",
      "git-subtree",
      "git-subrepo",
    ]);
    expect(facts(result, "vendor/lib")?.origins.map((o) => o.signal)).toEqual([
      "git-subtree",
      "git-subrepo",
    ]);
  });

  it("renders a directory's absent place as null", async () => {
    const repo = await makeRepo({ "vendor/lib/a.js": "a\n" });
    const result = await scan({ directory: repo.root, finders: [copiedCodeFinder] });
    const document = JSON.parse(renderJson(result));
    expect(document.items[0].place).toBeNull();
    expect(document.items[0].file).toBe("vendor/lib");
  });
});

describe("the outermost unit only", () => {
  it("adds nothing for a copy comment, a vendor name or a subtree inside a copied directory", async () => {
    const repo = await makeRepo({
      "third_party/big/vendor/inner/x.js": "x\n",
      "third_party/big/src/copied.js": lines("// Copied from https://example.com/copied.js"),
      "third_party/big/deep/a.js": "a\n",
    });
    repo.commit("Add deep\n\ngit-subtree-dir: third_party/big/deep\ngit-subtree-split: 2222");
    const result = await scan({ directory: repo.root, finders: [copiedCodeFinder] });
    expect(units(result)).toEqual(["third_party/big"]);
    expect(facts(result, "third_party/big")).toEqual({
      unit: "directory",
      foundBy: ["vendor-directory-name"],
      origins: [],
    });
  });

  it("drops a unit found only by its vendor name when a manifest names a unit inside it", async () => {
    const result = await copies({
      "vendir.yml": lines(
        "directories:",
        "- path: vendor",
        "  contents:",
        "  - path: github.com/o/r",
        "    git: {url: https://github.com/o/r, ref: main}",
      ),
      "vendor/github.com/o/r/a.yml": "a\n",
      "vendor/github.com/p/q.go": lines("// Copied from https://example.com/q.go"),
      "vendor/github.com/p/plain.go": "p\n",
      "vendor/gitlab.com/s/x.go": "x\n",
      "third_party/libs/git/lib/.gitrepo": lines(
        "[subrepo]",
        "\tremote = https://github.com/o/lib.git",
      ),
      "third_party/libs/git/lib/a.c": "a\n",
    });
    expect(units(result)).toEqual([
      "third_party/libs/git/lib",
      "vendor/github.com/o/r",
      "vendor/github.com/p/q.go",
      "vendor/gitlab.com",
    ]);
    expect(facts(result, "vendor/github.com/o/r")?.foundBy).toEqual(["vendir"]);
    expect(facts(result, "third_party/libs/git/lib")?.foundBy).toEqual(["git-subrepo"]);
  });

  it("keeps a unit found by more than its vendor name, a manifest's unit inside adding nothing", async () => {
    const repo = await makeRepo({
      "vendor/github.com/o/r/.gitrepo": lines("[subrepo]", "\tremote = https://github.com/o/r.git"),
      "vendor/github.com/o/r/a.go": "a\n",
    });
    repo.commit("Add\n\ngit-subtree-dir: vendor/github.com\ngit-subtree-split: 1111");
    const result = await scan({ directory: repo.root, finders: [copiedCodeFinder] });
    expect(units(result)).toEqual(["vendor/github.com"]);
    expect(facts(result, "vendor/github.com")?.foundBy).toEqual([
      "vendor-directory-name",
      "git-subtree",
    ]);
  });

  it("never makes the root a unit, by a manifest or a .gitrepo, with no warning", async () => {
    const result = await copies({
      ".gitrepo": lines("[subrepo]", "\tremote = https://github.com/o/r.git"),
      "vendir.yml": lines(
        "directories:",
        "- path: .",
        "  contents:",
        "  - path: .",
        "    git: {url: https://github.com/o/r, ref: main}",
      ),
      "a.js": "a\n",
    });
    expect(result.items).toEqual([]);
    expect(result.warnings).toEqual([]);
  });
});

describe("items of other kinds inside a copied unit", () => {
  it("are still found", async () => {
    const repo = await makeRepo({
      "vendor/app/package.json": json({ name: "app", overrides: { a: "1.0.0" } }),
    });
    const result = await scan({ directory: repo.root, finders: [copiedCodeFinder, ...npmFinders] });
    expect(result.items.map((found) => found.id)).toEqual([
      "copied-code:vendor/app:copy",
      "override:vendor/app/package.json:overrides:a",
    ]);
  });
});

describe("subtree commits", () => {
  it("makes any commit's git-subtree-dir a unit, the newest commit's split and mainline carried", async () => {
    const repo = await makeRepo({ "libs/x/a.js": "a\n" });
    repo.commit(
      "Add 'libs/x/' from commit '1111'\n\ngit-subtree-dir: libs/x\ngit-subtree-mainline: 0000\ngit-subtree-split: 1111",
    );
    await repo.write({ "libs/x/b.js": "b\n" });
    repo.commit("Squashed 'libs/x/' changes\n\ngit-subtree-dir: libs/x/\ngit-subtree-split: 3333");
    const newest = repo.git("rev-parse", "HEAD").trim();
    const result = await scan({ directory: repo.root, finders: [copiedCodeFinder] });
    expect(units(result)).toEqual(["libs/x"]);
    expect(facts(result, "libs/x")).toEqual({
      unit: "directory",
      foundBy: ["git-subtree"],
      origins: [
        { signal: "git-subtree", split: "3333", mainline: null, written: { commit: newest } },
      ],
    });
  });

  it("carries the mainline when the newest commit has one", async () => {
    const repo = await makeRepo({ "libs/x/a.js": "a\n" });
    repo.commit(
      "Add\n\ngit-subtree-dir: libs/x\ngit-subtree-mainline: 0000\ngit-subtree-split: 1111",
    );
    const result = await scan({ directory: repo.root, finders: [copiedCodeFinder] });
    expect(facts(result, "libs/x")?.origins).toEqual([
      {
        signal: "git-subtree",
        split: "1111",
        mainline: "0000",
        written: { commit: repo.git("rev-parse", "HEAD").trim() },
      },
    ]);
  });

  it("gives no item for a subtree directory that no longer holds tracked files", async () => {
    const repo = await makeRepo({ "libs/x/a.js": "a\n" });
    repo.commit("Add\n\ngit-subtree-dir: libs/x\ngit-subtree-split: 1111");
    repo.git("rm", "-q", "-r", "libs/x");
    await repo.write({ "keep.txt": "k\n" });
    repo.commit("drop libs/x");
    const result = await scan({ directory: repo.root, finders: [copiedCodeFinder] });
    expect(result.items).toEqual([]);
  });
});

describe("a shallow checkout", () => {
  it("reads the history that is there, and warns once that it is cut", async () => {
    const origin = await makeRepo({ "libs/x/a.js": "a\n" });
    origin.commit("Add\n\ngit-subtree-dir: libs/x\ngit-subtree-split: 1111");
    await origin.write({ "libs/y/a.js": "a\n" });
    origin.commit("Add y\n\ngit-subtree-dir: libs/y\ngit-subtree-split: 2222");
    const clone = await shallowClone(origin);
    const result = await scan({ directory: clone, finders: [copiedCodeFinder] });
    expect(units(result)).toEqual(["libs/y"]);
    expect(result.warnings).toEqual([
      {
        file: null,
        finder: "copied-code",
        message:
          "the history is cut: this is a shallow checkout, so a copy recorded only in a subtree commit may be missing",
      },
    ]);
  });

  it("does not warn on a full checkout", async () => {
    const result = await copies({ "a.js": "a\n" });
    expect(result.warnings).toEqual([]);
  });
});

async function shallowClone(origin: TestRepo): Promise<string> {
  const target = `${await tempDir()}/clone`;
  execFileSync("git", ["clone", "-q", "--depth=1", `file://${origin.root}`, target], {
    stdio: "pipe",
  });
  return target;
}

describe("a copy line", () => {
  it("is told by its shape in any text file, past leading whitespace and punctuation", async () => {
    const result = await copies({
      "a.py": lines("# Copied from https://example.com/a.py", "x = 1"),
      "b.c": lines("/*", " * vendored FROM https://example.com/b.c", " */"),
      "c.lua": lines("-- Adapted from https://example.com/c.lua"),
      "d.md": lines("> Ported from <https://example.com/d>"),
      "e.html": lines("<!-- Taken from https://example.com/e.html -->"),
      "f.el": lines(";; Borrowed from: https://example.com/f.el"),
      "g.txt": lines("This was copied from https://example.com/g"),
      "h.txt": lines("// Copied fromage https://example.com/h"),
    });
    expect(units(result)).toEqual(["a.py", "b.c", "c.lua", "d.md", "e.html", "f.el"]);
    expect(facts(result, "d.md")?.origins).toEqual([
      {
        signal: "copy-comment",
        link: "https://example.com/d",
        written: { file: "d.md", lines: { start: 1, end: 1 } },
      },
    ]);
    expect(facts(result, "e.html")?.origins[0]).toMatchObject({
      link: "https://example.com/e.html",
    });
  });

  it("takes the link from the next line when the copy line has none", async () => {
    const result = await copies({
      "a.js": lines(
        "// Adapted from the original at",
        "// https://github.com/o/r/blob/v1/a.js.",
        "x",
      ),
      "b.js": lines("// Copied from somewhere", "// no link here"),
    });
    expect(units(result)).toEqual(["a.js"]);
    expect(facts(result, "a.js")?.origins).toEqual([
      {
        signal: "copy-comment",
        link: "https://github.com/o/r/blob/v1/a.js",
        written: { file: "a.js", lines: { start: 1, end: 2 } },
      },
    ]);
  });

  it("takes every link on the line used, on any host, as written", async () => {
    const result = await copies({
      "a.js": lines(
        "// Copied from https://gitlab.com/o/r/-/blob/main/a.js (see http://example.org/x_(y)), and https://a.example/b?c=d#e",
      ),
    });
    expect(
      facts(result, "a.js")?.origins.map((o) => (o.signal === "copy-comment" ? o.link : "")),
    ).toEqual([
      "https://gitlab.com/o/r/-/blob/main/a.js",
      "http://example.org/x_(y)",
      "https://a.example/b?c=d#e",
    ]);
  });

  it("makes a file with several copy lines one item, each line's link an origin in file order", async () => {
    const result = await copies({
      "a.js": lines(
        "// Copied from https://example.com/one",
        "x",
        "// Taken from https://example.com/two",
      ),
    });
    expect(result.items).toHaveLength(1);
    expect(facts(result, "a.js")).toEqual({
      unit: "file",
      foundBy: ["copy-comment"],
      origins: [
        {
          signal: "copy-comment",
          link: "https://example.com/one",
          written: { file: "a.js", lines: { start: 1, end: 1 } },
        },
        {
          signal: "copy-comment",
          link: "https://example.com/two",
          written: { file: "a.js", lines: { start: 3, end: 3 } },
        },
      ],
    });
  });

  it("attaches no written link", async () => {
    const result = await copies({ "a.js": lines("// Copied from https://example.com/a") });
    expect(item(result, "a.js")?.links).toEqual([]);
  });

  it("gives a vendor directory's file unit the copy line's origin", async () => {
    const result = await copies({ "vendor/a.js": lines("// Copied from https://example.com/a") });
    expect(facts(result, "vendor/a.js")?.foundBy).toEqual([
      "vendor-directory-name",
      "copy-comment",
    ]);
    expect(facts(result, "vendor/a.js")?.origins).toHaveLength(1);
  });

  it("skips a file that is not text, with no warning", async () => {
    const result = await copies({ "a.bin": new Uint8Array([0, 0x63, 0x6f]) });
    expect(result.items).toEqual([]);
    expect(result.warnings).toEqual([]);
  });
});

describe("vendor directory names", () => {
  it("are found at any depth, with case ignored", async () => {
    const names = [
      "vendor",
      "Vendors",
      "vendored",
      "_vendor",
      "_vendored",
      "extern",
      "external",
      "EXTERNALS",
      "third_party",
      "third-party",
      "thirdparty",
      "3rd_party",
      "3rd-party",
      "3rdparty",
    ];
    const files: Files = {};
    for (const name of names) files[`pkg/${name}/lib/a.c`] = "a\n";
    const result = await copies(files);
    expect(units(result)).toEqual(names.map((name) => `pkg/${name}/lib`).sort());
  });

  it("take deps and dependencies at the repo's root only", async () => {
    const result = await copies({
      "deps/a/x.c": "x\n",
      "Dependencies/b/x.c": "x\n",
      "src/deps/c/x.c": "x\n",
    });
    expect(units(result)).toEqual(["Dependencies/b", "deps/a"]);
  });
});

describe("a unit inside a vendor directory", () => {
  it("is each tracked direct child, but not __init__.py, a notice file, a dotfile or a dist-info", async () => {
    const result = await copies({
      "_vendor/__init__.py": "",
      "_vendor/README.rst": "r\n",
      "_vendor/license.txt": "l\n",
      "_vendor/LICENCE": "l\n",
      "_vendor/COPYING": "c\n",
      "_vendor/NOTICE.md": "n\n",
      "_vendor/.gitignore": "g\n",
      "_vendor/six.py": "s\n",
      "_vendor/pkg-1.0.dist-info/METADATA": "m\n",
      "_vendor/google/protobuf/a.py": "a\n",
      "_vendor/google/api/b.py": "b\n",
    });
    expect(units(result)).toEqual(["_vendor/google", "_vendor/six.py"]);
  });
});

describe("a package manager's vendor directory", () => {
  const cases: [string, Files][] = [
    ["Go modules", { "vendor/modules.txt": "# m\n", "vendor/github.com/a/b/x.go": "x\n" }],
    ["govendor", { "vendor/vendor.json": "{}\n", "vendor/github.com/a/x.go": "x\n" }],
    ["dep", { "Gopkg.lock": "l\n", "vendor/github.com/a/x.go": "x\n" }],
    ["glide", { "glide.lock": "l\n", "vendor/github.com/a/x.go": "x\n" }],
    ["Composer", { "vendor/autoload.php": "<?php\n", "vendor/acme/lib/x.php": "x\n" }],
    [
      "cargo vendor",
      { "vendor/serde/.cargo-checksum.json": "{}\n", "vendor/serde/src/lib.rs": "x\n" },
    ],
    ["Deno", { "deno.json": json({ vendor: true }), "vendor/deno.land/x/a.ts": "x\n" }],
    ["jsonnet-bundler", { "jsonnetfile.json": "{}\n", "vendor/lib/x.libsonnet": "x\n" }],
    ["Bazel", { "third_party/VENDOR.bazel": "\n", "third_party/rules/x.bzl": "x\n" }],
  ];
  for (const [manager, files] of cases) {
    it(`gives nothing inside one written by ${manager}, by any signal`, async () => {
      const marked: Files = { ...files };
      const first = Object.keys(files).find((file) => file.endsWith("x.go") || /\/x\./.test(file));
      if (first !== undefined) marked[first] = lines("// Copied from https://example.com/x");
      const result = await copies(marked);
      expect(result.items).toEqual([]);
    });
  }

  it("leaves out only Bundler's bundle and cache children of vendor/", async () => {
    const result = await copies({
      "vendor/bundle/ruby/x.rb": "x\n",
      "vendor/cache/x.gem": "x\n",
      "vendor/mylib/x.rb": "x\n",
    });
    expect(units(result)).toEqual(["vendor/mylib"]);
  });

  it("does not take a deno.json that does not vendor as a marker", async () => {
    const result = await copies({ "deno.json": json({ vendor: false }), "vendor/a/x.ts": "x\n" });
    expect(units(result)).toEqual(["vendor/a"]);
  });

  it("treats a tracked node_modules the same way", async () => {
    const result = await copies({
      "node_modules/vendor/a/x.js": "x\n",
      "node_modules/b/y.js": lines("// Copied from https://example.com/y"),
    });
    expect(result.items).toEqual([]);
  });
});

describe("git-subrepo", () => {
  const gitrepo = lines(
    "; DO NOT EDIT (unless you know what you are doing)",
    ";",
    '; This subdirectory is a git "subrepo", and this file is maintained by the',
    "; git-subrepo command. See https://github.com/ingydotnet/git-subrepo#readme",
    ";",
    "[subrepo]",
    "\tremote = https://github.com/o/lib.git",
    "\tbranch = main",
    "\tcommit = abc123",
    "\tparent = def456",
    "\tmethod = merge",
    "\tcmdver = 0.4.9",
  );

  it("reads every tracked .gitrepo: remote, branch and commit as written, not parent", async () => {
    const result = await copies({ "ext/lib/.gitrepo": gitrepo, "ext/lib/a.c": "a\n" });
    expect(units(result)).toEqual(["ext/lib"]);
    expect(facts(result, "ext/lib")).toEqual({
      unit: "directory",
      foundBy: ["git-subrepo"],
      origins: [
        {
          signal: "git-subrepo",
          remote: "https://github.com/o/lib.git",
          branch: "main",
          commit: "abc123",
          written: { file: "ext/lib/.gitrepo", lines: { start: 6, end: 12 } },
        },
      ],
    });
  });

  it("carries a key that is not written as absent", async () => {
    const result = await copies({
      "ext/lib/.gitrepo": lines("[subrepo]", '\tremote = "https://github.com/o/lib.git" ; note'),
    });
    expect(facts(result, "ext/lib")?.origins[0]).toMatchObject({
      remote: "https://github.com/o/lib.git",
      branch: null,
      commit: null,
    });
  });

  it("warns about a .gitrepo that does not parse or has no [subrepo] section, and gives no item", async () => {
    const result = await copies({
      "a/.gitrepo": lines("[subrepo]", "this is not config"),
      "b/.gitrepo": lines("[core]", "\tbare = false"),
      "a/x.c": "x\n",
      "b/x.c": "x\n",
    });
    expect(result.items).toEqual([]);
    expect(messages(result)).toEqual([
      "a/.gitrepo: could not be parsed as git config: line 2 cannot be read",
      "b/.gitrepo: has no [subrepo] section",
    ]);
  });
});

describe("vendir", () => {
  const manifest = lines(
    "apiVersion: vendir.k14s.io/v1alpha1",
    "kind: Config",
    "directories:",
    "- path: upstream",
    "  contents:",
    "  - path: github.com/o/r",
    "    git:",
    "      url: https://github.com/o/r",
    "      ref: origin/main",
    "  - path: charts/redis",
    "    helmChart:",
    "      name: redis",
    "      version: 1.2.3",
    "  - path: mine",
    "    manual: {}",
    "  - path: written",
    "    inline:",
    "      paths:",
    "        a.txt: hi",
    "  - path: local",
    "    directory:",
    "      path: ../src",
    "  - path: unknown",
    "    includePaths: ['*']",
    "  - path: absent",
    "    http:",
    "      url: https://example.com/x.tgz",
  );
  const tree: Files = {
    "deploy/vendir.yml": manifest,
    "deploy/upstream/github.com/o/r/a.yml": "a\n",
    "deploy/upstream/charts/redis/Chart.yaml": "c\n",
    "deploy/upstream/mine/a.txt": "m\n",
    "deploy/upstream/written/a.txt": "hi",
    "deploy/upstream/local/a.txt": "l\n",
    "deploy/upstream/unknown/a.txt": "u\n",
  };

  it("makes each fetched content a unit at its paths, resolved from the manifest's directory", async () => {
    const result = await copies(tree);
    expect(units(result)).toEqual([
      "deploy/upstream/charts/redis",
      "deploy/upstream/github.com/o/r",
      "deploy/upstream/unknown",
    ]);
    expect(facts(result, "deploy/upstream/github.com/o/r")).toEqual({
      unit: "directory",
      foundBy: ["vendir"],
      origins: [
        {
          signal: "vendir",
          kind: "git",
          source: { url: "https://github.com/o/r", ref: "origin/main" },
          commit: null,
          written: { file: "deploy/vendir.yml", lines: { start: 6, end: 9 } },
        },
      ],
    });
    expect(facts(result, "deploy/upstream/charts/redis")?.origins[0]).toMatchObject({
      kind: "helmChart",
      source: { name: "redis", version: "1.2.3" },
    });
    expect(facts(result, "deploy/upstream/unknown")?.origins).toEqual([]);
  });

  it("adds the commit from the vendir.lock.yml beside the manifest", async () => {
    const result = await copies({
      ...tree,
      "deploy/vendir.lock.yml": lines(
        "apiVersion: vendir.k14s.io/v1alpha1",
        "kind: LockConfig",
        "directories:",
        "- path: upstream",
        "  contents:",
        "  - path: github.com/o/r",
        "    git:",
        "      sha: 2b009b61fa8afb330a4302c694ee61b11104c54c",
        "      commitTitle: a commit",
        "  - path: charts/redis",
        "    helmChart:",
        "      version: 1.2.3",
      ),
    });
    expect(facts(result, "deploy/upstream/github.com/o/r")?.origins[0]).toMatchObject({
      commit: "2b009b61fa8afb330a4302c694ee61b11104c54c",
    });
    expect(facts(result, "deploy/upstream/charts/redis")?.origins[0]).toMatchObject({
      commit: null,
    });
  });

  it("warns about a vendir.yml that does not parse", async () => {
    const result = await copies({ "vendir.yml": "directories: [\n", "a.txt": "a\n" });
    expect(result.items).toEqual([]);
    expect(messages(result)).toHaveLength(1);
    expect(messages(result)[0]).toMatch(/^vendir\.yml: could not be parsed as YAML/);
  });
});

describe("pypa vendoring", () => {
  const pyproject = lines(
    "[tool.vendoring]",
    'destination = "src/pip/_vendor/"',
    'requirements = "src/pip/_vendor/vendor.txt"',
    'namespace = "pip._vendor"',
    'patches-dir = "tools/vendoring/patches"',
  );

  it("makes the destination's direct children units, each with its requirements line", async () => {
    const result = await copies({
      "pyproject.toml": pyproject,
      "src/pip/_vendor/vendor.txt": lines(
        "CacheControl==0.14.4",
        "typing_extensions==4.12.2",
        "requests==2.34.2",
        "    idna==3.20",
        "notvendored==1.0",
      ),
      "src/pip/_vendor/__init__.py": "",
      "src/pip/_vendor/README.rst": "r\n",
      "src/pip/_vendor/cachecontrol/__init__.py": "c\n",
      "src/pip/_vendor/typing_extensions.py": "t\n",
      "src/pip/_vendor/idna/core.py": "i\n",
      "src/pip/_vendor/pkg_resources/__init__.py": "p\n",
    });
    expect(units(result)).toEqual([
      "src/pip/_vendor/cachecontrol",
      "src/pip/_vendor/idna",
      "src/pip/_vendor/pkg_resources",
      "src/pip/_vendor/typing_extensions.py",
    ]);
    expect(facts(result, "src/pip/_vendor/cachecontrol")).toEqual({
      unit: "directory",
      foundBy: ["vendor-directory-name", "vendoring"],
      origins: [
        {
          signal: "vendoring",
          package: "CacheControl",
          version: "0.14.4",
          written: { file: "src/pip/_vendor/vendor.txt", lines: { start: 1, end: 1 } },
        },
      ],
    });
    expect(facts(result, "src/pip/_vendor/typing_extensions.py")?.origins[0]).toMatchObject({
      package: "typing_extensions",
    });
    expect(facts(result, "src/pip/_vendor/idna")?.origins[0]).toMatchObject({ version: "3.20" });
    expect(facts(result, "src/pip/_vendor/pkg_resources")?.origins).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it("reads a destination of any name, resolved from the pyproject.toml's directory", async () => {
    const result = await copies({
      "py/pyproject.toml": lines(
        "[tool.vendoring]",
        'destination = "pkg/bundled"',
        'requirements = "pkg/bundled/list.txt"',
      ),
      "py/pkg/bundled/list.txt": "six==1.16.0\n",
      "py/pkg/bundled/six.py": "s\n",
    });
    expect(units(result)).toEqual(["py/pkg/bundled/six.py"]);
    expect(facts(result, "py/pkg/bundled/six.py")?.foundBy).toEqual(["vendoring"]);
  });

  it("gives no item and no warning for a destination that holds no tracked file", async () => {
    const result = await copies({ "pyproject.toml": pyproject, "a.py": "a\n" });
    expect(result.items).toEqual([]);
    expect(result.warnings).toEqual([]);
  });
});

describe("a README at a directory's top", () => {
  it("makes its directory a copied unit, its copy lines the directory's origins", async () => {
    const result = await copies({
      "lib/fmt/README.md": lines(
        "# fmt",
        "",
        "Vendored from https://github.com/o/fmt and https://github.com/o/fmt2",
        "Some prose that was copied from https://github.com/o/not",
        "- Adapted from:",
        "  https://github.com/o/next",
      ),
      "lib/fmt/a.js": "a\n",
    });
    expect(units(result)).toEqual(["lib/fmt"]);
    expect(item(result, "lib/fmt")?.place).toBeNull();
    expect(facts(result, "lib/fmt")).toEqual({
      unit: "directory",
      foundBy: ["readme"],
      origins: [
        {
          signal: "readme",
          link: "https://github.com/o/fmt",
          written: { file: "lib/fmt/README.md", lines: { start: 3, end: 3 } },
        },
        {
          signal: "readme",
          link: "https://github.com/o/fmt2",
          written: { file: "lib/fmt/README.md", lines: { start: 3, end: 3 } },
        },
        {
          signal: "readme",
          link: "https://github.com/o/next",
          written: { file: "lib/fmt/README.md", lines: { start: 5, end: 6 } },
        },
      ],
    });
  });

  it("reads any file whose name starts with README, with case ignored", async () => {
    const result = await copies({
      "a/readme.txt": lines("Copied from https://github.com/o/a"),
      "b/README": lines("Ported from https://github.com/o/b"),
      "c/ReadMe.rst": lines("Taken from https://github.com/o/c"),
      "d/NOTES.md": lines("Copied from https://github.com/o/d"),
    });
    expect(units(result)).toEqual(["a", "b", "c", "d/NOTES.md"]);
    expect(facts(result, "d/NOTES.md")?.foundBy).toEqual(["copy-comment"]);
  });

  it("reads every README at the top, each copy line one origin", async () => {
    const result = await copies({
      "lib/x/README.md": lines("Copied from https://github.com/o/x"),
      "lib/x/README.zh.md": lines("Copied from https://github.com/o/x-zh"),
    });
    expect(facts(result, "lib/x")?.origins.map((origin) => origin.written)).toEqual([
      { file: "lib/x/README.md", lines: { start: 1, end: 1 } },
      { file: "lib/x/README.zh.md", lines: { start: 1, end: 1 } },
    ]);
  });

  it("gives nothing for a README with the opening words and no link", async () => {
    const result = await copies({ "lib/x/README.md": lines("Code here is vendored from others.") });
    expect(result.items).toEqual([]);
  });

  it("gives no item and no warning at the repo's root", async () => {
    const result = await copies({
      "README.md": lines("Forked from https://github.com/o/whole"),
      "a.js": "a\n",
    });
    expect(result.items).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it("joins the other signals that point at the directory", async () => {
    const result = await copies({
      "vendor/lib/README.md": lines("Copied from https://github.com/o/lib"),
      "vendor/lib/a.js": "a\n",
    });
    expect(facts(result, "vendor/lib")?.foundBy).toEqual(["vendor-directory-name", "readme"]);
    expect(facts(result, "vendor/lib")?.origins).toHaveLength(1);
  });

  it("makes a vendor directory itself the unit, its children no units", async () => {
    const result = await copies({
      "third_party/README.md": lines("Vendored from https://github.com/o/all"),
      "third_party/a/x.c": "x\n",
      "third_party/b.c": "b\n",
    });
    expect(units(result)).toEqual(["third_party"]);
    expect(facts(result, "third_party")?.foundBy).toEqual(["readme"]);
  });

  it("adds nothing to the outer unit from deeper inside it", async () => {
    const result = await copies({
      "vendor/lib/README.md": lines("Copied from https://github.com/o/lib"),
      "vendor/lib/inner/README.md": lines("Copied from https://github.com/o/inner"),
      "vendor/lib/inner/a.js": "a\n",
    });
    expect(units(result)).toEqual(["vendor/lib"]);
    expect(
      facts(result, "vendor/lib")?.origins.map((o) => o.signal === "readme" && o.link),
    ).toEqual(["https://github.com/o/lib"]);
  });

  it("gives nothing inside a package manager's vendor directory", async () => {
    const result = await copies({
      "vendor/autoload.php": "<?php\n",
      "vendor/acme/lib/README.md": lines("Copied from https://github.com/o/lib"),
    });
    expect(result.items).toEqual([]);
  });
});

describe("the output", () => {
  it("gives the same bytes on every scan of the same checkout", async () => {
    const repo = await makeRepo({
      "vendor/a/x.c": "x\n",
      "src/b.js": lines("// Copied from https://example.com/b"),
    });
    const first = renderJson(await scan({ directory: repo.root, finders: [copiedCodeFinder] }));
    const second = renderJson(await scan({ directory: repo.root, finders: [copiedCodeFinder] }));
    expect(second).toBe(first);
  });
});
