import { describe, expect, it } from "vitest";
import type { Finder, Item, ScanResult } from "../src/index.js";
import { pypiCapFinder, pypiFinders, pypiOverrideFinder, scan } from "../src/index.js";
import { type Files, makeRepo } from "./helpers/repo.js";

async function run(files: Files, finders: readonly Finder[]): Promise<ScanResult> {
  const repo = await makeRepo(files);
  return scan({ directory: repo.root, finders });
}

const caps = (files: Files) => run(files, [pypiCapFinder]);

const lines = (...text: string[]) => `${text.join("\n")}\n`;

/** The keys of the items found in one file. */
const keysIn = (result: ScanResult, file: string) =>
  result.items.filter((item) => item.file === file).map((item) => item.identity.key);

const byKey = (result: ScanResult, key: string): Item | undefined =>
  result.items.find((item) => item.identity.key === key);

/** A TOML array with one string per line. */
const array = (...values: string[]) =>
  `[\n${values.map((v) => `  ${JSON.stringify(v)},`).join("\n")}\n]`;

const messages = (result: ScanResult) => result.warnings.map((w) => `${w.file}: ${w.message}`);

describe("PyPI caps: the lists checked", () => {
  it("checks every dependency list of a pyproject.toml and the build requirements", async () => {
    const result = await caps({
      "pyproject.toml": lines(
        "[build-system]",
        'requires = ["setuptools<70", "wheel"]',
        "",
        "[project]",
        'name = "app"',
        'requires-python = ">=3.9,<3.13"',
        'dependencies = ["a<2", "b>=1"]',
        "",
        "[project.optional-dependencies]",
        'test = ["c<3"]',
        "",
        "[dependency-groups]",
        'dev = ["d<4", {include-group = "test"}]',
        "",
        "[tool.pdm.dev-dependencies]",
        'lint = ["e<5"]',
        "",
        "[tool.uv]",
        'dev-dependencies = ["f<6"]',
      ),
    });
    expect(keysIn(result, "pyproject.toml")).toEqual([
      "build-system.requires:setuptools",
      "project.dependencies:a",
      "project.optional-dependencies.test:c",
      "dependency-groups.dev:d",
      "tool.pdm.dev-dependencies.lint:e",
      "tool.uv.dev-dependencies:f",
    ]);
    expect(byKey(result, "project.dependencies:a")).toMatchObject({
      kind: "version-cap",
      place: { start: 7, end: 7 },
      facts: {
        ecosystem: "pypi",
        package: { name: "a", match: "name" },
        range: "<2",
        form: "dependency",
      },
    });
    expect(result.warnings).toEqual([]);
  });

  it("checks Pipfile categories, setup.cfg and setup.py, and leaves the Python version out", async () => {
    const result = await caps({
      Pipfile: lines(
        "[packages]",
        'a = "<2"',
        'b = "*"',
        "",
        "[dev-packages]",
        'c = {version = "<3"}',
        "",
        "[docs]",
        'd = "~=1.4.2"',
        "",
        "[requires]",
        'python_version = "3.11"',
      ),
      "setup.cfg": lines(
        "[metadata]",
        "name = lib",
        "",
        "[options]",
        "python_requires = >=3.8,<4",
        "install_requires =",
        "    e<5",
        "    f",
        "setup_requires = g<6",
        "tests_require = h<7",
        "",
        "[options.extras_require]",
        "test = i<8",
      ),
      "tool/setup.py": lines(
        "from setuptools import setup",
        'setup(name="tool", install_requires=["j<9"], setup_requires=["k<10"])',
      ),
    });
    expect(keysIn(result, "Pipfile")).toEqual(["packages:a", "dev-packages:c", "docs:d"]);
    expect(keysIn(result, "setup.cfg")).toEqual([
      "options.install_requires:e",
      "options.extras_require.test:i",
    ]);
    expect(keysIn(result, "tool/setup.py")).toEqual(["install_requires:j"]);
    expect(byKey(result, "options.install_requires:e")?.place).toEqual({ start: 7, end: 7 });
  });
});

