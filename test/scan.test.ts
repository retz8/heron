import { rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Finder, Item, RepoFinder, SecondStageFinder } from "../src/index.js";
import { renderJson, ScanRefused, scan } from "../src/index.js";
import { depsFinder, overFinder } from "./helpers/finders.js";
import { makeRepo, tempDir } from "./helpers/repo.js";

/** A finder that records the listing it is handed, and finds nothing. */
function listingSpy(): Finder & { seen: string[] } {
  const spy = {
    name: "spy",
    seen: [] as string[],
    pick: (repo: { files: readonly string[] }) => {
      spy.seen = [...repo.files];
      return [];
    },
    find: () => [],
  };
  return spy;
}

const capFacts = (name: string) => ({
  ecosystem: "npm" as const,
  package: { name, match: "name" as const },
  range: "~1.0.0",
  form: "dependency" as const,
});

describe("what is refused", () => {
  it("refuses a directory that is not in a git repo, saying the scan reads what git tracks", async () => {
    const dir = await tempDir();
    const scanning = scan({ directory: dir });
    await expect(scanning).rejects.toBeInstanceOf(ScanRefused);
    await expect(scanning).rejects.toThrow(/reads what git tracks/);
  });

  it("refuses a directory inside a repo that is not its root", async () => {
    const repo = await makeRepo({ "packages/a/a.deps": "inside ~1.0.0\n" });
    const scanning = scan({ directory: join(repo.root, "packages/a") });
    await expect(scanning).rejects.toBeInstanceOf(ScanRefused);
    await expect(scanning).rejects.toThrow(/not the root/);
  });

  it("refuses a path that is not a directory", async () => {
    const dir = await tempDir();
    await expect(scan({ directory: join(dir, "missing") })).rejects.toBeInstanceOf(ScanRefused);
  });

  it("refuses, and says so, when git is missing", async () => {
    const repo = await makeRepo({ "a.deps": "left ~1.0.0\n" });
    const path = process.env.PATH;
    process.env.PATH = join(repo.root, "no-such-bin");
    try {
      const scanning = scan({ directory: repo.root });
      await expect(scanning).rejects.toBeInstanceOf(ScanRefused);
      await expect(scanning).rejects.toThrow(/git program/);
    } finally {
      process.env.PATH = path;
    }
  });
});

describe("the listing", () => {
  it("is every tracked file at every depth, and no untracked or ignored file", async () => {
    const repo = await makeRepo({
      ".gitignore": "ignored.txt\n",
      "a.txt": "a",
      "deep/er/still/b.txt": "b",
    });
    await repo.write({ "ignored.txt": "x", "untracked.txt": "y" });
    const spy = listingSpy();
    await scan({ directory: repo.root, finders: [spy] });
    expect(spy.seen).toEqual([".gitignore", "a.txt", "deep/er/still/b.txt"]);
  });

  it("does not enter submodules, and does not list symlinks", async () => {
    const inner = await makeRepo({ "inner.deps": "left ~1.0.0\n" });
    const repo = await makeRepo({ "a.txt": "a", "target.deps": "right ~2.0.0\n" });
    repo.git("submodule", "add", "-q", inner.root, "sub");
    await symlink("target.deps", join(repo.root, "link.deps"));
    repo.commit("submodule and symlink");
    const spy = listingSpy();
    const result = await scan({ directory: repo.root, finders: [spy, depsFinder] });
    expect(spy.seen).toEqual([".gitmodules", "a.txt", "target.deps"]);
    expect(result.items.map((item) => item.file)).toEqual(["target.deps"]);
    expect(result.warnings).toEqual([]);
  });

  it("leaves out a tracked file deleted on disk, with no warning", async () => {
    const repo = await makeRepo({ "a.deps": "left ~1.0.0\n", "b.deps": "right ~1.0.0\n" });
    await rm(join(repo.root, "b.deps"));
    const spy = listingSpy();
    const result = await scan({ directory: repo.root, finders: [spy, depsFinder] });
    expect(spy.seen).toEqual(["a.deps"]);
    expect(result.items.map((item) => item.file)).toEqual(["a.deps"]);
    expect(result.warnings).toEqual([]);
  });
});

