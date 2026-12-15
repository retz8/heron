import { describe, expect, it } from "vitest";
import { found, json, lines, linksOf, scanAll, workarounds } from "./helpers/workarounds.js";

describe("the links that attach", () => {
  it("attaches any http or https link and owner/repo#number, the project's own included", async () => {
    const result = await scanAll({
      "requirements.txt": lines(
        "# https://gitlab.com/a/b/-/issues/1 own/repo#2 #3",
        "# https://github.com/up/stream/issues/7",
        "six<2",
        "other>=1",
      ),
    });
    const comment =
      "https://gitlab.com/a/b/-/issues/1 own/repo#2 #3\nhttps://github.com/up/stream/issues/7";
    expect(linksOf(result, "six")).toEqual([
      { link: "https://gitlab.com/a/b/-/issues/1", comment },
      { link: "own/repo#2", comment },
      { link: "https://github.com/up/stream/issues/7", comment },
    ]);
    expect(workarounds(result)).toEqual([]);
  });

  it("does not attach a comment with no link, or with a bare number", async () => {
    const result = await scanAll({ "requirements.txt": "# breaks us, see #3\nsix<2\na>=1\n" });
    expect(linksOf(result, "six")).toEqual([]);
  });

  it("attaches inside a copied unit", async () => {
    const result = await scanAll({
      "vendor/lib/requirements.txt": "# up/stream#7\nsix<2\na>=1\n# up/stream#8\n",
    });
    expect(linksOf(result, "six")?.map((l) => l.link)).toEqual(["up/stream#7"]);
    expect(linksOf(result, "copy")).toEqual([]);
    expect(found(result)).toEqual([]);
  });
});

describe("an entry's own place", () => {
  it("is its own lines and the block directly above, with no blank line between", async () => {
    const result = await scanAll({
      "pyproject.toml": lines(
        "[project]",
        "dependencies = [",
        "  # up/stream#1",
        "",
        "  # up/stream#2",
        '  "a<2", # up/stream#3',
        '  "b<2",',
        "  # up/stream#4",
        '  "c>=2", # up/stream#5',
        '  "d<2",',
        "]",
      ),
    });
    const links = (name: string) =>
      linksOf(result, `project.dependencies:${name}`)?.map((l) => l.link);
    expect(links("a")).toEqual(["up/stream#2", "up/stream#3"]);
    expect(links("b")).toEqual([]);
    expect(links("d")).toEqual([]);
    expect(found(result)).toEqual([
      "pyproject.toml:up/stream#1",
      "pyproject.toml:up/stream#4",
      "pyproject.toml:up/stream#5",
    ]);
  });

  it("gives entries on one line all of that line's comment", async () => {
    const result = await scanAll({
      "pyproject.toml": lines("[project]", 'dependencies = ["a<2", "b<3"] # up/stream#1'),
    });
    for (const name of ["a", "b"]) {
      expect(linksOf(result, `project.dependencies:${name}`)).toEqual([
        { link: "up/stream#1", comment: "up/stream#1" },
      ]);
    }
  });

  it.each([
    [
      "pnpm-workspace.yaml",
      lines("overrides:", "  # up/stream#1", "  a: 1.0.0", "  # up/stream#2", "  b: 1.0.0"),
      ["overrides:a", "overrides:b"],
    ],
    [
      ".github/dependabot.yml",
      lines(
        "updates:",
        "  - package-ecosystem: npm",
        "    directory: /",
        "    ignore:",
        "      # up/stream#1",
        "      - dependency-name: a",
        "        versions:",
        "          - 2.x",
        "      # up/stream#2",
        "      - dependency-name: b",
      ),
      ["updates[npm, /].ignore:a", "updates[npm, /].ignore:b"],
    ],
    [
      "setup.cfg",
      lines(
        "[options]",
        "install_requires =",
        "  # up/stream#1",
        "  a<2",
        "  # up/stream#2",
        "  b<2",
      ),
      ["options.install_requires:a", "options.install_requires:b"],
    ],
    [
      "setup.py",
      lines(
        "setup(install_requires=[",
        "  # up/stream#1",
        "  'a<2',",
        "  # up/stream#2",
        "  'b<2'])",
      ),
      ["install_requires:a", "install_requires:b"],
    ],
    [
      "Pipfile",
      lines("[packages]", "# up/stream#1", 'a = "<2"', "# up/stream#2", 'b = "<2"'),
      ["packages:a", "packages:b"],
    ],
  ])("is read in %s", async (file, text, keys) => {
    const result = await scanAll({ [file]: text });
    expect(keys.map((key) => linksOf(result, key)?.map((l) => l.link))).toEqual([
      ["up/stream#1"],
      ["up/stream#2"],
    ]);
    expect(found(result)).toEqual([]);
  });

  it("is read in a requirements file pulled in under any name", async () => {
    const result = await scanAll({
      "requirements.txt": "-r more/pins.list\n",
      "more/pins.list": "a<2 # up/stream#1\nb>=1\n",
    });
    expect(linksOf(result, "a")?.map((l) => l.link)).toEqual(["up/stream#1"]);
  });
});

