import { describe, expect, it } from "vitest";
import { GitHub } from "../src/github/client.js";
import { findOrigin, Versions, walkHistory } from "../src/github/reads.js";
import { beginsInside } from "../src/scan/text/comments.js";
import { syntaxOf } from "../src/scan/text/syntax.js";
import {
  DESCRIPTION_LIMIT,
  describeForPullRequest,
  describe as describeRun,
  plain,
} from "../src/write/description.js";
import { insertTraces, topLine } from "../src/write/traces.js";
import { standInGitHub } from "./helpers/github.js";
import { lines } from "./helpers/workarounds.js";

const syntax = (file: string) => {
  const found = syntaxOf(file, false);
  if (found === undefined) throw new Error(`no syntax for ${file}`);
  return found;
};

describe("a line that begins inside a string or a comment", () => {
  it.each([
    ["a.ts", lines("const t = `", "inside", "`;", "after"), [2, 3], [1, 4]],
    ["a.ts", lines("/* one", " * two", " */", "code"), [2, 3], [1, 4]],
    ["a.py", lines('x = """', "inside", '"""', "y = 1"), [2, 3], [1, 4]],
    ["a.yml", lines("a: |", "  one", "  two", "b: 1"), [2, 3], [1, 4]],
    ["a.yml", lines('a: "one', '  two"', "b: 1"), [2], [1, 3]],
    ["a.sh", lines("cat <<EOF", "inside", "EOF", "echo"), [2, 3], [1, 4]],
    ["a.go", lines("s := `one", "two`", "x"), [2], [1, 3]],
  ])("is told in %s", (file, text, inside, outside) => {
    for (const line of inside)
      expect(beginsInside(text, syntax(file), line), `line ${line}`).toBe(true);
    for (const line of outside)
      expect(beginsInside(text, syntax(file), line), `line ${line}`).toBe(false);
  });

  it("is not a line a comment or a string starts on", () => {
    const text = lines("// one", "'two';", "code");
    for (const line of [1, 2, 3]) expect(beginsInside(text, syntax("a.ts"), line)).toBe(false);
  });
});

describe("a whole-file copy's line", () => {
  it.each([
    ["a.js", lines("const a = 1;"), 1],
    ["a.js", lines("#!/usr/bin/env node", "a();"), 2],
    ["a.xml", lines('<?xml version="1.0"?>', "<a/>"), 2],
    ["a.py", lines("# coding: latin-1", "x = 1"), 2],
    ["a.py", lines("#!/usr/bin/env python", "# -*- coding: utf-8 -*-", "x = 1"), 3],
    ["a.rb", lines("# coding: utf-8", "x = 1"), 1],
  ])("goes in %s above line %i", (file, text, line) => {
    expect(topLine(text, syntax(file))).toBe(line);
  });

  it("goes after a shebang that ends the file", () => {
    const form = { open: "//", close: "" };
    const { content, lines: landed } = insertTraces(new TextEncoder().encode("#!/x"), [
      { above: 2, indent: "", form, text: "copied from x" },
    ]);
    expect(new TextDecoder().decode(content)).toBe("#!/x\n// copied from x");
    expect(landed).toEqual([2]);
  });
});

describe("the description", () => {
  const leftOut = Array.from({ length: 2000 }, (_, index) => ({
    number: index + 1,
    entry: {
      type: "workaround" as const,
      file: `src/file-${index}.ts`,
      place: { start: 1, end: 1 },
      what: "x",
      link: null,
      why: "y",
    },
    why: "its place runs past the file's last line, and the reason is written out at length here",
  }));
  const told = {
    paths: [],
    commit: "a".repeat(40),
    traces: [{ file: "a.ts", line: 1, text: "workaround for x", why: "y" }],
    dropped: [],
    leftOut,
  };

  it("has its last part replaced by the count left out and a link, when too long", () => {
    const whole = describeRun(told);
    expect(whole.length).toBeGreaterThan(DESCRIPTION_LIMIT);
    const cut = describeForPullRequest(
      told,
      "https://github.com/own/repo/actions/runs/1/attempts/1",
    );
    expect(cut.length).toBeLessThanOrEqual(DESCRIPTION_LIMIT);
    expect(cut).toContain("## Traces written");
    expect(cut).toContain(
      "2000 entries were left out. The run's summary lists each with why: https://github.com/own/repo/actions/runs/1/attempts/1",
    );
    expect(cut).not.toContain("Entry 1,");
  });

  it("is whole when it fits", () => {
    const small = { ...told, leftOut: leftOut.slice(0, 1) };
    expect(describeForPullRequest(small, "url")).toBe(describeRun(small));
  });

  it("writes text so that it mentions no one, makes no markup and references no issue", () => {
    expect(plain("ask @octocat about <b>*this*</b>")).toBe(
      "ask &#64;octocat about \\<b\\>\\*this\\*\\</b\\>",
    );
    expect(plain("see up/stream#7 and https://github.com/up/stream/issues/8")).toBe(
      "see up/stream\\#7 and `https://github.com/up/stream/issues/8`",
    );
  });
});

describe("GitHub's API", () => {
  it("waits until the rate limit resets when no call remains, then calls again", async () => {
    const github = await standInGitHub({
      repos: { "a/b": {} },
      failures: [
        {
          path: /^\/repos\/a\/b$/,
          status: 403,
          headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1010" },
          times: 1,
        },
      ],
    });
    const sleeps: number[] = [];
    const client = new GitHub({
      apiUrl: github.url,
      token: "t",
      now: () => 1_000_000,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    expect((await client.get("/repos/a/b"))?.body).toEqual({
      full_name: "a/b",
      default_branch: "main",
    });
    expect(sleeps).toEqual([10_000]);
  });

  it("fails when GitHub asks to wait more often than it calls again", async () => {
    const github = await standInGitHub({
      failures: [{ path: /./, status: 429, headers: { "retry-after": "1" } }],
    });
    const client = new GitHub({
      apiUrl: github.url,
      token: "t",
      retries: 2,
      sleep: async () => {},
    });
    await expect(client.get("/repos/a/b")).rejects.toThrow("GitHub answered 429 to GET /repos/a/b");
    expect(github.calls).toHaveLength(3);
  });

  it("walks a directory's history by its tree hash", async () => {
    const commit = (n: number) => String(n).padEnd(40, "0");
    const github = await standInGitHub({
      repos: {
        "a/b": {
          history: {
            "lib/dir": [
              { commit: commit(3), tree: "t3" },
              { commit: commit(2), tree: "t2" },
              { commit: commit(1), tree: "t1" },
            ],
          },
        },
      },
    });
    const client = new GitHub({ apiUrl: github.url, token: "t" });
    const found = await findOrigin(client, "a", "b", "lib/dir");
    if ("missing" in found) throw new Error(found.missing);
    const versions = new Versions(client, found);
    expect(await walkHistory(versions, { type: "dir", hash: "t2" }, 0)).toEqual({
      state: "found",
      commit: commit(2),
    });
    expect(await walkHistory(versions, { type: "file", hash: "t2" }, 0)).toEqual({
      state: "not-found",
    });
  });
});