describe("the working tree is what is read", () => {
  it("reads the content on disk, uncommitted changes included", async () => {
    const repo = await makeRepo({ "a.deps": "left ~1.0.0\n" });
    await repo.write({ "a.deps": "left ~1.0.0\nright ~3.0.0\n" });
    const result = await scan({ directory: repo.root, finders: [depsFinder] });
    expect(result.items.map((item) => item.key)).toEqual(["left", "right"]);
  });

  it("does not read an untracked file", async () => {
    const repo = await makeRepo({ "a.deps": "left ~1.0.0\n" });
    await repo.write({ "new.deps": "right ~1.0.0\n" });
    const result = await scan({ directory: repo.root, finders: [depsFinder] });
    expect(result.items.map((item) => item.file)).toEqual(["a.deps"]);
  });

  it("gives the commit the checkout is at, and null before the first commit", async () => {
    const repo = await makeRepo({ "a.deps": "left ~1.0.0\n" });
    const head = repo.git("rev-parse", "HEAD").trim();
    expect((await scan({ directory: repo.root })).scanned.commit).toBe(head);

    const fresh = await makeRepo({ "a.deps": "left ~1.0.0\n" }, { commit: false });
    fresh.git("add", "-A");
    const result = await scan({ directory: fresh.root, finders: [depsFinder] });
    expect(result.scanned.commit).toBeNull();
    expect(result.items).toHaveLength(1);
  });
});

describe("the two stages", () => {
  it("runs the first stage on the checkout alone, then the second with every item so far", async () => {
    const repo = await makeRepo({
      "a.deps": "left ~1.0.0\n",
      "b.over": "parent>child=1.2.3\n",
      "notes.md": "see https://github.com/up/stream/issues/1\n",
    });
    const firstSaw: number[] = [];
    const watcher: Finder = {
      name: "watcher",
      pick: () => {
        firstSaw.push(0);
        return [];
      },
      find: () => [],
    };
    let secondSaw: readonly Item[] = [];
    const linker: SecondStageFinder = {
      name: "linker",
      pick: (_repo, items) => {
        secondSaw = items;
        return ["notes.md"];
      },
      find: (_context, items) => {
        const cap = items.find((item) => item.kind === "version-cap");
        return {
          items: [
            {
              kind: "workaround",
              key: "https://github.com/up/stream/issues/1",
              place: { start: 1, end: 1 },
              facts: { link: "https://github.com/up/stream/issues/1" },
            },
          ],
          links: cap
            ? [
                {
                  to: cap.id,
                  links: [{ link: "https://github.com/up/stream/pull/2", comment: "waiting" }],
                },
              ]
            : [],
        };
      },
    };
    const result = await scan({
      directory: repo.root,
      finders: [depsFinder, watcher, overFinder],
      secondStage: [linker],
    });
    expect(firstSaw).toEqual([0]);
    expect(secondSaw.map((item) => item.id)).toEqual([
      "version-cap:a.deps:left",
      "override:b.over:overrides:parent > child",
    ]);
    expect(result.items.map((item) => item.id)).toEqual([
      "version-cap:a.deps:left",
      "override:b.over:overrides:parent > child",
      "workaround:notes.md:https://github.com/up/stream/issues/1",
    ]);
    expect(result.items[0]?.links).toEqual([
      { link: "https://github.com/up/stream/pull/2", comment: "waiting" },
    ]);
  });

  it("does not let the second stage remove an item or change its identity", async () => {
    const repo = await makeRepo({ "a.deps": "left ~1.0.0\n" });
    const vandal: SecondStageFinder = {
      name: "vandal",
      pick: () => ["a.deps"],
      find: (_context, items) => {
        (items as Item[]).pop();
        return {};
      },
    };
    const renamer: SecondStageFinder = {
      name: "renamer",
      pick: () => ["a.deps"],
      find: (_context, items) => {
        (items[0] as { key: string }).key = "renamed";
        return {};
      },
    };
    const result = await scan({
      directory: repo.root,
      finders: [depsFinder],
      secondStage: [vandal, renamer],
    });
    expect(result.items.map((item) => item.id)).toEqual(["version-cap:a.deps:left"]);
    expect(result.items[0]?.key).toBe("left");
    expect(result.warnings.map((w) => w.finder)).toEqual(["renamer", "vandal"]);
  });

  it("warns when links are added to an item that does not exist", async () => {
    const repo = await makeRepo({ "a.deps": "left ~1.0.0\n" });
    const linker: SecondStageFinder = {
      name: "linker",
      pick: () => ["a.deps"],
      find: () => ({ links: [{ to: "version-cap:a.deps:nothing", links: [] }] }),
    };
    const result = await scan({
      directory: repo.root,
      finders: [depsFinder],
      secondStage: [linker],
    });
    expect(result.warnings).toEqual([
      {
        file: "a.deps",
        finder: "linker",
        message: "links were added to an item that does not exist: version-cap:a.deps:nothing",
      },
    ]);
  });

  it("numbers a second-stage item after the first-stage item it collides with", async () => {
    const repo = await makeRepo({ "a.deps": "\n\nleft ~1.0.0\n" });
    const late: SecondStageFinder = {
      name: "late",
      pick: () => ["a.deps"],
      find: () => ({
        items: [
          {
            kind: "version-cap",
            key: "left",
            place: { start: 1, end: 1 },
            facts: capFacts("left"),
          },
        ],
      }),
    };
    const result = await scan({ directory: repo.root, finders: [depsFinder], secondStage: [late] });
    expect(result.items.map((item) => [item.place?.start, item.id])).toEqual([
      [1, "version-cap:a.deps:left (2)"],
      [3, "version-cap:a.deps:left"],
    ]);
  });
});

