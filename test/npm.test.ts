import { describe, expect, it } from "vitest";
import type { Finder, Item, ScanResult } from "../src/index.js";
import { npmCapFinder, npmOverrideFinder, npmPatchFinder, scan } from "../src/index.js";
import { type Files, makeRepo } from "./helpers/repo.js";

async function run(files: Files, finders: Finder[]): Promise<ScanResult> {
  const repo = await makeRepo(files);
  return scan({ directory: repo.root, finders });
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** The keys of the items found in one file. */
const keysIn = (result: ScanResult, file: string) =>
  result.items.filter((item) => item.file === file).map((item) => item.key);

const byKey = (result: ScanResult, key: string): Item | undefined =>
  result.items.find((item) => item.key === key);

describe("npm caps", () => {
  const caps = (files: Files) => run(files, [npmCapFinder]);

  it("finds the ranges narrower than a caret on their own lower bound", async () => {
    const result = await caps({
      "package.json": json({
        dependencies: {
          tilde: "~1.2.3",
          xrange: "1.2.x",
          short: "1.2",
          below: "<2.0.0",
          belowOrAt: "<=1.5",
          hyphen: "1.2.3 - 1.4",
          narrowBetween: ">=1.0.0 <1.5.0",
          exact: "1.2.3",
          caret: "^1.2.3",
          caretWritten: ">=1.2.0 <2.0.0",
          tildeAtZero: "~0.2.3",
          xrangeAtZero: "0.2.x",
          zeroMajor: "0.x",
          tildeMajor: "~1",
          open: ">=1.2.0",
          any: "*",
          empty: "",
        },
      }),
    });
    expect(keysIn(result, "package.json")).toEqual([
      "dependencies:tilde",
      "dependencies:xrange",
      "dependencies:short",
      "dependencies:below",
      "dependencies:belowOrAt",
      "dependencies:hyphen",
      "dependencies:narrowBetween",
      "dependencies:exact",
    ]);
    expect(byKey(result, "dependencies:tilde")).toMatchObject({
      kind: "version-cap",
      place: { start: 3, end: 3 },
      facts: {
        ecosystem: "npm",
        package: { name: "tilde", match: "name" },
        range: "~1.2.3",
        form: "dependency",
      },
    });
  });

  it("judges a union by the part that reaches highest", async () => {
    const result = await caps({
      "package.json": json({
        dependencies: {
          topNarrow: "^16.8.0 || ^17.0.0 || ~18.2.0",
          topCaret: "~1.2.0 || ^2.0.0",
          topOpen: "~1.2.0 || >=3",
          topExact: "^1.0.0 || 2.0.0",
        },
      }),
    });
    expect(keysIn(result, "package.json")).toEqual([
      "dependencies:topNarrow",
      "dependencies:topExact",
    ]);
  });

  it("checks the install sections and peerDependencies, and nothing else", async () => {
    const result = await caps({
      "package.json": json({
        dependencies: { a: "~1.0.0" },
        devDependencies: { b: "~1.0.0" },
        optionalDependencies: { c: "~1.0.0" },
        peerDependencies: { d: "~1.0.0" },
        engines: { node: "~22.1.0" },
        devEngines: { runtime: { name: "node", version: "~22.1.0" } },
        packageManager: "pnpm@9.1.0",
        bundleDependencies: ["a"],
      }),
    });
    expect(keysIn(result, "package.json")).toEqual([
      "dependencies:a",
      "devDependencies:b",
      "optionalDependencies:c",
      "peerDependencies:d",
    ]);
  });

  it("checks registry ranges and aliases, and skips what names no registry range", async () => {
    const result = await caps({
      "package.json": json({
        dependencies: {
          alias: "npm:real-pkg@~1.2.0",
          scopedAlias: "npm:@scope/real@~2.0.0",
          aliasLatest: "npm:real-pkg",
          ws: "workspace:~1.0.0",
          file: "file:../lib",
          link: "link:../lib",
          portal: "portal:../lib",
          github: "github:owner/repo#v1.0.0",
          shorthand: "owner/repo",
          git: "git+https://github.com/owner/repo.git#abc123",
          tarball: "https://example.com/pkg-1.0.0.tgz",
          catalog: "catalog:",
          namedCatalog: "catalog:react18",
          tag: "latest",
          yarnPatch: "patch:lodash@npm%3A4.17.21#./.yarn/patches/lodash.patch",
        },
      }),
    });
    expect(keysIn(result, "package.json")).toEqual([
      "dependencies:alias",
      "dependencies:scopedAlias",
    ]);
    expect(byKey(result, "dependencies:alias")?.facts).toMatchObject({
      package: { name: "real-pkg", match: "name" },
      range: "~1.2.0",
    });
    expect(byKey(result, "dependencies:scopedAlias")?.facts).toMatchObject({
      package: { name: "@scope/real" },
    });
    expect(result.warnings).toEqual([]);
  });

  it("does not check a dependency on one of the repo's own packages", async () => {
    const result = await caps({
      "package.json": json({ name: "root", private: true }),
      "packages/core/package.json": json({ name: "@acme/core", version: "2.3.1" }),
      "packages/app/package.json": json({
        name: "@acme/app",
        dependencies: { "@acme/core": "2.3.1", lodash: "~4.17.0" },
      }),
    });
    expect(keysIn(result, "packages/app/package.json")).toEqual(["dependencies:lodash"]);
  });

  it("does not read a package.json inside node_modules", async () => {
    const result = await caps({
      "node_modules/dep/package.json": json({ name: "dep", dependencies: { a: "~1.0.0" } }),
      "action/node_modules/@s/dep/package.json": json({ dependencies: { b: "~1.0.0" } }),
      "package.json": json({ dependencies: { dep: "~1.0.0" } }),
    });
    expect(result.items.map((item) => item.file)).toEqual(["package.json"]);
    // A package in node_modules is not one of the repo's own packages.
    expect(keysIn(result, "package.json")).toEqual(["dependencies:dep"]);
  });

  describe("pins by policy", () => {
    it("does not count an exact pin as a cap when every counted dependency is exact", async () => {
      const result = await caps({
        "package.json": json({
          dependencies: { a: "1.0.0", ws: "workspace:*", tagged: "latest" },
          devDependencies: { b: "2.0.0" },
          peerDependencies: { react: "^18.0.0", pinnedPeer: "18.2.0" },
        }),
      });
      expect(keysIn(result, "package.json")).toEqual([]);
    });

    it("still finds the other caps of a manifest that pins by policy", async () => {
      const result = await caps({
        "package.json": json({
          dependencies: { a: "1.0.0", b: "2.0.0" },
          peerDependencies: { c: "~3.0.0" },
        }),
      });
      expect(keysIn(result, "package.json")).toEqual(["peerDependencies:c"]);
    });

    it("counts an exact pin as a cap when one counted dependency is not exact", async () => {
      const result = await caps({
        "package.json": json({ dependencies: { a: "1.0.0", b: "^2.0.0" } }),
      });
      expect(keysIn(result, "package.json")).toEqual(["dependencies:a"]);
    });

    it("reads one exact dependency out of one as a policy", async () => {
      const result = await caps({
        "examples/package.json": json({ dependencies: { lodash: "4.17.21" } }),
      });
      expect(result.items).toEqual([]);
    });

    it("does not count a dependency on the repo's own package toward the policy", async () => {
      const result = await caps({
        "packages/core/package.json": json({ name: "@acme/core" }),
        "packages/app/package.json": json({
          name: "@acme/app",
          dependencies: { "@acme/core": "^1.0.0", lodash: "4.17.21" },
        }),
      });
      expect(result.items).toEqual([]);
    });

    it.each([
      [".npmrc", "save-exact=true\n"],
      [".npmrc", "; settings\nsave-exact = true\n"],
      [".npmrc", "save-prefix=\n"],
      [".npmrc", "save-prefix=''\n"],
      [".yarnrc", 'save-prefix ""\n'],
      [".yarnrc", "save-exact true\n"],
      [".yarnrc.yml", 'defaultSemverRangePrefix: ""\n'],
      ["pnpm-workspace.yaml", "saveExact: true\n"],
      ["pnpm-workspace.yaml", "savePrefix: ''\n"],
      ["bunfig.toml", "[install]\nexact = true\n"],
    ])("reads %s %j as saying to save exact", async (name, text) => {
      const result = await caps({
        [name]: text,
        "package.json": json({ dependencies: { a: "1.0.0", b: "^2.0.0" } }),
        "packages/x/package.json": json({ dependencies: { c: "3.0.0", d: "^4.0.0" } }),
      });
      expect(result.items).toEqual([]);
    });

    it.each([
      [".npmrc", "save-exact=false\n"],
      [".npmrc", "save-prefix=~\n"],
      [".yarnrc.yml", 'defaultSemverRangePrefix: "^"\n'],
      ["bunfig.toml", "exact = true\n"],
    ])("does not read %s %j as saying to save exact", async (name, text) => {
      const result = await caps({
        [name]: text,
        "package.json": json({ dependencies: { a: "1.0.0", b: "^2.0.0" } }),
      });
      expect(keysIn(result, "package.json")).toEqual(["dependencies:a"]);
    });

    it("applies config to its own directory and below, not above", async () => {
      const result = await caps({
        "packages/x/.npmrc": "save-exact=true\n",
        "packages/x/package.json": json({ dependencies: { a: "1.0.0", b: "^2.0.0" } }),
        "packages/x/deep/package.json": json({ dependencies: { c: "1.0.0", d: "^2.0.0" } }),
        "package.json": json({ dependencies: { e: "1.0.0", f: "^2.0.0" } }),
        "packages/y/package.json": json({ dependencies: { g: "1.0.0", h: "^2.0.0" } }),
      });
      expect(result.items.map((item) => item.id)).toEqual([
        "version-cap:package.json:dependencies:e",
        "version-cap:packages/y/package.json:dependencies:g",
      ]);
    });

    it("does not read config inside node_modules", async () => {
      const result = await caps({
        "node_modules/x/.npmrc": "save-exact=true\n",
        "node_modules/.npmrc": "save-exact=true\n",
        "package.json": json({ dependencies: { a: "1.0.0", b: "^2.0.0" } }),
      });
      expect(keysIn(result, "package.json")).toEqual(["dependencies:a"]);
    });
  });

  describe("catalogs", () => {
    it("finds the caps of pnpm's catalogs, and not the references to them", async () => {
      const result = await caps({
        "pnpm-workspace.yaml": [
          "packages:",
          "  - packages/*",
          "catalog:",
          "  react: ~18.2.0",
          "  lodash: ^4.17.0",
          "  zod: 3.22.4",
          "catalogs:",
          "  react17:",
          "    react: 17",
          "    react-dom: '~17.0.2'",
          "",
        ].join("\n"),
        "packages/app/package.json": json({
          dependencies: { react: "catalog:", "react-dom": "catalog:react17" },
        }),
      });
      expect(result.items.map((item) => [item.id, item.place?.start])).toEqual([
        ["version-cap:pnpm-workspace.yaml:catalog:react", 4],
        ["version-cap:pnpm-workspace.yaml:catalog:zod", 6],
        ["version-cap:pnpm-workspace.yaml:catalogs.react17:react-dom", 10],
      ]);
      expect(byKey(result, "catalogs.react17:react-dom")?.facts).toEqual({
        ecosystem: "npm",
        package: { name: "react-dom", match: "name" },
        range: "~17.0.2",
        form: "dependency",
      });
    });

    it("finds the caps of Bun's catalogs under workspaces", async () => {
      const result = await caps({
        "package.json": json({
          workspaces: {
            packages: ["packages/*"],
            catalog: { react: "~19.0.0" },
            catalogs: { testing: { jest: "30.0.0", vitest: "^3.0.0" } },
          },
          dependencies: { a: "^1.0.0" },
        }),
      });
      expect(keysIn(result, "package.json")).toEqual([
        "workspaces.catalog:react",
        "workspaces.catalogs.testing:jest",
      ]);
    });

    it("reads Bun's top-level catalogs only when workspaces holds none", async () => {
      const result = await caps({
        "a/package.json": json({
          workspaces: ["packages/*"],
          catalog: { react: "~19.0.0" },
          catalogs: { testing: { jest: "~30.0.0" } },
        }),
        "b/package.json": json({
          workspaces: { packages: ["packages/*"], catalog: { vue: "~3.5.0" } },
          catalog: { react: "~19.0.0" },
        }),
        "c/package.json": json({ catalog: { react: "~19.0.0" } }),
      });
      expect(result.items.map((item) => item.id)).toEqual([
        "version-cap:a/package.json:catalog:react",
        "version-cap:a/package.json:catalogs.testing:jest",
        "version-cap:b/package.json:workspaces.catalog:vue",
      ]);
    });

    it("judges a catalog's pin policy over its own entries", async () => {
      const result = await caps({
        "pnpm-workspace.yaml": "catalog:\n  a: 1.0.0\n  b: 2.0.0\n",
        "package.json": json({ dependencies: { c: "3.0.0", d: "^4.0.0" } }),
      });
      expect(result.items.map((item) => item.id)).toEqual([
        "version-cap:package.json:dependencies:c",
      ]);
    });
  });

  it("warns about a package.json it cannot parse, and finds nothing in it", async () => {
    const result = await caps({
      "package.json": '{ "dependencies": { "a": "~1.0.0", } }\n',
      "pnpm-workspace.yaml": "catalog: [unclosed\n",
    });
    expect(result.items).toEqual([]);
    expect(result.warnings.map(({ file, finder }) => [file, finder])).toEqual([
      ["package.json", "npm-caps"],
      ["pnpm-workspace.yaml", "npm-caps"],
    ]);
  });
});

describe("npm overrides", () => {
  const overrides = (files: Files) => run(files, [npmOverrideFinder]);

  it("finds npm's overrides, flat and nested, one item per leaf", async () => {
    const result = await overrides({
      "package.json": json({
        overrides: {
          foo: "1.0.0",
          "bar@^2": "2.1.0",
          parent: { child: "3.0.0", "@s/deep": { leaf: "$leaf" } },
          dotted: { ".": "4.0.0", inner: "5.0.0" },
        },
      }),
    });
    expect(result.items.map((item) => [item.key, item.facts])).toEqual([
      ["overrides:foo", { ecosystem: "npm", package: "foo", selector: ["foo"], value: "1.0.0" }],
      [
        "overrides:bar@^2",
        { ecosystem: "npm", package: "bar", selector: ["bar@^2"], value: "2.1.0" },
      ],
      [
        "overrides:parent > child",
        { ecosystem: "npm", package: "child", selector: ["parent", "child"], value: "3.0.0" },
      ],
      [
        "overrides:parent > @s/deep > leaf",
        {
          ecosystem: "npm",
          package: "leaf",
          selector: ["parent", "@s/deep", "leaf"],
          value: "$leaf",
        },
      ],
      [
        "overrides:dotted > .",
        { ecosystem: "npm", package: "dotted", selector: ["dotted", "."], value: "4.0.0" },
      ],
      [
        "overrides:dotted > inner",
        { ecosystem: "npm", package: "inner", selector: ["dotted", "inner"], value: "5.0.0" },
      ],
    ]);
    expect(byKey(result, "overrides:parent > child")?.place).toEqual({ start: 6, end: 6 });
  });

  it("finds Yarn's resolutions, leaving out its patches", async () => {
    const result = await overrides({
      "package.json": json({
        resolutions: {
          foo: "1.0.0",
          "**/bar": "2.0.0",
          "parent/baz": "3.0.0",
          "@s/parent/@s/qux": "4.0.0",
          "quux@npm:^1": "1.5.0",
          lodash: "patch:lodash@npm%3A4.17.21#./.yarn/patches/lodash.patch",
        },
      }),
    });
    expect(
      result.items.map((item) => [item.key, (item.facts as { package: string }).package]),
    ).toEqual([
      ["resolutions:foo", "foo"],
      ["resolutions:**/bar", "bar"],
      ["resolutions:parent/baz", "baz"],
      ["resolutions:@s/parent/@s/qux", "@s/qux"],
      ["resolutions:quux@npm:^1", "quux"],
    ]);
  });

  it("finds pnpm's overrides in package.json and in pnpm-workspace.yaml", async () => {
    const result = await overrides({
      "package.json": json({
        pnpm: { overrides: { "a@1>foo@<2": "2.0.0", "bar@>=1 <3": "2.5.0", baz: "-" } },
      }),
      "pnpm-workspace.yaml": "overrides:\n  qux: 1.0.0\n  '@s/x>@s/y': ^2.0.0\n",
    });
    expect(
      result.items.map((item) => [item.id, (item.facts as { package: string }).package]),
    ).toEqual([
      ["override:package.json:pnpm.overrides:a@1>foo@<2", "foo"],
      ["override:package.json:pnpm.overrides:bar@>=1 <3", "bar"],
      ["override:package.json:pnpm.overrides:baz", "baz"],
      ["override:pnpm-workspace.yaml:overrides:qux", "qux"],
      ["override:pnpm-workspace.yaml:overrides:@s/x>@s/y", "@s/y"],
    ]);
    expect(byKey(result, "pnpm.overrides:baz")?.facts).toMatchObject({ value: "-" });
    expect(byKey(result, "overrides:qux")?.place).toEqual({ start: 2, end: 2 });
  });

  it("records an override wherever it is written, root or not", async () => {
    const result = await overrides({
      "package.json": json({ workspaces: ["packages/*"] }),
      "packages/a/package.json": json({ overrides: { foo: "1.0.0" } }),
    });
    expect(result.items.map((item) => item.id)).toEqual([
      "override:packages/a/package.json:overrides:foo",
    ]);
  });
});

describe("npm patches", () => {
  const patches = (files: Files) => run(files, [npmPatchFinder]);
  const header = "diff --git a/node_modules/x/index.js b/node_modules/x/index.js\n--- a\n+++ b\n";

  it("finds pnpm's patchedDependencies in package.json and in pnpm-workspace.yaml", async () => {
    const result = await patches({
      "package.json": json({
        pnpm: { patchedDependencies: { "lodash@4.17.21": "patches/lodash@4.17.21.patch" } },
      }),
      "pnpm-workspace.yaml": "patchedDependencies:\n  express: patches/express.patch\n",
      "patches/lodash@4.17.21.patch": header,
      "patches/express.patch": header,
    });
    expect(result.items.map((item) => [item.id, item.place, item.facts])).toEqual([
      [
        "patch:package.json:pnpm.patchedDependencies:lodash",
        { start: 4, end: 4 },
        {
          form: "pnpm",
          package: "lodash",
          parents: [],
          version: "4.17.21",
          patchFile: "patches/lodash@4.17.21.patch",
        },
      ],
      [
        "patch:pnpm-workspace.yaml:patchedDependencies:express",
        { start: 2, end: 2 },
        {
          form: "pnpm",
          package: "express",
          parents: [],
          version: null,
          patchFile: "patches/express.patch",
        },
      ],
    ]);
    expect(result.warnings).toEqual([]);
  });

  it("finds Bun's patchedDependencies, a path relative to its package.json", async () => {
    const result = await patches({
      "apps/web/package.json": json({
        patchedDependencies: { "@s/pkg@1.0.0": "patches/@s%2Fpkg@1.0.0.patch" },
      }),
      "apps/web/patches/@s%2Fpkg@1.0.0.patch": header,
    });
    expect(result.items.map((item) => [item.key, item.facts])).toEqual([
      [
        "patchedDependencies:@s/pkg",
        {
          form: "bun",
          package: "@s/pkg",
          parents: [],
          version: "1.0.0",
          patchFile: "apps/web/patches/@s%2Fpkg@1.0.0.patch",
        },
      ],
    ]);
  });

  it("finds Yarn's patch: values in dependencies and resolutions", async () => {
    const result = await patches({
      ".yarnrc.yml": "nodeLinker: node-modules\n",
      "package.json": json({
        workspaces: ["packages/*"],
        resolutions: {
          "lodash@npm:4.17.21":
            "patch:lodash@npm%3A4.17.21#~/.yarn/patches/lodash-npm-4.17.21-abc.patch",
        },
      }),
      "packages/a/package.json": json({
        dependencies: {
          "@s/pkg": "patch:@s/pkg@npm%3A^2.0.0#./patches/pkg.patch::version=2.0.0&hash=abc",
        },
      }),
      ".yarn/patches/lodash-npm-4.17.21-abc.patch": header,
      "packages/a/patches/pkg.patch": header,
    });
    expect(result.items.map((item) => [item.id, item.facts])).toEqual([
      [
        "patch:package.json:resolutions:lodash",
        {
          form: "yarn",
          package: "lodash",
          parents: [],
          version: "4.17.21",
          patchFile: ".yarn/patches/lodash-npm-4.17.21-abc.patch",
        },
      ],
      [
        "patch:packages/a/package.json:dependencies:@s/pkg",
        {
          form: "yarn",
          package: "@s/pkg",
          parents: [],
          version: "^2.0.0",
          patchFile: "packages/a/patches/pkg.patch",
        },
      ],
    ]);
    expect(result.warnings).toEqual([]);
  });

  it("reads Yarn's several paths, its optional mark, and leaves out its built-in patches", async () => {
    const result = await patches({
      "package.json": json({
        dependencies: {
          a: "patch:a@npm%3A1.0.0#./patches/one.patch&optional!./patches/two.patch",
          typescript: "patch:typescript@npm%3A5.0.0#optional!builtin<compat/typescript>",
        },
      }),
      "patches/one.patch": header,
      "patches/two.patch": header,
    });
    expect(
      result.items.map((item) => [
        item.identity.key,
        (item.facts as { patchFile: string }).patchFile,
      ]),
    ).toEqual([
      ["dependencies:a", "patches/one.patch"],
      ["dependencies:a (2)", "patches/two.patch"],
    ]);
    expect(result.warnings).toEqual([]);
  });

  it("reads a relative path in Yarn's resolutions from the project's top", async () => {
    const result = await patches({
      "yarn.lock": "",
      "packages/a/package.json": json({
        resolutions: { lodash: "patch:lodash@npm%3A4.17.21#./.yarn/patches/lodash.patch" },
      }),
      ".yarn/patches/lodash.patch": header,
    });
    expect(result.items.map((item) => (item.facts as { patchFile: string }).patchFile)).toEqual([
      ".yarn/patches/lodash.patch",
    ]);
    expect(result.warnings).toEqual([]);
  });

  it("keeps a declaration whose patch file is not tracked, with a warning", async () => {
    const result = await patches({
      "package.json": json({ patchedDependencies: { "left-pad@1.3.0": "patches/missing.patch" } }),
    });
    expect(result.items.map((item) => item.key)).toEqual(["patchedDependencies:left-pad"]);
    expect(result.warnings).toEqual([
      {
        file: "package.json",
        finder: "npm-patches",
        message: 'the patch file "patches/missing.patch" of left-pad is not a tracked file',
      },
    ]);
  });

  describe("patch-package", () => {
    const app = (extra: Record<string, unknown> = {}) =>
      json({ name: "app", scripts: { postinstall: "patch-package" }, ...extra });

    it("finds the patches in patches/ next to a package.json that runs patch-package", async () => {
      const result = await patches({
        "package.json": app(),
        "patches/lodash+4.17.21.patch": `${header}@@ -1 +1 @@\n-a\n+b\n`,
        "patches/@types+node+20.1.0.patch": header,
        "patches/parent++child+1.0.0.patch": header,
        "patches/@s+parent++@s+child+2.0.0.patch": header,
        "patches/devonly+1.0.0.dev.patch": header,
        "patches/seq+1.0.0+001+first.patch": header,
        "patches/README.md": "notes\n",
        "patches/not-patch-package.patch": header,
      });
      expect(result.items.map((item) => [item.file, item.key, item.place?.end])).toEqual([
        ["patches/@s+parent++@s+child+2.0.0.patch", "@s/parent > @s/child", 3],
        ["patches/@types+node+20.1.0.patch", "@types/node", 3],
        ["patches/devonly+1.0.0.dev.patch", "devonly", 3],
        ["patches/lodash+4.17.21.patch", "lodash", 6],
        ["patches/parent++child+1.0.0.patch", "parent > child", 3],
        ["patches/seq+1.0.0+001+first.patch", "seq", 3],
      ]);
      expect(byKey(result, "parent > child")?.facts).toEqual({
        form: "patch-package",
        package: "child",
        parents: ["parent"],
        version: "1.0.0",
        patchFile: "patches/parent++child+1.0.0.patch",
      });
      expect(result.warnings).toEqual([]);
    });

    it("reads a subfolder as part of the name, as patch-package does", async () => {
      const result = await patches({
        "package.json": app(),
        "patches/@scope/name+1.0.0.patch": header,
        "patches/a+b+c+1.0.0.patch": header,
        "patches/lodash+4.17.21+001+a+b.patch": header,
        "patches/lodash+notaversion.patch": header,
      });
      expect(result.items.map((item) => [item.file, item.key])).toEqual([
        ["patches/@scope/name+1.0.0.patch", "@scope/name"],
      ]);
    });

    it("needs a package.json beside the folder that names patch-package", async () => {
      const result = await patches({
        "package.json": json({ name: "app", scripts: { build: "tsc" } }),
        "patches/lodash+4.17.21.patch": header,
        "deps/package.json": json({ devDependencies: { "patch-package": "^8.0.0" } }),
        "deps/patches/react+18.2.0.patch": header,
        "elsewhere/patches/vue+3.0.0.patch": header,
      });
      expect(result.items.map((item) => item.file)).toEqual(["deps/patches/react+18.2.0.patch"]);
    });

    it("reads the folder a --patch-dir names", async () => {
      const result = await patches({
        "package.json": json({
          scripts: { postinstall: "npx patch-package --patch-dir tools/fixes" },
        }),
        "tools/fixes/lodash+4.17.21.patch": header,
        "patches/react+18.2.0.patch": header,
      });
      expect(result.items.map((item) => item.file)).toEqual([
        "patches/react+18.2.0.patch",
        "tools/fixes/lodash+4.17.21.patch",
      ]);
    });

    it("does not count a patch file a declaration points at", async () => {
      const result = await patches({
        "package.json": app({
          patchedDependencies: { "lodash@4.17.21": "patches/lodash+4.17.21.patch" },
        }),
        "patches/lodash+4.17.21.patch": header,
      });
      expect(
        result.items.map((item) => [item.file, (item.facts as { form: string }).form]),
      ).toEqual([["package.json", "bun"]]);
    });
  });
});
