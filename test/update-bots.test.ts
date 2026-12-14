import { describe, expect, it } from "vitest";
import type { Item, ScanResult } from "../src/index.js";
import { renderJson, scan, updateBotFinders } from "../src/index.js";
import { type Files, makeRepo } from "./helpers/repo.js";

async function holds(files: Files): Promise<ScanResult> {
  const repo = await makeRepo(files);
  return scan({ directory: repo.root, finders: updateBotFinders });
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const lines = (...text: string[]) => `${text.join("\n")}\n`;

/** The keys of the items found in one file. */
const keysIn = (result: ScanResult, file: string) =>
  result.items.filter((item) => item.file === file).map((item) => item.identity.key);

const byKey = (result: ScanResult, key: string): Item | undefined =>
  result.items.find((item) => item.identity.key === key);

const facts = (result: ScanResult, key: string) => byKey(result, key)?.facts;

const messages = (result: ScanResult) => result.warnings.map((w) => `${w.file}: ${w.message}`);

/** A Renovate config whose one package rule disables `a`. */
const disablesA = json({ packageRules: [{ matchPackageNames: ["a"], enabled: false }] });

describe("the config in force", () => {
  it("reads only the first Renovate config in Renovate's order", async () => {
    const result = await holds({
      ".github/renovate.json5": disablesA,
      ".renovaterc": disablesA,
      "renovate.jsonc": disablesA,
      "package.json": json({ renovate: { ignoreDeps: ["b"] } }),
    });
    expect(result.items.map((item) => item.file)).toEqual(["renovate.jsonc"]);
  });

  it("reads each later place when the earlier ones are absent", async () => {
    for (const file of [
      "renovate.json",
      "renovate.json5",
      ".github/renovate.json",
      ".github/renovate.jsonc",
      ".gitlab/renovate.json",
      ".gitlab/renovate.json5",
      ".renovaterc",
      ".renovaterc.json",
      ".renovaterc.jsonc",
      ".renovaterc.json5",
    ]) {
      const result = await holds({ [file]: disablesA, ".renovaterc.json5": disablesA });
      expect(result.items.map((item) => item.file)).toEqual([file]);
    }
  });

  it("reads the renovate key of the root package.json last", async () => {
    const result = await holds({
      "package.json": json({ name: "app", renovate: { ignoreDeps: ["b"] } }),
      "web/package.json": json({ renovate: { ignoreDeps: ["c"] } }),
    });
    expect(keysIn(result, "package.json")).toEqual(["renovate.ignoreDeps:b"]);
    expect(keysIn(result, "web/package.json")).toEqual([]);
  });

  it("reads both Dependabot files when both are tracked, and no other place", async () => {
    const dependabot = lines(
      "version: 2",
      "updates:",
      "  - package-ecosystem: npm",
      '    directory: "/"',
      "    ignore:",
      "      - dependency-name: a",
    );
    const result = await holds({
      ".github/dependabot.yml": dependabot,
      ".github/dependabot.yaml": dependabot,
      "dependabot.yml": dependabot,
      "web/.github/dependabot.yml": dependabot,
      "web/renovate.json": disablesA,
      "config/renovate.json": disablesA,
    });
    expect(result.items.map((item) => item.file)).toEqual([
      ".github/dependabot.yaml",
      ".github/dependabot.yml",
    ]);
    expect(result.warnings).toEqual([]);
  });
});

describe("how a config file is parsed", () => {
  it("reads JSON with comments and trailing commas in .json, .jsonc and extensionless files", async () => {
    const text = lines(
      "{",
      "  // the rules",
      '  "packageRules": [',
      '    { "matchPackageNames": ["a"], "enabled": false, },',
      "  ],",
      "}",
    );
    for (const file of ["renovate.json", "renovate.jsonc", ".renovaterc"]) {
      const result = await holds({ [file]: text });
      expect(keysIn(result, file)).toEqual(["packageRules:a"]);
      expect(result.warnings).toEqual([]);
    }
  });

  it("reads .json5 as JSON5", async () => {
    const result = await holds({
      "renovate.json5": lines(
        "{",
        "  packageRules: [",
        "    { matchPackageNames: ['a'], allowedVersions: '<2', },",
        "  ],",
        "}",
      ),
    });
    expect(facts(result, "packageRules:a")).toMatchObject({ range: "<2" });
  });

  it("warns about a file that does not parse, and a package.json read as plain JSON", async () => {
    const broken = await holds({ "renovate.json": "{ packageRules: [ }\n" });
    expect(broken.items).toEqual([]);
    expect(broken.warnings).toHaveLength(1);
    expect(broken.warnings[0]).toMatchObject({ file: "renovate.json", finder: "renovate-caps" });
    expect(broken.warnings[0]?.message).toMatch(/could not be parsed as JSON with comments/);

    const commented = await holds({
      "package.json": lines("{", "  // a comment", '  "renovate": { "ignoreDeps": ["a"] }', "}"),
    });
    expect(commented.items).toEqual([]);
    expect(messages(commented)[0]).toMatch(/^package\.json: could not be parsed as JSON:/);

    const yaml = await holds({ ".github/dependabot.yml": "updates: [\n" });
    expect(messages(yaml)[0]).toMatch(/^\.github\/dependabot\.yml: could not be parsed as YAML/);
  });

  it("gives nothing for a renovate key that is a string", async () => {
    const result = await holds({ "package.json": json({ renovate: "github>org/presets" }) });
    expect(result.items).toEqual([]);
    expect(result.warnings).toEqual([]);
  });
});

describe("where rules are read in a Renovate config", () => {
  it("reads packageRules and ignoreDeps at the top and in a manager block only", async () => {
    const result = await holds({
      "renovate.json": json({
        ignoreDeps: ["a"],
        packageRules: [
          {
            matchPackageNames: ["b"],
            enabled: false,
            packageRules: [{ matchPackageNames: ["nested"], enabled: false }],
          },
        ],
        npm: {
          ignoreDeps: ["c"],
          packageRules: [{ matchPackageNames: ["d"], enabled: false }],
        },
        major: { packageRules: [{ matchPackageNames: ["in-update-type"], enabled: false }] },
        vulnerabilityAlerts: {
          packageRules: [{ matchPackageNames: ["in-alerts"], enabled: false }],
        },
        js: { packageRules: [{ matchPackageNames: ["in-language"], enabled: false }] },
      }),
    });
    expect(keysIn(result, "renovate.json")).toEqual([
      "ignoreDeps:a",
      "packageRules:b",
      "npm.ignoreDeps:c",
      "npm.packageRules:d",
    ]);
    expect(result.warnings).toEqual([]);
  });
});

describe("a Renovate hold-back", () => {
  it("is allowedVersions, enabled: false, a disabled step block, or an ignoreDeps entry", async () => {
    const result = await holds({
      "renovate.json": json({
        ignoreDeps: ["ignored"],
        packageRules: [
          { matchPackageNames: ["allowed"], allowedVersions: "<2" },
          { matchPackageNames: ["disabled"], enabled: false },
          { matchPackageNames: ["major-off"], matchUpdateTypes: ["major", "pin"], enabled: false },
          { matchPackageNames: ["block"], major: { enabled: false } },
          { matchPackageNames: ["pin-off"], matchUpdateTypes: ["pin", "digest"], enabled: false },
          { matchPackageNames: ["block-on"], minor: { enabled: true } },
          {
            matchPackageNames: ["other-settings"],
            dependencyDashboardApproval: true,
            minimumReleaseAge: "3 days",
            schedule: ["on monday"],
            prConcurrentLimit: 1,
            followTag: "next",
            rangeStrategy: "pin",
            updatePinnedDependencies: false,
            ignoreUnstable: true,
            respectLatest: true,
            ignoreDeprecated: true,
            maxMajorIncrement: 1,
          },
        ],
      }),
    });
    expect(keysIn(result, "renovate.json")).toEqual([
      "ignoreDeps:ignored",
      "packageRules:allowed",
      "packageRules:disabled",
      "packageRules:major-off",
      "packageRules:block",
    ]);
  });
});

describe("a Dependabot hold-back", () => {
  it("is every ignore entry, and nothing else", async () => {
    const result = await holds({
      ".github/dependabot.yml": lines(
        "version: 2",
        "updates:",
        "  - package-ecosystem: npm",
        '    directory: "/"',
        "    allow:",
        "      - dependency-name: allowed",
        "    cooldown:",
        "      default-days: 5",
        "    open-pull-requests-limit: 3",
        "    versioning-strategy: increase",
        "    ignore:",
        "      - dependency-name: versions",
        '        versions: ["4.x", ">= 5"]',
        "      - dependency-name: types",
        '        update-types: ["version-update:semver-major"]',
        "      - dependency-name: both",
        '        versions: ["2.x"]',
        '        update-types: ["version-update:semver-minor", "version-update:semver-patch"]',
        "      - dependency-name: alone",
      ),
    });
    const at = "updates[npm, /].ignore";
    expect(keysIn(result, ".github/dependabot.yml")).toEqual([
      `${at}:versions`,
      `${at}:types`,
      `${at}:both`,
      `${at}:alone`,
    ]);
    expect(facts(result, `${at}:both`)).toEqual({
      ecosystem: "npm",
      package: { name: "both", match: "name" },
      range: null,
      form: "update-bot-rule",
      bot: "dependabot",
      ignoredVersions: ["2.x"],
      updateTypes: ["version-update:semver-minor", "version-update:semver-patch"],
    });
    expect(facts(result, `${at}:alone`)).toMatchObject({
      ignoredVersions: null,
      updateTypes: null,
    });
  });
});

describe("which matchers name a package", () => {
  it("is matchPackageNames and matchDepNames in Renovate", async () => {
    const result = await holds({
      "renovate.json": json({
        packageRules: [
          { matchPackageNames: ["by-package"], enabled: false },
          { matchDepNames: ["by-dep"], enabled: false },
          { matchPackagePatterns: ["^deprecated"], enabled: false },
          { matchPackagePrefixes: ["prefix-"], enabled: false },
          { excludePackageNames: ["excluded"], enabled: false },
          { matchSourceUrls: ["https://github.com/org/repo"], enabled: false },
          { matchDatasources: ["npm"], enabled: false },
        ],
      }),
    });
    expect(keysIn(result, "renovate.json")).toEqual([
      "packageRules:by-package",
      "packageRules:by-dep",
    ]);
  });

  it("is dependency-name in Dependabot", async () => {
    const result = await holds({
      ".github/dependabot.yml": lines(
        "updates:",
        "  - package-ecosystem: pip",
        "    directory: /",
        "    ignore:",
        '      - versions: ["2.x"]',
        "      - dependency-name: requests",
      ),
    });
    expect(keysIn(result, ".github/dependabot.yml")).toEqual(["updates[pip, /].ignore:requests"]);
  });
});

describe("every package, and negations", () => {
  it("gives no item for the literal * in either bot, and an item for any other pattern", async () => {
    const result = await holds({
      "renovate.json": json({
        ignoreDeps: ["*"],
        packageRules: [
          { matchPackageNames: ["*"], enabled: false },
          { matchPackageNames: ["**", "/.*/"], enabled: false },
        ],
      }),
      ".github/dependabot.yml": lines(
        "updates:",
        "  - package-ecosystem: npm",
        "    directory: /",
        "    ignore:",
        '      - dependency-name: "*"',
        '      - dependency-name: "@types/*"',
      ),
    });
    expect(keysIn(result, "renovate.json")).toEqual(["packageRules:**", "packageRules:/.*/"]);
    expect(keysIn(result, ".github/dependabot.yml")).toEqual(["updates[npm, /].ignore:@types/*"]);
  });

  it("never makes a negation an item, nor records it on the items beside it", async () => {
    const result = await holds({
      "renovate.json": json({
        packageRules: [
          { matchPackageNames: ["@org/*", "!@org/core"], enabled: false },
          { matchPackageNames: ["!a", "!b"], enabled: false },
        ],
        ignoreDeps: ["!c"],
      }),
    });
    expect(keysIn(result, "renovate.json")).toEqual(["packageRules:@org/*"]);
    expect(JSON.stringify(byKey(result, "packageRules:@org/*"))).not.toContain("core");
  });
});

describe("one item per package named", () => {
  it("gives one item per entry of either list, and one per ignoreDeps entry", async () => {
    const result = await holds({
      "renovate.json": json({
        ignoreDeps: ["x", "y"],
        packageRules: [
          {
            matchPackageNames: ["a", "b"],
            matchDepNames: ["c", "a"],
            allowedVersions: "<3",
            major: { enabled: false },
          },
        ],
      }),
    });
    // Items at one place are ordered by their identity.
    expect(keysIn(result, "renovate.json")).toEqual([
      "ignoreDeps:x",
      "ignoreDeps:y",
      "packageRules:a",
      "packageRules:a (2)",
      "packageRules:b",
      "packageRules:c",
    ]);
    expect(facts(result, "packageRules:b")).toMatchObject({
      range: "<3",
      updateTypes: ["major"],
    });
  });
});

describe("a name or a pattern", () => {
  it("tells an exact name from a glob or a regex, and carries the entry as written", async () => {
    const result = await holds({
      "renovate.json": json({
        packageRules: [
          {
            matchPackageNames: [
              "@scope/name",
              "@scope/**",
              "/^eslint/",
              "/^Eslint/i",
              "react{,-dom}",
            ],
            enabled: false,
          },
        ],
      }),
    });
    const matches = result.items.map((item) =>
      item.kind === "version-cap" ? [item.facts.package.name, item.facts.package.match] : [],
    );
    expect(matches).toHaveLength(5);
    expect(matches).toEqual(
      expect.arrayContaining([
        ["@scope/name", "name"],
        ["@scope/**", "pattern"],
        ["/^eslint/", "pattern"],
        ["/^Eslint/i", "pattern"],
        ["react{,-dom}", "pattern"],
      ]),
    );
  });
});

describe("the place", () => {
  it("sits a rule's items at the whole rule, an ignoreDeps item at its entry, and a Dependabot item at its ignore entry", async () => {
    const result = await holds({
      "renovate.json": json({
        ignoreDeps: ["x"],
        packageRules: [{ matchPackageNames: ["a", "b"], enabled: false }],
      }),
      ".github/dependabot.yml": lines(
        "updates:",
        "  - package-ecosystem: npm",
        "    directory: /",
        "    ignore:",
        "      - dependency-name: a",
        '        versions: ["2.x"]',
        "",
        "      # the next one",
        "      - dependency-name: b",
        "",
        "  - package-ecosystem: pip",
        "    directory: /",
      ),
    });
    expect(byKey(result, "ignoreDeps:x")?.place).toEqual({ start: 3, end: 3 });
    expect(byKey(result, "packageRules:a")?.place).toEqual({ start: 6, end: 12 });
    expect(byKey(result, "packageRules:b")?.place).toEqual({ start: 6, end: 12 });
    expect(byKey(result, "updates[npm, /].ignore:a")?.place).toEqual({ start: 5, end: 6 });
    expect(byKey(result, "updates[npm, /].ignore:b")?.place).toEqual({ start: 9, end: 9 });
  });
});

describe("the key", () => {
  it("names a manager block's rules and the renovate key of package.json in the path", async () => {
    const result = await holds({
      "package.json": json({
        renovate: {
          packageRules: [{ matchPackageNames: ["a"], enabled: false }],
          npm: { ignoreDeps: ["b"] },
        },
      }),
    });
    expect(keysIn(result, "package.json")).toEqual([
      "renovate.packageRules:a",
      "renovate.npm.ignoreDeps:b",
    ]);
  });

  it("names a Dependabot updates entry by its ecosystem, directories and target branch", async () => {
    const result = await holds({
      ".github/dependabot.yml": lines(
        "updates:",
        "  - package-ecosystem: npm",
        "    directory: /",
        "    ignore: [{ dependency-name: a }]",
        "  - package-ecosystem: npm",
        "    directory: /",
        "    target-branch: develop",
        "    ignore: [{ dependency-name: a }]",
        "  - package-ecosystem: bun",
        '    directories: ["/web", "/api"]',
        "    ignore: [{ dependency-name: a }, { dependency-name: a }]",
      ),
    });
    expect(keysIn(result, ".github/dependabot.yml")).toEqual([
      "updates[npm, /].ignore:a",
      "updates[npm, /, develop].ignore:a",
      "updates[bun, [/web, /api]].ignore:a",
      "updates[bun, [/web, /api]].ignore:a (2)",
    ]);
  });

  it("is the same on every scan and unmoved by an unrelated edit", async () => {
    const before = await holds({
      "renovate.json": json({ packageRules: [{ matchPackageNames: ["a"], enabled: false }] }),
    });
    const after = await holds({
      "renovate.json": json({
        packageRules: [
          { matchPackageNames: ["z"], rangeStrategy: "pin" },
          { matchPackageNames: ["a"], enabled: false },
        ],
      }),
    });
    expect(before.items.map((item) => item.id)).toEqual(after.items.map((item) => item.id));
  });
});

describe("the ecosystem", () => {
  it("reads Dependabot's package-ecosystem, and gives nothing for another ecosystem", async () => {
    const entry = (ecosystem: string) => [
      `  - package-ecosystem: ${ecosystem}`,
      "    directory: /",
      "    ignore: [{ dependency-name: a }]",
    ];
    const result = await holds({
      ".github/dependabot.yml": lines(
        "updates:",
        ...entry("npm"),
        ...entry("bun"),
        ...entry("pip"),
        ...entry("uv"),
        ...entry("cargo"),
        ...entry("github-actions"),
      ),
    });
    const ecosystems = result.items.map((item) =>
      item.kind === "version-cap" ? [item.identity.key, item.facts.ecosystem] : [],
    );
    expect(ecosystems).toEqual([
      ["updates[npm, /].ignore:a", "npm"],
      ["updates[bun, /].ignore:a", "npm"],
      ["updates[pip, /].ignore:a", "pypi"],
      ["updates[uv, /].ignore:a", "pypi"],
    ]);
    expect(result.warnings).toEqual([]);
  });

  it("reads a Renovate rule's scope from its matchers and its manager block", async () => {
    const rule = (name: string, scope: object) => ({
      matchPackageNames: [name],
      enabled: false,
      ...scope,
    });
    const result = await holds({
      "renovate.json": json({
        packageRules: [
          rule("datasource-npm", { matchDatasources: ["npm"] }),
          rule("datasource-pypi", { matchDatasources: ["pypi"] }),
          rule("category-js", { matchCategories: ["js"] }),
          rule("category-python", { matchCategories: ["python"] }),
          rule("manager-poetry", { matchManagers: ["poetry"] }),
          rule("npm-beside-other", { matchManagers: ["npm", "gomod", "cargo"] }),
          rule("both", { matchDatasources: ["npm"], matchManagers: ["pip_requirements"] }),
          rule("either-manager", { matchManagers: ["mise"] }),
          rule("outside", { matchDatasources: ["go", "docker"] }),
          rule("no-scope", {}),
          rule("glob-matcher", { matchManagers: ["pip*"] }),
          rule("negated-matcher", { matchDatasources: ["!docker"] }),
          rule("glob-beside-exact", { matchManagers: ["/^pip/"], matchDatasources: ["pypi"] }),
          rule("glob-beside-outside", { matchManagers: ["/^pip/"], matchDatasources: ["go"] }),
        ],
        pip_requirements: { packageRules: [rule("in-pip-block", {})] },
        gomod: {
          ignoreDeps: ["in-gomod-block"],
          packageRules: [rule("gomod-with-npm", { matchDatasources: ["npm"] })],
        },
      }),
    });
    const ecosystems = Object.fromEntries(
      result.items.map((item) => [
        item.identity.key,
        item.kind === "version-cap" ? item.facts.ecosystem : undefined,
      ]),
    );
    expect(ecosystems).toEqual({
      "packageRules:datasource-npm": "npm",
      "packageRules:datasource-pypi": "pypi",
      "packageRules:category-js": "npm",
      "packageRules:category-python": "pypi",
      "packageRules:manager-poetry": "pypi",
      "packageRules:npm-beside-other": "npm",
      "packageRules:both": null,
      "packageRules:either-manager": null,
      "packageRules:no-scope": null,
      "packageRules:glob-matcher": null,
      "packageRules:negated-matcher": null,
      "packageRules:glob-beside-exact": "pypi",
      "pip_requirements.packageRules:in-pip-block": "pypi",
      "gomod.packageRules:gomod-with-npm": "npm",
    });
    expect(result.warnings).toEqual([]);
  });
});

describe("the facts of an update-bot cap", () => {
  it("carries the range of allowedVersions as written, and the update types the rule lists", async () => {
    const result = await holds({
      "renovate.json": json({
        packageRules: [
          { matchPackageNames: ["regex"], allowedVersions: "/^1\\.\\d+$/" },
          { matchPackageNames: ["template"], allowedVersions: "<={{major}}.9" },
          {
            matchPackageNames: ["typed"],
            matchUpdateTypes: ["major", "pin", "digest"],
            enabled: false,
          },
          { matchPackageNames: ["steps"], major: { enabled: false }, minor: { enabled: false } },
          { matchPackageNames: ["all"], enabled: false },
        ],
        ignoreDeps: ["ignored"],
      }),
    });
    expect(facts(result, "packageRules:regex")).toEqual({
      ecosystem: null,
      package: { name: "regex", match: "name" },
      range: "/^1\\.\\d+$/",
      form: "update-bot-rule",
      bot: "renovate",
      ignoredVersions: null,
      updateTypes: null,
    });
    expect(facts(result, "packageRules:template")).toMatchObject({ range: "<={{major}}.9" });
    expect(facts(result, "packageRules:typed")).toMatchObject({
      range: null,
      updateTypes: ["major", "pin", "digest"],
    });
    expect(facts(result, "packageRules:steps")).toMatchObject({ updateTypes: ["major", "minor"] });
    for (const key of ["packageRules:all", "ignoreDeps:ignored"]) {
      expect(facts(result, key)).toMatchObject({
        range: null,
        ignoredVersions: null,
        updateTypes: null,
      });
    }
  });

  it("keeps Dependabot's versions as written, a plain number as its text", async () => {
    const result = await holds({
      ".github/dependabot.yml": lines(
        "updates:",
        "  - package-ecosystem: npm",
        "    directory: /",
        "    ignore:",
        "      - dependency-name: a",
        "        versions: [1.10, '>= 2.0.0, < 3']",
      ),
    });
    expect(facts(result, "updates[npm, /].ignore:a")).toMatchObject({
      ignoredVersions: ["1.10", ">= 2.0.0, < 3"],
    });
  });

  it("renders the update-bot facts in the machine-readable output", async () => {
    const result = await holds({
      "renovate.json": json({ packageRules: [{ matchPackageNames: ["a"], enabled: false }] }),
    });
    const document = JSON.parse(renderJson(result));
    expect(document.items[0].facts).toEqual({
      ecosystem: null,
      package: { name: "a", match: "name" },
      range: null,
      form: "update-bot-rule",
      bot: "renovate",
      ignoredVersions: null,
      updateTypes: null,
    });
  });
});

describe("rules are not evaluated", () => {
  it("keeps every written hold, whatever its other matchers and later rules say", async () => {
    const result = await holds({
      "renovate.json": json({
        packageRules: [
          {
            matchPackageNames: ["a"],
            matchCurrentVersion: "<1",
            matchDepTypes: ["devDependencies"],
            matchFileNames: ["web/**"],
            enabled: false,
          },
          { matchPackageNames: ["a"], enabled: true },
        ],
      }),
    });
    expect(keysIn(result, "renovate.json")).toEqual(["packageRules:a"]);
    expect(JSON.stringify(facts(result, "packageRules:a"))).not.toMatch(/devDependencies|web/);
  });
});

describe("written links and presets", () => {
  it("attaches no link from a description, and fetches no preset", async () => {
    const result = await holds({
      "renovate.json": json({
        extends: ["config:recommended", "github>org/presets"],
        packageRules: [
          {
            description: "Held for https://github.com/org/lib/issues/1",
            matchPackageNames: ["a"],
            enabled: false,
          },
        ],
      }),
    });
    expect(byKey(result, "packageRules:a")?.links).toEqual([]);
    expect(result.warnings).toEqual([]);
  });
});
