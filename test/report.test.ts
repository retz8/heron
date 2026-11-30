import { describe, expect, it } from "vitest";
import type { Finder, FoundItem, ScanResult } from "../src/index.js";
import { renderReport, scan } from "../src/index.js";
import { depsFinder, overFinder } from "./helpers/finders.js";
import { makeRepo } from "./helpers/repo.js";

/** A finder of the three kinds whose facts the frame does not know. */
const otherKinds: Finder = {
  name: "others",
  pick: () => ["patches/left+1.0.0.patch", "src/fix.ts", "vendor/lib/x.js"],
  find: (context): FoundItem[] => {
    if (context.file.startsWith("patches/")) {
      return [
        { kind: "patch", key: "left", place: { start: 1, end: 3 }, facts: { package: "left" } },
      ];
    }
    if (context.file.startsWith("vendor/")) {
      return [{ kind: "copied-code", key: "vendor/lib", place: { start: 1, end: 1 }, facts: {} }];
    }
    return [
      {
        kind: "workaround",
        key: "up/stream#4",
        place: { start: 2, end: 2 },
        links: [{ link: "up/stream#4", comment: "until up/stream#4 lands" }],
        facts: {},
      },
    ];
  },
};

async function result(): Promise<{ result: ScanResult; commit: string }> {
  const repo = await makeRepo({
    "package.deps":
      "[dependencies]\n# see https://github.com/up/stream/issues/1\nreact ~18.2.0\n@babel/* <8\n",
    "package.over": "parent>child=1.2.3\n",
    "patches/left+1.0.0.patch": "--- a\n+++ b\n",
    "src/fix.ts": "// hack\n// until up/stream#4 lands\n",
    "vendor/lib/x.js": "x",
    "broken.deps": "?\n",
  });
  return {
    result: await scan({ directory: repo.root, finders: [depsFinder, overFinder, otherKinds] }),
    commit: repo.git("rev-parse", "HEAD").trim(),
  };
}

describe("the report", () => {
  it("is grouped by kind then file, with counts first, candidates after the rest, and warnings last", async () => {
    const { result: scanned, commit } = await result();
    const report = renderReport(scanned, {
      lines: { patch: (item) => ({ concerns: item.key, written: "a patch-package file" }) },
    });
    expect(report).toBe(
      [
        `Heron scan at ${commit}`,
        "",
        "Patches                1",
        "Overrides              1",
        "Version caps           2",
        "Copied code            1",
        "Workaround candidates  1",
        "Warnings               1",
        "",
        "Patches",
        "  patches/left+1.0.0.patch",
        "    patches/left+1.0.0.patch:1  left  a patch-package file",
        "",
        "Overrides",
        "  package.over",
        "    package.over:1  child  parent > child: 1.2.3",
        "",
        "Version caps",
        "  package.deps",
        "    package.deps:2  react  ~18.2.0  https://github.com/up/stream/issues/1",
        "    package.deps:4  @babel/* (a name pattern)  <8",
        "",
        "Copied code",
        "  vendor/lib/x.js",
        "    vendor/lib/x.js:1  vendor/lib",
        "",
        "Workaround candidates, for reading to confirm",
        "  src/fix.ts",
        "    src/fix.ts:2  up/stream#4  up/stream#4",
        "",
        "Warnings",
        "  broken.deps [deps]: failed on this file: line 1 cannot be parsed",
        "",
      ].join("\n"),
    );
  });

  it("names a fetched repo and says when tracked files have uncommitted changes", () => {
    const report = renderReport({
      scanned: { commit: "abc", repo: "owner/name", uncommittedChanges: true },
      items: [],
      warnings: [],
    });
    expect(report.split("\n").slice(0, 2)).toEqual([
      "Heron scan of owner/name at abc",
      "Tracked files have uncommitted changes; the files were read as they are on disk.",
    ]);
    expect(report).not.toContain("\nWarnings\n");
  });
});