describe("PyPI caps: where a cap starts", () => {
  const project = (...extra: string[]) =>
    lines(
      "[project]",
      `dependencies = ${array("caretlike>=2.32.3,<3.0.0", "compatible~=2.2", "narrow>=1.2,<1.5", "minor~=1.4.2", "below<2", "open>=1", "prefix==1.2.*", "patch>=1.4.2,<1.4.5")}`,
      ...extra,
    );

  it("takes any upper bound as a cap where no tool writes one", async () => {
    const result = await caps({ "pyproject.toml": project() });
    expect(keysIn(result, "pyproject.toml")).toEqual([
      "project.dependencies:caretlike",
      "project.dependencies:compatible",
      "project.dependencies:narrow",
      "project.dependencies:minor",
      "project.dependencies:below",
      "project.dependencies:prefix",
      "project.dependencies:patch",
    ]);
  });

  it("reads a Poetry project against a caret, in [project] and in tool.poetry", async () => {
    const result = await caps({
      "pyproject.toml": project(
        "",
        "[tool.poetry.dependencies]",
        'python = "^3.9"',
        'caret = "^1.2"',
        'tilde = "~1.2"',
        'bare = "1.2.3"',
        'star = "*"',
        'wild = "1.*"',
        'union = "^1.0 || ~2.1"',
        'wideunion = "~1.0 || ^2.0"',
        'tabled = {version = "<1.5", extras = ["x"]}',
        'multi = [{version = "<=1.9", python = "<3.8"}, {version = "^2.0", python = ">=3.8"}]',
        "",
        "[tool.poetry.group.dev.dependencies]",
        'devtool = ">=1.0,<1.1"',
      ),
    });
    expect(keysIn(result, "pyproject.toml")).toEqual([
      "project.dependencies:narrow",
      "project.dependencies:minor",
      "project.dependencies:below",
      "project.dependencies:prefix",
      "project.dependencies:patch",
      "tool.poetry.dependencies:tilde",
      "tool.poetry.dependencies:bare",
      "tool.poetry.dependencies:union",
      "tool.poetry.dependencies:tabled",
      "tool.poetry.dependencies:multi",
      "tool.poetry.group.dev.dependencies:devtool",
    ]);
  });

  it("knows a Poetry project by its build backend", async () => {
    const result = await caps({
      "pyproject.toml": project(
        "[build-system]",
        'requires = ["poetry-core>=2.0.0,<3.0.0"]',
        'build-backend = "poetry.core.masonry.api"',
      ),
    });
    expect(keysIn(result, "pyproject.toml")).not.toContain("project.dependencies:caretlike");
    expect(keysIn(result, "pyproject.toml")).not.toContain("build-system.requires:poetry-core");
  });

  it("reads uv's and PDM's bound settings", async () => {
    const result = await caps({
      "major/pyproject.toml": project("[tool.uv]", 'add-bounds = "major"'),
      "minor/pyproject.toml": project(),
      "minor/uv.toml": 'add-bounds = "minor"\n',
      "pdm/pyproject.toml": project(),
      "pdm/pdm.toml": '[strategy]\nsave = "compatible"\n',
    });
    expect(keysIn(result, "major/pyproject.toml")).toEqual([
      "project.dependencies:narrow",
      "project.dependencies:minor",
      "project.dependencies:below",
      "project.dependencies:prefix",
      "project.dependencies:patch",
    ]);
    expect(keysIn(result, "minor/pyproject.toml")).toEqual([
      "project.dependencies:below",
      "project.dependencies:patch",
    ]);
    expect(keysIn(result, "pdm/pyproject.toml")).toEqual(keysIn(result, "major/pyproject.toml"));
  });

  it("finds uv's setting at the first uv config going up, uv.toml over [tool.uv]", async () => {
    const result = await caps({
      "uv.toml": 'add-bounds = "major"\n',
      "pyproject.toml": project("[tool.uv]", 'add-bounds = "lower"'),
      "packages/a/pyproject.toml": project(),
      "packages/b/pyproject.toml": project("[tool.uv]", 'add-bounds = "lower"'),
      "packages/c/pyproject.toml": project("[tool.uv]", 'dev-dependencies = ["x"]'),
    });
    expect(keysIn(result, "pyproject.toml")).not.toContain("project.dependencies:caretlike");
    expect(keysIn(result, "packages/a/pyproject.toml")).not.toContain(
      "project.dependencies:caretlike",
    );
    expect(keysIn(result, "packages/b/pyproject.toml")).toContain("project.dependencies:caretlike");
    expect(keysIn(result, "packages/c/pyproject.toml")).toContain("project.dependencies:caretlike");
  });

  it("gives a workspace member the setting found from the workspace root", async () => {
    const result = await caps({
      "pyproject.toml": project(
        "[tool.uv]",
        'add-bounds = "major"',
        "[tool.uv.workspace]",
        'members = ["packages/*", "tools/**"]',
        'exclude = ["packages/outside"]',
      ),
      "packages/member/pyproject.toml": project("[tool.uv]", 'add-bounds = "lower"'),
      "tools/deep/cli/pyproject.toml": project("[tool.uv]", 'add-bounds = "lower"'),
      "packages/outside/pyproject.toml": project("[tool.uv]", 'add-bounds = "lower"'),
      "elsewhere/pyproject.toml": project("[tool.uv]", 'add-bounds = "lower"'),
    });
    for (const member of ["packages/member", "tools/deep/cli"]) {
      expect(keysIn(result, `${member}/pyproject.toml`)).not.toContain(
        "project.dependencies:caretlike",
      );
    }
    for (const other of ["packages/outside", "elsewhere"]) {
      expect(keysIn(result, `${other}/pyproject.toml`)).toContain("project.dependencies:caretlike");
    }
  });

  it("takes PDM's nearest setting, and the nearer of uv's and PDM's", async () => {
    const result = await caps({
      "pdm.toml": '[strategy]\nsave = "compatible"\n',
      "a/pyproject.toml": project(),
      "b/pyproject.toml": project("[tool.uv]", 'dev-dependencies = ["x"]'),
      "b/c/pyproject.toml": project(),
      "b/c/pdm.toml": '[strategy]\nsave = "compatible"\n',
    });
    expect(keysIn(result, "a/pyproject.toml")).not.toContain("project.dependencies:caretlike");
    expect(keysIn(result, "b/pyproject.toml")).toContain("project.dependencies:caretlike");
    expect(keysIn(result, "b/c/pyproject.toml")).not.toContain("project.dependencies:caretlike");
  });
});

