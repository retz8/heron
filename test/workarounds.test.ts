import { describe, expect, it } from "vitest";
import { renderJson, scan, workaroundFinder } from "../src/index.js";
import { makeRepo } from "./helpers/repo.js";
import { factsOf, found, json, lines, scanAll, texts, workarounds } from "./helpers/workarounds.js";

const ISSUE = "https://github.com/up/stream/issues/7";

describe("the workaround item", () => {
  it("carries its issue, its spots and its written links, keyed by the issue", async () => {
    const result = await scanAll({
      "src/a.ts": lines(
        "const a = 1;",
        "// The timer fires twice,",
        "// see https://github.com/Up/Stream/issues/7#issuecomment-1.",
        "const b = 2; // Up/Stream#7",
      ),
    });
    expect(result.items).toHaveLength(1);
    const [item] = result.items;
    const first =
      "The timer fires twice,\nsee https://github.com/Up/Stream/issues/7#issuecomment-1.";
    expect(item?.id).toBe("workaround:src/a.ts:up/stream#7");
    expect(item?.place).toEqual({ start: 2, end: 3 });
    expect(item?.links).toEqual([
      { link: "https://github.com/Up/Stream/issues/7#issuecomment-1", comment: first },
      { link: "Up/Stream#7", comment: "Up/Stream#7" },
    ]);
    expect(item?.facts).toEqual({
      issue: { owner: "Up", repo: "Stream", number: 7 },
      worksAround: null,
      spots: [
        {
          lines: { start: 2, end: 3 },
          link: "https://github.com/Up/Stream/issues/7#issuecomment-1",
          comment: first,
          in: "comment",
        },
        { lines: { start: 4, end: 4 }, link: "Up/Stream#7", comment: "Up/Stream#7", in: "comment" },
      ],
    });
  });

  it("gives two issues in one comment two items, and one issue in two files two items", async () => {
    const result = await scanAll({
      "a.ts": "// up/stream#7 and up/stream#8\n",
      "b.ts": "// up/stream#7\n",
    });
    expect(found(result)).toEqual(["a.ts:up/stream#7", "a.ts:up/stream#8", "b.ts:up/stream#7"]);
  });

  it("gives the same bytes on every scan", async () => {
    const repo = await makeRepo({ "a.ts": "// up/stream#7\n", "README.md": `See ${ISSUE}\n` });
    const once = async () =>
      renderJson(await scan({ directory: repo.root, secondStage: [workaroundFinder] }));
    const first = await once();
    expect(JSON.parse(first).items).toHaveLength(2);
    expect(await once()).toBe(first);
  });
});

describe("the links that make a workaround", () => {
  it.each([
    ["http://github.com/up/stream/issues/7", "up/stream#7"],
    ["https://www.github.com/up/stream/pull/7/files#diff-1", "up/stream#7"],
    ["https://GitHub.com/up/stream/issues/7?x=1", "up/stream#7"],
    ["(https://github.com/up/stream/issues/7).", "up/stream#7"],
    [
      "[https://github.com/up/stream/issues/7](https://github.com/up/stream/issues/7)",
      "up/stream#7",
    ],
    ["(up/stream.js#7)", "up/stream.js#7"],
  ])("counts %s", async (written, key) => {
    expect(found(await scanAll({ "a.ts": `// ${written}\n` }))).toEqual([`a.ts:${key}`]);
  });

  it.each([
    "#7",
    "up/stream#0",
    "stream#7",
    "@up/stream#7",
    "packages/up/stream#7",
    "https://github.com/up/stream/discussions/7",
    "https://github.com/up/stream/commit/abc123",
    "https://github.com/up/stream/releases/tag/v7",
    "https://github.com/up/stream/blob/main/a.ts#L7",
    "https://github.com/up/stream/security/advisories/GHSA-aaaa-bbbb-cccc",
    "https://github.com/up/stream/issues",
    "https://github.com/up/stream/issues/7abc",
    "https://gitlab.com/up/stream/issues/7",
    "https://example.com/up/stream#7",
  ])("does not count %s", async (written) => {
    expect(found(await scanAll({ "a.ts": `// ${written}\n` }))).toEqual([]);
  });
});