describe("what every item carries", () => {
  it("carries its kind, file, key, place, written links and facts", async () => {
    const repo = await makeRepo({
      "web/app.deps": [
        "[devDependencies]",
        "# held back until https://github.com/up/stream/issues/9 ships",
        "react ~18.2.0",
      ].join("\n"),
    });
    const result = await scan({ directory: repo.root, finders: [depsFinder] });
    expect(result.items).toEqual([
      {
        kind: "version-cap",
        key: "devDependencies:react",
        place: { start: 2, end: 3 },
        links: [
          {
            link: "https://github.com/up/stream/issues/9",
            comment: "held back until https://github.com/up/stream/issues/9 ships",
          },
        ],
        facts: {
          ecosystem: "npm",
          package: { name: "react", match: "name" },
          range: "~18.2.0",
          form: "dependency",
        },
        id: "version-cap:web/app.deps:devDependencies:react",
        identity: { kind: "version-cap", file: "web/app.deps", key: "devDependencies:react" },
        file: "web/app.deps",
      },
    ]);
  });

  it("leaves out a malformed item, with a warning naming its file", async () => {
    const repo = await makeRepo({ "a.txt": "a" });
    const sloppy: Finder = {
      name: "sloppy",
      pick: () => ["a.txt"],
      find: () => [
        { kind: "version-cap", key: "no-place", facts: capFacts("x") } as never,
        { kind: "override", key: "bad-facts", place: { start: 1, end: 1 }, facts: {} } as never,
        { kind: "version-cap", key: "good", place: { start: 1, end: 1 }, facts: capFacts("good") },
      ],
    };
    const result = await scan({ directory: repo.root, finders: [sloppy] });
    expect(result.items.map((item) => item.key)).toEqual(["good"]);
    expect(result.warnings.map((w) => [w.file, w.message])).toEqual([
      ["a.txt", 'the override item "bad-facts" has an unknown ecosystem; it is left out'],
      ["a.txt", 'the version-cap item "no-place" has no valid place; it is left out'],
    ]);
  });
});