describe("PyPI caps: exact pins and pins by policy", () => {
  it("takes as exact a specifier that allows one version", async () => {
    const result = await caps({
      "pyproject.toml": lines(
        "[project]",
        `dependencies = ${array("eq==1.2.3", "arb===1.0", "local==2.1.0+cpu", "excl==1.2.3,!=1.2.4", "loose>=1")}`,
      ),
    });
    expect(keysIn(result, "pyproject.toml")).toEqual([
      "project.dependencies:eq",
      "project.dependencies:arb",
      "project.dependencies:local",
      "project.dependencies:excl",
    ]);
  });

  it("exempts pins in a file where every counted dependency is exact", async () => {
    const result = await caps({
      "requirements.txt": lines(
        "# compiled",
        "a==1.0",
        "b==2.0 \\",
        "    --hash=sha256:abc",
        "c==3.0  # via a",
      ),
      "requirements-dev.txt": lines("-r requirements.txt", "pytest==8.0", "ruff"),
      "pyproject.toml": lines(
        "[build-system]",
        'requires = ["hatchling"]',
        "[project]",
        'dependencies = ["x==1.0"]',
        "[dependency-groups]",
        'dev = ["y==2.0"]',
        "[tool.uv]",
        'constraint-dependencies = ["z==3.0"]',
      ),
    });
    expect(keysIn(result, "requirements.txt")).toEqual([]);
    expect(keysIn(result, "requirements-dev.txt")).toEqual(["pytest"]);
    expect(keysIn(result, "pyproject.toml")).toEqual([]);
  });

  it("exempts pins where uv or PDM is set to save exact, in pyproject.toml alone", async () => {
    const result = await caps({
      "uv.toml": 'add-bounds = "exact"\n',
      "pyproject.toml": lines(
        "[project]",
        'dependencies = ["a==1.0", "b>=1"]',
        "[tool.uv]",
        'constraint-dependencies = ["c==1.0", "d<2"]',
      ),
      "requirements.txt": lines("e==1.0", "f>=1"),
      "pdm/pyproject.toml": lines("[project]", 'dependencies = ["g==1.0", "h>=1"]'),
      "pdm/pdm.toml": '[strategy]\nsave = "exact"\n',
    });
    expect(keysIn(result, "pyproject.toml")).toEqual([
      "tool.uv.constraint-dependencies:c",
      "tool.uv.constraint-dependencies:d",
    ]);
    expect(keysIn(result, "requirements.txt")).toEqual(["e"]);
    expect(keysIn(result, "pdm/pyproject.toml")).toEqual([]);
  });

  it("does not pin by policy with nothing counted", async () => {
    const result = await caps({
      "pyproject.toml": lines("[build-system]", 'requires = ["setuptools==70.0"]'),
    });
    expect(keysIn(result, "pyproject.toml")).toEqual(["build-system.requires:setuptools"]);
  });
});