describe("the project's own repo", () => {
  it.each([
    "https://github.com/Own/Repo.git",
    "https://github.com/own/repo",
    "https://user:token@github.com/own/repo.git",
    "git@github.com:own/repo.git",
    "ssh://git@github.com/own/repo.git",
    "ssh://git@ssh.github.com:443/own/repo.git",
  ])("is read from an origin at %s", async (origin) => {
    const files = {
      "a.ts": "// https://github.com/OWN/repo/issues/1 and own/repo#2\n// up/stream#7\n",
    };
    const result = await scanAll(files, origin);
    expect(found(result)).toEqual(["a.ts:up/stream#7"]);
    expect(result.warnings).toEqual([]);
  });

  it.each([null, "https://gitlab.com/own/repo.git", "/some/where"])(
    "is not known with an origin at %s: every link counts, with one warning",
    async (origin) => {
      const result = await scanAll(
        { "a.ts": "// own/repo#2\n", "b.ts": "// own/repo#3\n" },
        origin,
      );
      expect(found(result)).toEqual(["a.ts:own/repo#2", "b.ts:own/repo#3"]);
      expect(result.warnings).toEqual([
        {
          file: null,
          finder: "workarounds",
          message:
            "there is no origin remote on GitHub, so links to the project's own repo may be among the workarounds",
        },
      ]);
    },
  );
});

describe("a link in a comment", () => {
  it.each([
    ["a.js", "/* LINK */"],
    ["a.tsx", "const x = <p>{/* LINK */}</p>;"],
    ["a.go", "x := 1 // LINK"],
    ["a.rs", "fn f<'a>(x: &'a str) {} // LINK"],
    ["a.cpp", "int n = 1'000'000; char q = '\"'; // LINK"],
    ["a.java", "/** LINK */"],
    ["a.css", "/* LINK */"],
    ["a.scss", "// LINK"],
    ["a.py", "x = 1  # LINK"],
    ["a.rb", "# LINK"],
    ["a.sh", "echo don\\'t # LINK"],
    ["a.yml", "a: don't # LINK"],
    ["a.toml", "a = 'x' # LINK"],
    ["a.ini", "; LINK"],
    ["a.sql", "-- LINK"],
    ["a.lua", "--[[ LINK ]]"],
    ["a.tf", "# LINK"],
    ["a.html", "<!-- LINK -->"],
    ["a.vue", '<script setup lang="ts">\n// LINK\n</script>'],
    ["a.jsonc", "{} // LINK"],
    ["tsconfig.json", "{} // LINK"],
    ["Dockerfile", "# LINK"],
    ["Makefile", "# LINK"],
    [".npmrc", "# LINK"],
    [".gitignore", "# LINK"],
    ["requirements.txt", "six # LINK"],
  ])("is found in %s", async (file, text) => {
    const result = await scanAll({ [file]: `${text.replace("LINK", ISSUE)}\n` });
    expect(found(result)).toEqual([`${file}:up/stream#7`]);
    expect(texts(result)).toEqual([ISSUE]);
  });

  it.each([
    ["a.js", 'const a = "// LINK";'],
    ["a.js", "const a = 'it\\'s // LINK';"],
    ["a.js", "const a = `\n// LINK\n`;"],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the source being read
    ["a.js", "const a = `${b ? `}` : 1} // LINK`;"],
    ["a.js", "const a = /[/]\\/* LINK/;"],
    ["a.js", 'const a = "LINK";'],
    ["a.go", "x := `\n// LINK\n`"],
    ["a.rs", 'let x = r#"a" // LINK"#;'],
    ["a.java", 'var x = """\n// LINK\n""";'],
    ["a.py", 'x = "# LINK"'],
    ["a.sh", 'echo "# LINK"'],
    ["a.sh", "cat <<EOF\n# LINK\nEOF"],
    ["a.yml", "a: '# LINK'"],
    ["a.yml", "run: |\n  # LINK"],
    ["a.yml", "a: b#LINK"],
    ["a.toml", 'a = """\n# LINK\n"""'],
    ["a.vue", "<template>\n// LINK\n</template>"],
    ["a.json", '{ "a": "LINK" }'],
    ["a.json", '{ "//": "LINK" }'],
    ["a.txt", "LINK"],
    ["a.unknown", "# LINK"],
  ])("is not found outside one in %s: %s", async (file, text) => {
    expect(found(await scanAll({ [file]: `${text.replace("LINK", ISSUE)}\n` }))).toEqual([]);
  });

  it.each([
    ["a.js", "const a = b / 2; // LINK"],
    ["a.js", "const a = /['\"`]/.test(b); // LINK"],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the source being read
    ["a.js", "const a = `x${`y`}z`; // LINK"],
    ["a.js", "const a = 'unclosed\n// LINK"],
    ["a.sh", "cat <<'EOF'\ndon't\nEOF\n# LINK"],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the source being read
    ["a.sh", "echo ${a#b} $# # LINK"],
    ["a.yml", "a: |\n  don't\nb: 1 # LINK"],
  ])("is found after what only looks like a string or a comment in %s: %s", async (file, text) => {
    const result = await scanAll({ [file]: `${text.replace("LINK", ISSUE)}\n` });
    expect(texts(result)).toEqual([ISSUE]);
  });

  it("reads a docstring as a comment, and no other triple-quoted string", async () => {
    const result = await scanAll({
      "a.py": lines(
        '"""Module.',
        "",
        "up/one#1",
        '"""',
        "def f(a):",
        "    r'''up/two#2'''",
        '    x = """up/three#3"""',
        '    f("""up/four#4""")',
        '    return """up/five#5"""',
      ),
    });
    expect(found(result)).toEqual(["a.py:up/one#1", "a.py:up/two#2"]);
    expect(workarounds(result)[0]?.place).toEqual({ start: 1, end: 4 });
    expect(texts(result)).toEqual(["Module.\n\nup/one#1", "up/two#2"]);
  });
});