describe("identity", () => {
  it("keeps colliding items and numbers the later ones in file order", async () => {
    const repo = await makeRepo({
      "a.deps": "left ~1.0.0\nmiddle ~1.0.0\nleft ^2.0.0\nleft 3.0.0\n",
    });
    const result = await scan({ directory: repo.root, finders: [depsFinder] });
    expect(result.items.map((item) => [item.key, item.identity.key])).toEqual([
      ["left", "left"],
      ["middle", "middle"],
      ["left", "left (2)"],
      ["left", "left (3)"],
    ]);
    expect(new Set(result.items.map((item) => item.id)).size).toBe(4);
  });

  it("is unmoved by unrelated edits", async () => {
    const repo = await makeRepo({ "a.deps": "[deps]\nleft ~1.0.0\nright ~2.0.0\n" });
    const before = await scan({ directory: repo.root, finders: [depsFinder] });
    await repo.write({
      "a.deps": "# a new comment\n\n[deps]\nnew ~1.0.0\nleft ~1.0.0\n\nright ~2.0.0\n",
    });
    const after = await scan({ directory: repo.root, finders: [depsFinder] });
    const ids = (items: readonly Item[]) => items.map((item) => item.id);
    expect(ids(after.items)).toEqual(expect.arrayContaining(ids(before.items)));
  });

  it("escapes a colon in the file, so the string stays unique", async () => {
    const repo = await makeRepo({ "a:b.deps": "c ~1.0.0\n", "a.deps": "[b]\nc ~1.0.0\n" });
    const result = await scan({ directory: repo.root, finders: [depsFinder] });
    expect(result.items.map((item) => item.id)).toEqual([
      "version-cap:a.deps:b:c",
      "version-cap:a\\:b.deps:c",
    ]);
  });
});

describe("when part of the scan fails", () => {
  it("turns a throw into a warning, and keeps the finder's items from its other files", async () => {
    const repo = await makeRepo({
      "a.deps": "left ~1.0.0\n",
      "broken.deps": "fine ~1.0.0\nnot parseable at all\n",
      "c.over": "x=1\n",
    });
    const result = await scan({ directory: repo.root, finders: [depsFinder, overFinder] });
    expect(result.items.map((item) => [item.file, item.key])).toEqual([
      ["a.deps", "left"],
      ["c.over", "overrides:x"],
    ]);
    expect(result.warnings).toEqual([
      {
        file: "broken.deps",
        finder: "deps",
        message: "failed on this file: line 2 cannot be parsed",
      },
    ]);
  });

  it("warns about a file that is not text only when a finder asked for it by name", async () => {
    const binary = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]);
    const repo = await makeRepo({ "image.deps": binary, "other.bin": binary, "a.txt": "a" });
    const sweeper: Finder = {
      name: "sweeper",
      pick: (repo) => repo.files,
      find: async (context) => {
        await context.readIfText(context.file);
        return [];
      },
    };
    const result = await scan({ directory: repo.root, finders: [depsFinder, sweeper] });
    expect(result.warnings).toEqual([
      { file: "image.deps", finder: "deps", message: "is not text" },
    ]);
  });

  it("takes invalid UTF-8 as not text", async () => {
    const repo = await makeRepo({ "latin.deps": new Uint8Array([0x63, 0x61, 0x66, 0xe9]) });
    const result = await scan({ directory: repo.root, finders: [depsFinder] });
    expect(result.warnings.map((w) => w.message)).toEqual(["is not text"]);
  });

  it("warns, and does not stop, when a finder gives something that is not a list", async () => {
    const repo = await makeRepo({ "a.deps": "left ~1.0.0\n" });
    const odd: Finder = { name: "odd", pick: () => ["a.deps"], find: () => "nope" as never };
    const oddLate: SecondStageFinder = {
      name: "odd-late",
      pick: () => ["a.deps"],
      find: () => ({
        items: {} as never,
        links: [{ to: "version-cap:a.deps:left", links: 3 as never }],
      }),
    };
    const result = await scan({
      directory: repo.root,
      finders: [odd, depsFinder],
      secondStage: [oddLate],
    });
    expect(result.items.map((item) => item.id)).toEqual(["version-cap:a.deps:left"]);
    expect(result.warnings.map((w) => [w.finder, w.message])).toEqual([
      ["odd", "gave items that are not a list; they are left out"],
      ["odd-late", "gave items that are not a list; they are left out"],
      ["odd-late", "gave written links that are not a list; they are left out"],
    ]);
  });

  it("keeps warnings a finder records while it parses", async () => {
    const repo = await makeRepo({ "a.txt": "a" });
    const careful: Finder = {
      name: "careful",
      pick: () => ["a.txt"],
      find: (context) => {
        context.warn("the [tool] table could not be parsed");
        return [
          {
            kind: "version-cap",
            key: "kept",
            place: { start: 1, end: 1 },
            facts: capFacts("kept"),
          },
        ];
      },
    };
    const result = await scan({ directory: repo.root, finders: [careful] });
    expect(result.items.map((item) => item.key)).toEqual(["kept"]);
    expect(result.warnings).toEqual([
      { file: "a.txt", finder: "careful", message: "the [tool] table could not be parsed" },
    ]);
  });

  it("warns about a finder that fails while picking, and one that picks an untracked file", async () => {
    const repo = await makeRepo({ "a.deps": "left ~1.0.0\n" });
    const failing: Finder = {
      name: "failing",
      pick: () => {
        throw new Error("no listing for me");
      },
      find: () => [],
    };
    const wandering: Finder = { name: "wandering", pick: () => ["nowhere.txt"], find: () => [] };
    const result = await scan({ directory: repo.root, finders: [failing, wandering, depsFinder] });
    expect(result.items).toHaveLength(1);
    expect(result.warnings).toEqual([
      {
        file: null,
        finder: "failing",
        message: "failed while picking its files: no listing for me",
      },
      { file: "nowhere.txt", finder: "wandering", message: "was picked but is not a tracked file" },
    ]);
  });

  it("gives no warning when a finder reads a file that is not tracked", async () => {
    const repo = await makeRepo({ "a.txt": "a" });
    let read: string | undefined = "unset";
    const finder: Finder = {
      name: "finder",
      pick: () => ["a.txt"],
      find: async (context) => {
        read = await context.read(".npmrc");
        return [];
      },
    };
    const result = await scan({ directory: repo.root, finders: [finder] });
    expect(read).toBeUndefined();
    expect(result.warnings).toEqual([]);
  });
});