describe("PyPI caps: values not checked", () => {
  it("leaves out direct references, sources that are not a registry, and option lines", async () => {
    const result = await caps({
      "pyproject.toml": lines(
        "[project]",
        `dependencies = ${array("direct @ https://example.com/d.whl", "uvgit<2", "uvindex<2", "uvws<2", "poetrypath<2", "marked<2; python_version<'3.10'", "extra[x]<2")}`,
        "[tool.uv.sources]",
        'uvgit = { git = "https://github.com/o/r" }',
        'uvindex = { index = "internal" }',
        "uvws = { workspace = true }",
        "[tool.poetry.dependencies]",
        'poetrypath = { path = "../p" }',
        'poetrygit = { git = "https://github.com/o/r", tag = "v1" }',
        'sourced = { version = "<3", source = "internal" }',
      ),
      Pipfile: lines(
        "[packages]",
        'git = {git = "https://github.com/o/r", ref = "v1"}',
        'local = {path = ".", editable = true}',
        'pinned = {version = "<2", index = "pypi"}',
      ),
      "requirements.txt": lines(
        "-e ./local",
        "./wheels/a-1.0-py3-none-any.whl",
        "https://example.com/b.tar.gz",
        "--index-url https://pypi.example.com/simple",
        "c<2",
      ),
    });
    expect(keysIn(result, "pyproject.toml")).toEqual([
      "project.dependencies:uvindex",
      "project.dependencies:marked",
      "project.dependencies:extra",
      "tool.poetry.dependencies:sourced",
    ]);
    expect(keysIn(result, "Pipfile")).toEqual(["packages:pinned"]);
    expect(keysIn(result, "requirements.txt")).toEqual(["c"]);
    expect(result.warnings).toEqual([]);
  });

  it("leaves out the repo's own packages, compared by normalized name", async () => {
    const result = await caps({
      "packages/core/pyproject.toml": lines(
        "[project]",
        'name = "My_Core"',
        'dependencies = ["requests<3"]',
      ),
      "packages/cli/pyproject.toml": lines("[tool.poetry]", 'name = "my-cli"'),
      "packages/old/setup.cfg": lines("[metadata]", "name = old.lib"),
      "packages/py/setup.py": 'from setuptools import setup\nsetup(name="py-lib")\n',
      "requirements.txt": lines("my-core==0.3", "My.Cli<1", "old-lib<1", "PY_LIB<1", "other<2"),
    });
    expect(keysIn(result, "requirements.txt")).toEqual(["other"]);
  });
});