describe("the comment text and the place", () => {
  it("takes a run of whole-line comments as one, and a trailing comment on its own", async () => {
    const result = await scanAll({
      "a.ts": lines(
        "a(); // up/stream#1",
        "  // first",
        "  //",
        "  //   second up/stream#2",
        "",
        "// third up/stream#3",
        "b();",
      ),
    });
    expect(workarounds(result).map((item) => item.place)).toEqual([
      { start: 1, end: 1 },
      { start: 2, end: 4 },
      { start: 6, end: 6 },
    ]);
    expect(texts(result)).toEqual([
      "up/stream#1",
      "first\n\nsecond up/stream#2",
      "third up/stream#3",
    ]);
  });

  it("takes a block comment on its own, its markers and indentation removed", async () => {
    const result = await scanAll({
      "a.ts": lines(
        "// above",
        "  /**",
        "   * One.",
        "   *",
        "   * up/stream#2",
        "   */",
        "// below",
      ),
    });
    expect(workarounds(result)[0]?.place).toEqual({ start: 2, end: 6 });
    expect(texts(result)).toEqual(["One.\n\nup/stream#2"]);
  });

  it("splits a doc at blank lines, headings, list items and table rows", async () => {
    const result = await scanAll({
      "doc.md": lines(
        "# About up/stream#1",
        "One line",
        "and up/stream#2.",
        "",
        "- first up/stream#3",
        "  goes on",
        "- second up/stream#4",
        "",
        "| a | b |",
        "|---|---|",
        "| x | up/stream#5 |",
        "| y | up/stream#6 |",
      ),
    });
    expect(workarounds(result).map((item) => item.place)).toEqual([
      { start: 1, end: 1 },
      { start: 2, end: 3 },
      { start: 5, end: 6 },
      { start: 7, end: 7 },
      { start: 11, end: 11 },
      { start: 12, end: 12 },
    ]);
    expect(texts(result)[1]).toBe("One line\nand up/stream#2.");
    expect(texts(result)[2]).toBe("- first up/stream#3\ngoes on");
    expect(factsOf(workarounds(result)[0])?.spots[0]?.in).toBe("doc");
  });
});

describe("the forms a doc is written in", () => {
  it("reads an AsciiDoc link without its text, and an underlined heading on its own", async () => {
    const result = await scanAll({
      "a.adoc": lines("== Notes", "See https://github.com/up/stream/issues/1[the issue]."),
      "a.rst": lines("About up/stream#2", "=================", "Then up/stream#3."),
    });
    expect(
      workarounds(result).map((item) => [factsOf(item)?.spots[0]?.link, item.place?.start]),
    ).toEqual([
      ["https://github.com/up/stream/issues/1", 2],
      ["up/stream#2", 1],
      ["up/stream#3", 3],
    ]);
  });

  it("splits the rows of a table written without outer pipes", async () => {
    const result = await scanAll({
      "a.md": lines("a | b", "--- | ---", "x | up/stream#1", "y | up/stream#2"),
    });
    expect(workarounds(result).map((item) => item.place?.start)).toEqual([3, 4]);
  });
});