describe("the history", () => {
  it("gives the commits, newest first, filtered by message and by path", async () => {
    const repo = await makeRepo({ "a.txt": "a" });
    await repo.write({ "vendor/lib/x.js": "x" });
    repo.commit("Add lib\n\ngit-subtree-dir: vendor/lib\ngit-subtree-split: 0123abcd");
    await repo.write({ "b.txt": "b" });
    repo.commit("Add b");
    let subjects: string[] = [];
    let subtree: string[] = [];
    let touching: string[] = [];
    const historian: Finder = {
      name: "historian",
      pick: async (repo) => {
        subjects = (await repo.log()).map((c) => c.message.split("\n")[0] ?? "");
        subtree = (await repo.log({ grep: "git-subtree-dir:" })).map((c) => c.message);
        touching = (await repo.log({ paths: ["vendor/lib"] })).map((c) => c.sha);
        return [];
      },
      find: () => [],
    };
    await scan({ directory: repo.root, finders: [historian] });
    expect(subjects).toEqual(["Add b", "Add lib", "initial"]);
    expect(subtree).toEqual([
      "Add lib\n\ngit-subtree-dir: vendor/lib\ngit-subtree-split: 0123abcd",
    ]);
    expect(touching).toEqual([repo.git("rev-parse", "HEAD~1").trim()]);
  });
});