describe("PyPI caps: names, keys and places", () => {
  it("writes the normalized name in the key and the facts, the range as written", async () => {
    const result = await caps({
      "pyproject.toml": lines("[project]", 'dependencies = ["Typing_Extensions (>=4.0, <5)"]'),
    });
    expect(result.items).toMatchObject([
      {
        key: "project.dependencies:typing-extensions",
        facts: { package: { name: "typing-extensions" }, range: ">=4.0, <5" },
      },
    ]);
  });

  it("gives one item per entry of a package written twice, numbered in file order", async () => {
    const result = await caps({
      "requirements.txt": lines(
        'numpy<2; python_version<"3.9"',
        'numpy>=2; python_version>="3.9"',
        'scipy<1.10; python_version<"3.9"',
        'scipy<2; python_version>="3.9"',
      ),
      "pyproject.toml": lines(
        "[tool.poetry.dependencies]",
        "foo = [",
        '  {version = "<=1.9", python = "<3.8"},',
        '  {version = "~2.1", python = ">=3.8"},',
        "]",
      ),
    });
    expect(keysIn(result, "requirements.txt")).toEqual(["numpy", "scipy", "scipy (2)"]);
    expect(byKey(result, "scipy (2)")?.place).toEqual({ start: 4, end: 4 });
    expect(keysIn(result, "pyproject.toml")).toEqual([
      "tool.poetry.dependencies:foo",
      "tool.poetry.dependencies:foo (2)",
    ]);
    expect(byKey(result, "tool.poetry.dependencies:foo (2)")?.place).toEqual({ start: 4, end: 4 });
  });

  it("spans a requirement written over several lines", async () => {
    const result = await caps({
      "requirements.txt": lines("a<2 \\", "  --hash=sha256:aaa \\", "  --hash=sha256:bbb", "b<3"),
    });
    expect(byKey(result, "a")?.place).toEqual({ start: 1, end: 3 });
    expect(byKey(result, "b")?.place).toEqual({ start: 4, end: 4 });
  });
});

describe("PyPI overrides", () => {
  it("finds uv's and PDM's overrides, wherever written", async () => {
    const result = await run(
      {
        "pyproject.toml": lines(
          "[tool.uv]",
          "override-dependencies = [",
          '  "Werkzeug==2.3.0",',
          "  \"numpy>=1.24; python_version>='3.9'\",",
          '  "pytz @ https://example.com/pytz.whl",',
          "]",
          "[tool.pdm.resolution.overrides]",
          'asgiref = "3.2.10"',
          "[tool.pdm.overrides]",
          'urllib3 = ">=1.26.2"',
        ),
        "member/pyproject.toml": lines("[tool.uv]", 'override-dependencies = ["six<2"]'),
        "uv.toml": 'override-dependencies = ["idna==3.4"]\n',
      },
      [pypiOverrideFinder],
    );
    expect(result.items.map((item) => `${item.file} ${item.key}`)).toEqual([
      "member/pyproject.toml tool.uv.override-dependencies:six",
      "pyproject.toml tool.uv.override-dependencies:werkzeug",
      "pyproject.toml tool.uv.override-dependencies:numpy",
      "pyproject.toml tool.uv.override-dependencies:pytz",
      "pyproject.toml tool.pdm.resolution.overrides:asgiref",
      "pyproject.toml tool.pdm.overrides:urllib3",
      "uv.toml override-dependencies:idna",
    ]);
    expect(byKey(result, "tool.uv.override-dependencies:werkzeug")).toMatchObject({
      kind: "override",
      place: { start: 3, end: 3 },
      facts: { ecosystem: "pypi", package: "werkzeug", selector: ["Werkzeug"], value: "==2.3.0" },
    });
    expect(byKey(result, "tool.uv.override-dependencies:numpy")?.facts).toMatchObject({
      value: ">=1.24; python_version>='3.9'",
    });
    expect(byKey(result, "tool.uv.override-dependencies:pytz")?.facts).toMatchObject({
      value: "@ https://example.com/pytz.whl",
    });
    expect(byKey(result, "tool.pdm.resolution.overrides:asgiref")?.facts).toMatchObject({
      selector: ["asgiref"],
      value: "3.2.10",
    });
  });

  it("keeps an override of the repo's own package", async () => {
    const result = await run(
      {
        "pyproject.toml": lines(
          "[project]",
          'name = "app"',
          "[tool.uv]",
          'override-dependencies = ["app<2"]',
        ),
      },
      [pypiOverrideFinder],
    );
    expect(result.items.map((item) => item.key)).toEqual(["tool.uv.override-dependencies:app"]);
  });
});