describe("where a link is looked for", () => {
  it("looks in docs by their extension, and not in .txt", async () => {
    const files = ["a.md", "a.markdown", "a.mdx", "a.rst", "a.adoc", "b.txt"];
    const result = await scanAll(Object.fromEntries(files.map((file) => [file, `See ${ISSUE}\n`])));
    expect(found(result)).toEqual([
      "a.adoc:up/stream#7",
      "a.markdown:up/stream#7",
      "a.md:up/stream#7",
      "a.mdx:up/stream#7",
      "a.rst:up/stream#7",
    ]);
  });

  it("does not look in a changelog, told by its name", async () => {
    const result = await scanAll({
      "CHANGELOG.md": ISSUE,
      "pkg/changes.rst": ISSUE,
      HISTORY: `workaround for ${ISSUE}`,
      "News.md": ISSUE,
      "RELEASES.md": ISSUE,
      "CHANGES.txt": "- Workaround for the timer\n",
      "docs/changelog-policy.md": ISSUE,
    });
    expect(found(result)).toEqual(["docs/changelog-policy.md:up/stream#7"]);
  });

  it("looks in a source file that has a changelog's name", async () => {
    const result = await scanAll({
      "src/history.ts": "// up/stream#7\n",
      "src/news.py": "# up/stream#8\n",
    });
    expect(found(result)).toEqual(["src/history.ts:up/stream#7", "src/news.py:up/stream#8"]);
  });

  it("reads top-level // keys of a package.json as comments", async () => {
    const result = await scanAll({
      "package.json": json({
        "//": "up/stream#1",
        "//deps": ["pinned for", "up/stream#2"],
        overrides: { "//": "up/stream#3", a: "1.0.0" },
        "// n": 3,
      }),
      "web/package.json": json({ "//": "workaround for the flaky timer" }),
    });
    expect(found(result)).toEqual([
      "package.json:up/stream#1",
      "package.json:up/stream#2",
      "web/package.json:the flaky timer",
    ]);
    expect(workarounds(result)[1]?.place).toEqual({ start: 3, end: 6 });
    expect(texts(result)[1]).toBe("pinned for\nup/stream#2");
    expect(result.items.find((item) => item.kind === "override")?.links).toEqual([]);
  });

  it("does not look inside a copied unit, except a file found by its copy comment alone", async () => {
    const copied = "// Copied from https://github.com/o/r/blob/main/a.js\n// up/stream#7\n";
    const result = await scanAll({
      "vendor/lib/a.js": "// up/stream#7\n// workaround for x\n",
      "vendor/one.js": copied,
      "src/copy.js": copied,
      "node_modules/p/a.js": "// up/stream#7\n",
      "go/vendor/modules.txt": "x\n",
      "go/vendor/x/a.go": "// up/stream#7\n",
    });
    expect(found(result)).toEqual(["src/copy.js:up/stream#7"]);
  });

  it("never takes the link of a copy line as a workaround", async () => {
    const result = await scanAll({
      "a.js": lines("// Copied from https://github.com/o/r/pull/1", "// see o/r#2"),
      "b.js": lines("// Adapted from", "// https://github.com/o/r/pull/3"),
    });
    expect(found(result)).toEqual(["a.js:o/r#2"]);
  });

  it("skips a file that is not text, with no warning", async () => {
    const result = await scanAll({ "a.ts": new Uint8Array([0, 1, 2]) });
    expect(result.items).toEqual([]);
    expect(result.warnings).toEqual([]);
  });
});