describe("a Renovate rule's own place", () => {
  it("is its comments and its description, for every item of the rule", async () => {
    const result = await scanAll({
      "renovate.json": lines(
        "{",
        '  "packageRules": [',
        "    // up/stream#1",
        "    {",
        "      // up/stream#2",
        '      "description": ["workaround for x", "https://bugzil.la/3"],',
        '      "matchPackageNames": ["a", "b"],',
        '      "enabled": false',
        "    },",
        '    { "description": "up/stream#4", "matchPackageNames": ["c"], "enabled": false }',
        "  ]",
        "}",
      ),
    });
    for (const name of ["a", "b"]) {
      expect(linksOf(result, `packageRules:${name}`)).toEqual([
        { link: "up/stream#1", comment: "up/stream#1" },
        { link: "up/stream#2", comment: "up/stream#2" },
        { link: "https://bugzil.la/3", comment: "workaround for x\nhttps://bugzil.la/3" },
      ]);
    }
    expect(linksOf(result, "packageRules:c")?.map((l) => l.link)).toEqual(["up/stream#4"]);
    expect(found(result)).toEqual([]);
  });

  it("tells rules written on one line apart, and reads manager blocks and package.json", async () => {
    const rules = (name: string, issue: number) =>
      `{"description":"up/stream#${issue}","matchPackageNames":["${name}"],"enabled":false}`;
    const result = await scanAll({
      "package.json": `{"renovate":{"packageRules":[${rules("a", 1)},${rules("b", 2)}],"npm":{"packageRules":[${rules("c", 3)}]}}}`,
    });
    const links = (key: string) => linksOf(result, key)?.map((l) => l.link);
    expect(links("renovate.packageRules:a")).toEqual(["up/stream#1"]);
    expect(links("renovate.packageRules:b")).toEqual(["up/stream#2"]);
    expect(links("renovate.npm.packageRules:c")).toEqual(["up/stream#3"]);
  });

  it("takes a workaround for line of the description as the rule's, on its own line too", async () => {
    const result = await scanAll({
      "renovate.json": json({
        packageRules: [
          { matchPackageNames: ["a"], enabled: false, description: ["workaround for the timer"] },
        ],
      }),
    });
    expect(linksOf(result, "packageRules:a")).toEqual([
      { link: null, comment: "workaround for the timer" },
    ]);
    expect(found(result)).toEqual([]);
  });
});

const DIFF = lines(
  "diff --git a/x.js b/x.js",
  "--- a/x.js",
  "+++ b/x.js",
  "@@ -1 +1 @@",
  "-a",
  "+b // up/stream#9",
);

describe("a patch's own place", () => {
  it("is the header of a patch-package file, its text before the first diff", async () => {
    const result = await scanAll({
      "package.json": json({ devDependencies: { "patch-package": "^8.0.0" } }),
      "patches/a+1.0.0.patch": `Fixes the timer.\nhttps://github.com/up/stream/pull/7\n\n${DIFF}`,
      "patches/b+1.0.0.patch": `workaround for the timer\n${DIFF}`,
      "patches/c+1.0.0.patch": DIFF,
    });
    expect(linksOf(result, "a")).toEqual([
      {
        link: "https://github.com/up/stream/pull/7",
        comment: "Fixes the timer.\nhttps://github.com/up/stream/pull/7",
      },
    ]);
    expect(linksOf(result, "b")).toEqual([{ link: null, comment: "workaround for the timer" }]);
    expect(linksOf(result, "c")).toEqual([]);
    expect(found(result)).toEqual([]);
  });

  it("is the header of the file a declaration points at, and the comments at the entry", async () => {
    const result = await scanAll({
      "pnpm-workspace.yaml": lines(
        "patchedDependencies:",
        "  # up/stream#1",
        "  a@1.0.0: patches/a.patch",
        "  b@1.0.0: patches/gone.patch",
      ),
      "patches/a.patch": `workaround for the timer — up/stream#2\n--- x.js\n+++ x.js\n@@ -1 +1 @@\n-a\n+b\n`,
    });
    expect(linksOf(result, "patchedDependencies:a")).toEqual([
      { link: "up/stream#1", comment: "up/stream#1" },
      { link: "up/stream#2", comment: "workaround for the timer — up/stream#2" },
    ]);
    expect(linksOf(result, "patchedDependencies:b")).toEqual([]);
    expect(found(result)).toEqual([]);
  });
});

describe("a workaround for comment at an item's own place", () => {
  it("belongs to the item, with a link or without one", async () => {
    const result = await scanAll({
      "requirements.txt": lines(
        "# workaround for the timer",
        "a<2",
        "b<2  # workaround for the clock — up/stream#7",
        "# workaround for nothing here",
        "",
        "c>=2",
      ),
    });
    expect(linksOf(result, "a")).toEqual([{ link: null, comment: "workaround for the timer" }]);
    expect(linksOf(result, "b")).toEqual([
      { link: "up/stream#7", comment: "workaround for the clock — up/stream#7" },
    ]);
    expect(found(result)).toEqual(["requirements.txt:nothing here"]);
  });
});