describe("the machine-readable output", () => {
  it("gives the same bytes for the same checkout, wherever it sits on disk", async () => {
    const files = {
      "a.deps": "left ~1.0.0\n",
      "b.over": "x=1\n",
      "broken.deps": "nope nope nope\n",
    };
    const one = await makeRepo(files);
    const two = await makeRepo(files);
    const finders = [depsFinder, overFinder];
    const first = renderJson(await scan({ directory: one.root, finders }));
    const again = renderJson(await scan({ directory: one.root, finders }));
    expect(again).toBe(first);
    expect(first).not.toContain(one.root);
    expect(first).not.toMatch(/"(time|duration|version)"/);
    // Two checkouts of different commits differ only in the commit.
    const second = renderJson(await scan({ directory: two.root, finders }));
    const commitOf = (json: string) => JSON.parse(json).scanned.commit as string;
    expect(second.replace(commitOf(second), "")).toBe(first.replace(commitOf(first), ""));
  });

  it("keeps where the checkout sits on disk out of warning messages", async () => {
    const repo = await makeRepo({ "a.txt": "a" });
    const leaky: Finder = {
      name: "leaky",
      pick: () => ["a.txt"],
      find: (context) => {
        throw new Error(`cannot open ${join(repo.root, context.file)}`);
      },
    };
    const json = renderJson(await scan({ directory: repo.root, finders: [leaky] }));
    expect(json).not.toContain(repo.root);
    expect(JSON.parse(json).warnings[0].message).toBe("failed on this file: cannot open a.txt");
  });

  it("has the format version, what was scanned, the items and the warnings", async () => {
    const repo = await makeRepo({ "a.deps": "left ~1.0.0\n", "z.deps": "oops\n" });
    const local = JSON.parse(
      renderJson(await scan({ directory: repo.root, finders: [depsFinder] })),
    );
    expect(Object.keys(local)).toEqual(["format", "scanned", "items", "warnings"]);
    expect(local.format).toBe(1);
    expect(local.scanned).toEqual({
      commit: repo.git("rev-parse", "HEAD").trim(),
    });
    expect(local.items[0]).toEqual({
      id: "version-cap:a.deps:left",
      identity: { kind: "version-cap", file: "a.deps", key: "left" },
      kind: "version-cap",
      file: "a.deps",
      key: "left",
      place: { start: 1, end: 1 },
      links: [],
      facts: {
        ecosystem: "npm",
        package: { name: "left", match: "name" },
        range: "~1.0.0",
        form: "dependency",
      },
    });
    expect(local.warnings).toEqual([
      { file: "z.deps", finder: "deps", message: "failed on this file: line 1 cannot be parsed" },
    ]);
  });

  it("orders the items by file and then by place, across finders and stages", async () => {
    const repo = await makeRepo({
      "b.deps": "two ~1.0.0\none ~1.0.0\n",
      "a.over": "x=1\n",
      "a.deps": "zed ~1.0.0\n",
    });
    const result = await scan({ directory: repo.root, finders: [overFinder, depsFinder] });
    expect(result.items.map((item) => `${item.file}:${item.place?.start}`)).toEqual([
      "a.deps:1",
      "a.over:1",
      "b.deps:1",
      "b.deps:2",
    ]);
  });
});