describe("the workaround for line", () => {
  it("keys an item by the text when it links no issue in another repo", async () => {
    const result = await scanAll({
      "a.ts": lines("a();", "// Workaround for the flaky timer", "// on slow machines", "b();"),
    });
    const [item] = workarounds(result);
    const comment = "Workaround for the flaky timer\non slow machines";
    expect(item?.id).toBe("workaround:a.ts:the flaky timer");
    expect(item?.place).toEqual({ start: 2, end: 3 });
    expect(item?.links).toEqual([{ link: null, comment }]);
    expect(item?.facts).toEqual({
      issue: null,
      worksAround: "the flaky timer",
      spots: [{ lines: { start: 2, end: 3 }, link: null, comment, in: "comment" }],
    });
  });

  it("is keyed by the issue found anywhere in its comment, and says what it works around", async () => {
    const result = await scanAll({
      "a.ts": lines("/*", " * workaround for the timer", " *", ` * ${ISSUE}`, " */"),
    });
    expect(found(result)).toEqual(["a.ts:up/stream#7"]);
    expect(factsOf(workarounds(result)[0])?.worksAround).toBe("the timer");
  });

  it("carries any other link as written", async () => {
    const result = await scanAll({
      "a.ts": lines("// workaround for a Firefox bug", "// https://bugzil.la/1, own/repo#3"),
    });
    expect(found(result)).toEqual(["a.ts:a Firefox bug"]);
    expect(factsOf(workarounds(result)[0])?.spots.map((spot) => spot.link)).toEqual([
      "https://bugzil.la/1",
      "own/repo#3",
    ]);
  });

  it("gives each line of one comment its own link", async () => {
    const result = await scanAll({
      "a.sh": lines("# workaround for a", "# workaround for b", "# up/stream#7"),
    });
    expect(found(result)).toEqual(["a.sh:a", "a.sh:up/stream#7"]);
    expect(factsOf(workarounds(result)[1])?.worksAround).toBe("b");
  });

  it("is found as a trailing comment", async () => {
    const result = await scanAll({ "a.py": "x = 1  # workaround for the timer\n" });
    expect(found(result)).toEqual(["a.py:the timer"]);
  });

  it("is found in any text file, its link on the line or the next", async () => {
    const result = await scanAll({
      "a.unknown": lines("%% workaround for a up/stream#1", "up/stream#2"),
      "b.unknown": lines("%% WORKAROUND FOR b", "%% up/stream#3", "%% up/stream#4"),
      "c.unknown": lines("<!-- workaround for c -->", "", "up/stream#5"),
      "d.unknown": lines("a workaround for d", "workaround forever", "workarounds for e"),
    });
    expect(found(result)).toEqual([
      "a.unknown:up/stream#1",
      "b.unknown:up/stream#3",
      "c.unknown:c",
    ]);
    const spots = workarounds(result).map((item) => factsOf(item)?.spots[0]);
    expect(spots.map((spot) => spot?.lines)).toEqual([
      { start: 1, end: 1 },
      { start: 1, end: 2 },
      { start: 1, end: 1 },
    ]);
    expect(spots[2]?.comment).toBe("workaround for c");
  });

  it("looks on the line or the next in a doc", async () => {
    const result = await scanAll({
      "a.md": lines(
        "## Workaround for a",
        "See up/stream#1.",
        "",
        "Workaround for b",
        "",
        "up/stream#2",
      ),
    });
    expect(
      workarounds(result).map((item) => [item.identity.key, factsOf(item)?.worksAround]),
    ).toEqual([
      ["up/stream#1", "a"],
      ["b", "b"],
      ["up/stream#2", null],
    ]);
  });

  it("makes the same text twice in one file one item with two spots", async () => {
    const result = await scanAll({
      "a.ts": lines("a(); // workaround for x", "", "b(); // workaround for x"),
    });
    expect(found(result)).toEqual(["a.ts:x"]);
    expect(factsOf(workarounds(result)[0])?.spots).toHaveLength(2);
  });

  it("ends at the quote that opens it when it is written in a string", async () => {
    const result = await scanAll({ "a.json": json({ notes: ["workaround for the timer", "b"] }) });
    expect(found(result)).toEqual(["a.json:the timer"]);
  });

  it("takes the text from the next line when the line has none", async () => {
    const result = await scanAll({
      "a.ts": lines("// Workaround for:", "// the timer"),
      "b.ts": lines("// workaround for"),
    });
    expect(found(result)).toEqual(["a.ts:the timer"]);
    expect(result.warnings).toEqual([]);
  });
});