describe("PyPI constraints", () => {
  it("finds uv's constraint lists and constraints files, a cap on any upper bound", async () => {
    const result = await caps({
      "pyproject.toml": lines(
        "[tool.poetry]",
        'name = "x"',
        "[tool.uv]",
        'constraint-dependencies = ["grpcio>=1.60,<2"]',
        'build-constraint-dependencies = ["setuptools<70"]',
      ),
      "uv.toml": 'constraint-dependencies = ["idna<4", "certifi>=2024"]\n',
      "constraints.txt": lines("urllib3<2"),
      "requirements.txt": lines("-c pins/extra.txt", "requests"),
      "pins/extra.txt": lines("charset-normalizer<4"),
    });
    expect(
      result.items.map(
        (item) => `${item.file} ${item.key} ${item.kind === "version-cap" ? item.facts.form : ""}`,
      ),
    ).toEqual([
      "constraints.txt urllib3 constraint",
      "pins/extra.txt charset-normalizer constraint",
      "pyproject.toml tool.uv.constraint-dependencies:grpcio constraint",
      "pyproject.toml tool.uv.build-constraint-dependencies:setuptools constraint",
      "uv.toml constraint-dependencies:idna constraint",
    ]);
  });

  it("judges each constraint list as its own manifest for pins by policy", async () => {
    const result = await caps({
      "pyproject.toml": lines(
        "[project]",
        'dependencies = ["a>=1"]',
        "[tool.uv]",
        'constraint-dependencies = ["b==1.0", "c==2.0"]',
        'build-constraint-dependencies = ["d==1.0", "e>=1"]',
      ),
    });
    expect(keysIn(result, "pyproject.toml")).toEqual(["tool.uv.build-constraint-dependencies:d"]);
  });
});

describe("PyPI requirements files", () => {
  it("finds requirements and constraints files by name and through -r and -c", async () => {
    const result = await caps({
      "requirements.txt": lines("-r base-deps.txt", "a<2"),
      "dev-requirements.in": lines("b<2"),
      "requirements/test.txt": lines("--requirement=../shared/common.txt", "c<2"),
      "shared/common.txt": lines("-c../shared/pins.txt", "d<2"),
      "shared/pins.txt": lines("e<2"),
      "base-deps.txt": lines("f<2"),
      "notes.txt": lines("g<2"),
      "docs/requirements.md": lines("h<2"),
    });
    expect(result.items.map((item) => `${item.file} ${item.key}`)).toEqual([
      "base-deps.txt f",
      "dev-requirements.in b",
      "requirements.txt a",
      "requirements/test.txt c",
      "shared/common.txt d",
      "shared/pins.txt e",
    ]);
    expect(byKey(result, "e")?.facts).toMatchObject({ form: "constraint" });
    expect(byKey(result, "d")?.facts).toMatchObject({ form: "dependency" });
  });

  it("warns of a file pulled in that is not tracked, and does not follow a URL", async () => {
    const result = await caps({
      "requirements.txt": lines(
        "-r missing.txt",
        "-c https://example.com/c.txt",
        "-r ../../outside.txt",
      ),
    });
    expect(messages(result)).toEqual([
      "requirements.txt: pulls in ../../outside.txt with -r, which is not a tracked file",
      "requirements.txt: pulls in missing.txt with -r, which is not a tracked file",
    ]);
  });

  it("follows setuptools' file references whatever the file's name", async () => {
    const result = await caps({
      "pyproject.toml": lines(
        "[project]",
        'name = "app"',
        'dynamic = ["dependencies", "optional-dependencies"]',
        "[tool.setuptools.dynamic]",
        'dependencies = {file = ["deps.txt"]}',
        'optional-dependencies.test = {file = "test-deps.txt"}',
        'optional-dependencies.docs = {file = ["gone.txt"]}',
      ),
      "deps.txt": lines("a<2"),
      "test-deps.txt": lines("b<2"),
      "lib/setup.cfg": lines("[options]", "install_requires = file: deps.in, requirements.txt"),
      "lib/deps.in": lines("c<2"),
      "lib/requirements.txt": lines("d<2"),
    });
    expect(result.items.map((item) => `${item.file} ${item.key}`)).toEqual([
      "deps.txt a",
      "lib/deps.in c",
      "lib/requirements.txt d",
      "test-deps.txt b",
    ]);
    expect(messages(result)).toEqual([
      "pyproject.toml: pulls in gone.txt in [tool.setuptools.dynamic], which is not a tracked file",
    ]);
  });
});