describe("a finder over the whole repo", () => {
  const copy = { unit: "directory" };

  it("puts a copied-code item at a directory that holds tracked files, with no place", async () => {
    const repo = await makeRepo({ "lib/a/x.c": "x\n", "lib/b.c": "b\n" });
    const finder: RepoFinder = {
      name: "whole",
      findInRepo: () => [
        { kind: "copied-code", file: "lib/a", key: "copy", place: null, facts: copy },
        {
          kind: "copied-code",
          file: "lib/b.c",
          key: "copy",
          place: { start: 1, end: 1 },
          facts: copy,
        },
      ],
    };
    const result = await scan({ directory: repo.root, finders: [finder] });
    expect(result.items.map((item) => [item.id, item.place])).toEqual([
      ["copied-code:lib/a:copy", null],
      ["copied-code:lib/b.c:copy", { start: 1, end: 1 }],
    ]);
    expect(result.warnings).toEqual([]);
  });

  it("leaves out, with a warning, an item at an untracked path, at a directory of another kind, or placed wrong", async () => {
    const repo = await makeRepo({ "lib/a/x.c": "x\n" });
    const finder: RepoFinder = {
      name: "whole",
      findInRepo: () => [
        { kind: "copied-code", file: "nowhere", key: "copy", place: null, facts: copy },
        {
          kind: "version-cap",
          file: "lib/a",
          key: "k",
          place: { start: 1, end: 1 },
          facts: capFacts("k"),
        },
        {
          kind: "copied-code",
          file: "lib/a",
          key: "copy",
          place: { start: 1, end: 1 },
          facts: copy,
        },
        { kind: "copied-code", file: "lib/a/x.c", key: "copy", place: null, facts: copy },
      ],
    };
    const result = await scan({ directory: repo.root, finders: [finder] });
    expect(result.items).toEqual([]);
    expect(result.warnings.map((w) => `${w.file}: ${w.message}`)).toEqual([
      "null: an item names nowhere, which is not tracked; it is left out",
      'lib/a: the copied-code item "copy" is at a directory and has a place; it is left out',
      'lib/a: the version-cap item "k" is at a directory, and only copied code may be; it is left out',
      'lib/a/x.c: the copied-code item "copy" is in a file and has no place; it is left out',
    ]);
  });

  it("turns a throw into a warning about no one file, and keeps the other finders' items", async () => {
    const repo = await makeRepo({ "a.deps": "left ~1.0.0\n" });
    const finder: RepoFinder = {
      name: "whole",
      findInRepo: () => {
        throw new Error("boom");
      },
    };
    const result = await scan({ directory: repo.root, finders: [finder, depsFinder] });
    expect(result.items.map((item) => item.id)).toEqual(["version-cap:a.deps:left"]);
    expect(result.warnings).toEqual([
      { file: null, finder: "whole", message: "failed on the repo: boom" },
    ]);
  });
});

describe("what the second stage needs of the frame", () => {
  it("carries a written link with no link, the link absent", async () => {
    const repo = await makeRepo({ "a.deps": "left ~1.0.0\n" });
    const linker: SecondStageFinder = {
      name: "linker",
      pick: () => ["a.deps"],
      find: () => ({
        items: [
          {
            kind: "workaround",
            key: "the flaky timer",
            place: { start: 1, end: 1 },
            links: [{ link: null, comment: "workaround for the flaky timer" }],
            facts: null,
          },
        ],
        links: [
          {
            to: "version-cap:a.deps:left",
            links: [
              { link: null, comment: "workaround for x" },
              { link: 3 as never, comment: "" },
            ],
          },
        ],
      }),
    };
    const result = await scan({
      directory: repo.root,
      finders: [depsFinder],
      secondStage: [linker],
    });
    const rendered = JSON.parse(renderJson(result));
    expect(rendered.items.map((item: Item) => item.links)).toEqual([
      [{ link: null, comment: "workaround for x" }],
      [{ link: null, comment: "workaround for the flaky timer" }],
    ]);
    expect(result.warnings.map((w) => w.message)).toEqual([
      "a malformed written link was added to version-cap:a.deps:left",
    ]);
  });

  it("lets a second-stage finder warn about no one file while it picks", async () => {
    const repo = await makeRepo({ "a.deps": "left ~1.0.0\n" });
    const careful: SecondStageFinder = {
      name: "careful",
      pick: (context) => {
        context.warn(null, "something about the repo");
        return [];
      },
      find: () => ({}),
    };
    const result = await scan({ directory: repo.root, secondStage: [careful] });
    expect(result.warnings).toEqual([
      { file: null, finder: "careful", message: "something about the repo" },
    ]);
  });

  it("gives a finder the URL of the origin remote, and undefined when there is none", async () => {
    const seen: (string | undefined)[] = [];
    const finder: RepoFinder = {
      name: "origin",
      findInRepo: async (context) => {
        seen.push(await context.originUrl());
        return [];
      },
    };
    const repo = await makeRepo({ "a.txt": "a" });
    repo.git("remote", "add", "upstream", "https://github.com/up/stream.git");
    await scan({ directory: repo.root, finders: [finder] });
    repo.git("remote", "add", "origin", "git@github.com:own/repo.git");
    await scan({ directory: repo.root, finders: [finder] });
    expect(seen).toEqual([undefined, "git@github.com:own/repo.git"]);
  });
});
