import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const README = resolve(import.meta.dirname, "../README.md");
const WORKFLOW = resolve(import.meta.dirname, "../.github/workflows/heron.yml");

interface Declared {
  readonly required?: boolean;
}

interface ReusableWorkflow {
  readonly on: {
    readonly workflow_call: {
      readonly inputs: Record<string, Declared>;
      readonly secrets: Record<string, Declared>;
    };
  };
}

interface ThinWorkflow {
  readonly on: { readonly workflow_dispatch: { readonly inputs: Record<string, unknown> } };
  readonly jobs: Record<
    string,
    {
      readonly permissions?: Record<string, string>;
      readonly uses?: string;
      readonly with?: Record<string, unknown>;
      readonly secrets?: Record<string, unknown>;
    }
  >;
}

async function readme(): Promise<string> {
  return readFile(README, "utf8");
}

/** The README's workflow file: its YAML block that runs on a manual run. */
async function thinFile(): Promise<{ text: string; parsed: ThinWorkflow }> {
  const blocks = [...(await readme()).matchAll(/^```yaml\n([\s\S]*?)^```$/gm)].map((m) => m[1]);
  const text = blocks.find((block) => block?.includes("workflow_dispatch:"));
  if (text === undefined) throw new Error("the README gives no workflow file");
  return { text, parsed: parse(text) };
}

describe("the README's workflow file", () => {
  it("runs on a manual run, asking for the paths and the budget", async () => {
    const { parsed } = await thinFile();
    expect(Object.keys(parsed.on)).toEqual(["workflow_dispatch"]);
    expect(Object.keys(parsed.on.workflow_dispatch.inputs)).toEqual(["paths", "budget"]);
  });

  it("calls Heron's reusable workflow with only what it declares, and all it requires", async () => {
    const { parsed } = await thinFile();
    const declared = (parse(await readFile(WORKFLOW, "utf8")) as ReusableWorkflow).on.workflow_call;
    const jobs = Object.values(parsed.jobs);
    expect(jobs).toHaveLength(1);
    const job = jobs[0];
    expect(job?.uses).toMatch(/^retz8\/heron\/\.github\/workflows\/heron\.yml@/);
    const given = Object.keys(job?.with ?? {});
    for (const name of given) expect(Object.keys(declared.inputs)).toContain(name);
    for (const [name, input] of Object.entries(declared.inputs)) {
      if (input.required === true) expect(given).toContain(name);
    }
    for (const name of Object.keys(job?.secrets ?? {})) {
      expect(Object.keys(declared.secrets)).toContain(name);
    }
  });

  it("grants the calling job what Heron's two jobs ask for together", async () => {
    const { parsed } = await thinFile();
    expect(Object.values(parsed.jobs)[0]?.permissions).toEqual({
      contents: "write",
      "pull-requests": "write",
      "id-token": "write",
    });
  });
});

describe("the README's pins", () => {
  it("pin Heron to a full commit SHA with its version in a comment on the same line", async () => {
    const text = await readme();
    const pins = [...text.matchAll(/retz8\/heron\/[^\s@`]+@[^\s`]*(?:[^\S\n]*#[^\n`]*)?/g)].map(
      (m) => m[0],
    );
    expect(pins.length).toBeGreaterThanOrEqual(3);
    for (const pin of pins) expect(pin).toMatch(/@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
  });
});