describe("PyPI setup.py", () => {
  it("reads a literal list, inline or bound once to a name", async () => {
    const result = await caps({
      "a/setup.py": lines("import setuptools", 'setuptools.setup(install_requires=("a<2",))'),
      "b/setup.py": lines(
        "from setuptools import setup",
        "REQUIRES = [",
        '    "b<2",',
        "    'c>=1',",
        "]",
        "setup(install_requires=REQUIRES)",
      ),
    });
    expect(result.items.map((item) => `${item.file} ${item.key}`)).toEqual([
      "a/setup.py install_requires:a",
      "b/setup.py install_requires:b",
    ]);
    expect(byKey(result, "install_requires:b")?.place).toEqual({ start: 3, end: 3 });
    expect(result.warnings).toEqual([]);
  });

  it("warns where install_requires is not a literal, and says nothing where it is absent", async () => {
    const result = await caps({
      "a/setup.py": lines(
        "from setuptools import setup",
        'setup(install_requires=open("requirements.txt").read().splitlines())',
      ),
      "b/setup.py": lines(
        "from setuptools import setup",
        'R = ["a<2"]',
        'R += ["b<2"]',
        "setup(install_requires=R)",
      ),
      "c/setup.py": lines(
        "from setuptools import setup",
        "def deps():",
        '    R = ["x<2"]',
        "    return R",
        'setup(install_requires=[f"a<{2}"])',
      ),
      "d/setup.py": lines("from setuptools import setup", 'setup(name="d")'),
      "e/setup.py": lines("from setuptools import setup", "setup(install_requires=[", "  'a<2',"),
    });
    expect(result.items).toEqual([]);
    expect(messages(result)).toEqual([
      "a/setup.py: install_requires is not a literal list, so its caps are not read",
      "b/setup.py: install_requires is not a literal list, so its caps are not read",
      "c/setup.py: install_requires is not a literal list, so its caps are not read",
      expect.stringMatching(/^e\/setup.py: could not be parsed as Python at line \d+$/),
    ]);
  });
});

describe("PyPI: paths not read", () => {
  it("does not read a file under site-packages or __pypackages__", async () => {
    const result = await run(
      {
        ".venv/lib/python3.12/site-packages/pkg/requirements.txt": lines("a<2"),
        "__pypackages__/3.8/lib/x/pyproject.toml": lines("[project]", 'dependencies = ["b<2"]'),
        "requirements.txt": lines("c<2"),
      },
      pypiFinders,
    );
    expect(result.items.map((item) => item.file)).toEqual(["requirements.txt"]);
    expect(result.warnings).toEqual([]);
  });
});

describe("PyPI: files that cannot be parsed", () => {
  it("warns of a TOML file that cannot be parsed and keeps the rest", async () => {
    const result = await caps({
      "pyproject.toml": "[project\n",
      "requirements.txt": lines("a<2"),
    });
    expect(keysIn(result, "requirements.txt")).toEqual(["a"]);
    expect(messages(result)).toEqual([
      expect.stringMatching(/^pyproject.toml: could not be parsed as TOML/),
    ]);
  });
});
