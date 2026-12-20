import { execFile } from "node:child_process";
import { chmod, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { makeRepo, tempDir } from "./helpers/repo.js";

const WORKFLOW = resolve(import.meta.dirname, "../.github/workflows/heron.yml");

interface Step {
  readonly id?: string;
  readonly name?: string;
  readonly uses?: string;
  readonly run?: string;
  readonly if?: string;
  readonly with?: Record<string, unknown>;
}

interface Job {
  readonly "runs-on": string;
  readonly permissions?: Record<string, string>;
  readonly steps: readonly Step[];
}

async function workflow(): Promise<{ jobs: Record<string, Job> }> {
  return parse(await readFile(WORKFLOW, "utf8"));
}

/** The script of the reading job's step `id`, as the workflow file writes it. */
async function script(id: string): Promise<string> {
  const step = (await workflow()).jobs.read?.steps.find((s) => s.id === id);
  if (step?.run === undefined) throw new Error(`the reading job has no step ${id} with a script`);
  return step.run;
}

interface Ran {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly outputs: Record<string, string>;
}

/** Runs the step's script as GitHub runs a bash step, with only `env` in its environment. */
async function runStep(id: string, env: Record<string, string>, cwd: string): Promise<Ran> {
  const dir = await tempDir();
  const file = join(dir, `${id}.sh`);
  const outputFile = join(dir, "output");
  await writeFile(file, await script(id));
  await writeFile(outputFile, "");
  const { code, stdout, stderr } = await new Promise<{
    code: number;
    stdout: string;
    stderr: string;
  }>((done) => {
    execFile(
      "bash",
      ["--noprofile", "--norc", "-eo", "pipefail", file],
      { cwd, env: { GITHUB_OUTPUT: outputFile, ...env }, encoding: "utf8" },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === "number" ? error.code : 1;
        done({ code, stdout, stderr });
      },
    );
  });
  const outputs: Record<string, string> = {};
  for (const line of (await readFile(outputFile, "utf8")).split("\n")) {
    const at = line.indexOf("=");
    if (at > 0) outputs[line.slice(0, at)] = line.slice(at + 1);
  }
  return { code, stdout, stderr, outputs };
}

/** A stand-in for the Claude Code CLI: records how it was run, prints `STANDIN_STREAM`'s events. */
const STAND_IN = `#!/usr/bin/env node
const { appendFileSync, readFileSync, writeFileSync } = require("node:fs");
const env = process.env;
writeFileSync(env.STANDIN_RECORD, JSON.stringify({
  args: process.argv.slice(2), cwd: process.cwd(), stdin: readFileSync(0, "utf8"), env,
}));
const events = JSON.parse(env.STANDIN_STREAM);
const pause = Number(env.STANDIN_PAUSE_MS || 0);
(async () => {
  for (const event of events) {
    process.stdout.write(JSON.stringify(event) + "\\n");
    if (event.type === "system" && event.subtype === "init" && pause > 0) {
      await new Promise((done) => setTimeout(done, pause));
      appendFileSync(env.STANDIN_WORKED, "the agent worked\\n");
    }
  }
  process.exitCode = Number(env.STANDIN_STATUS || 0);
})();
`;

const THREE_TOOLS = ["Glob", "Grep", "Read", "StructuredOutput"];

function init(tools: string[] = THREE_TOOLS, mcpServers: unknown[] = []) {
  return { type: "system", subtype: "init", tools, mcp_servers: mcpServers };
}

function result(fields: Record<string, unknown>) {
  return {
    type: "result",
    subtype: "success",
    is_error: false,
    terminal_reason: "completed",
    num_turns: 7,
    total_cost_usd: 0.4213,
    ...fields,
  };
}

const ANSWER = { version: 1, commit: "a".repeat(40), entries: [] };
const API_KEY = "sk-ant-test-0123456789abcdef";
const OIDC_TOKEN = "oidc-request-token-0123456789";

interface Session {
  readonly stream: unknown[];
  readonly env?: Record<string, string>;
  readonly status?: number;
  readonly pauseMs?: number;
}

/** Runs the reading session's step and, when it succeeds, the answer's, around a stand-in CLI. */
async function runConnection(session: Session) {
  const dir = await tempDir();
  const bin = join(dir, "bin");
  const copy = join(dir, "copy");
  const temp = join(dir, "runner-temp");
  await mkdir(bin);
  await mkdir(copy);
  await mkdir(temp);
  await writeFile(join(bin, "claude"), STAND_IN);
  await chmod(join(bin, "claude"), 0o755);
  const prompt = join(temp, "prompt.md");
  const schema = join(temp, "schema.json");
  await writeFile(prompt, "Heron's instructions and the scan's result.");
  await writeFile(
    schema,
    JSON.stringify({ $schema: "https://json-schema.org/draft/2020-12/schema", type: "object" }),
  );
  const record = join(dir, "record.json");
  const worked = join(dir, "worked");
  const base = {
    PATH: `${bin}:${process.env.PATH ?? ""}`,
    HOME: dir,
    RUNNER_TEMP: temp,
    STANDIN_RECORD: record,
    STANDIN_WORKED: worked,
    STANDIN_STREAM: JSON.stringify(session.stream),
    STANDIN_STATUS: String(session.status ?? 0),
    STANDIN_PAUSE_MS: String(session.pauseMs ?? 0),
    ANTHROPIC_API_KEY: API_KEY,
    ACTIONS_ID_TOKEN_REQUEST_URL: "https://token.actions.example/",
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: OIDC_TOKEN,
  };
  const reading = await runStep(
    "session",
    {
      ...base,
      HERON_PROMPT: prompt,
      HERON_SCHEMA: schema,
      HERON_COPY: copy,
      HERON_BUDGET: "2",
      HERON_MODEL: "",
      HERON_PROVIDER: "anthropic",
      ...session.env,
    },
    dir,
  );
  const ran = JSON.parse(await readFile(record, "utf8").catch(() => "null")) as {
    args: string[];
    cwd: string;
    stdin: string;
    env: Record<string, string>;
  } | null;
  const answer =
    reading.code === 0
      ? await runStep(
          "answer",
          {
            ...base,
            HERON_STREAM: reading.outputs.stream ?? "",
            HERON_STATUS: reading.outputs.status ?? "",
            HERON_BUDGET: "2",
          },
          dir,
        )
      : undefined;
  const answerFile = answer?.outputs.answer;
  const answered =
    answerFile === undefined ? undefined : JSON.parse(await readFile(answerFile, "utf8"));
  const workedFile = async () => readFile(worked, "utf8").catch(() => "");
  return { reading, answer, ran, answered, copy, temp, workedFile };
}

describe("the reading session", () => {
  it("runs the CLI headless in the copy, on the prompt and the schema, with its file-reading tools alone", async () => {
    const { reading, ran, copy } = await runConnection({
      stream: [init(), result({ structured_output: ANSWER })],
    });
    expect(reading.code).toBe(0);
    expect(ran?.cwd).toBe(copy);
    expect(ran?.stdin).toBe("Heron's instructions and the scan's result.");
    const args = ran?.args ?? [];
    expect(args).toContain("--print");
    expect(args).toContain("--restricted");
    expect(args).toContain("--strict-mcp-config");
    expect(args).toContain("--disable-slash-commands");
    expect(args).toContain("--no-session-persistence");
    expect(args.slice(args.indexOf("--tools"), args.indexOf("--tools") + 2)).toEqual([
      "--tools",
      "Read,Glob,Grep",
    ]);
    expect(
      args.slice(args.indexOf("--disallowedTools"), args.indexOf("--disallowedTools") + 2),
    ).toEqual(["--disallowedTools", "mcp__*"]);
    expect(
      args.slice(args.indexOf("--output-format"), args.indexOf("--output-format") + 2),
    ).toEqual(["--output-format", "stream-json"]);
    expect(
      args.slice(args.indexOf("--max-budget-usd"), args.indexOf("--max-budget-usd") + 2),
    ).toEqual(["--max-budget-usd", "2"]);
    expect(args.slice(args.indexOf("--json-schema"), args.indexOf("--json-schema") + 2)).toEqual([
      "--json-schema",
      JSON.stringify({ type: "object" }),
    ]);
    expect(args).not.toContain("--model");
    expect(args).not.toContain("--bare");
    expect(ran?.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS).toBe("1");
    expect(ran?.env.DISABLE_UPDATES).toBe("1");
    expect(ran?.env.ANTHROPIC_API_KEY).toBe(API_KEY);
  });

  it("keeps the OIDC token's request variables out of the CLI's environment", async () => {
    const { ran } = await runConnection({
      stream: [init(), result({ structured_output: ANSWER })],
    });
    expect(ran?.env).not.toHaveProperty("ACTIONS_ID_TOKEN_REQUEST_URL");
    expect(ran?.env).not.toHaveProperty("ACTIONS_ID_TOKEN_REQUEST_TOKEN");
  });

  it("passes the model when one is named", async () => {
    const { ran } = await runConnection({
      stream: [init(), result({ structured_output: ANSWER })],
      env: { HERON_MODEL: "sonnet" },
    });
    const args = ran?.args ?? [];
    expect(args.slice(args.indexOf("--model"), args.indexOf("--model") + 2)).toEqual([
      "--model",
      "sonnet",
    ]);
  });

  it("reaches a cloud provider with its own credential, not the API key", async () => {
    const bedrock = await runConnection({
      stream: [init(), result({ structured_output: ANSWER })],
      env: { HERON_PROVIDER: "bedrock" },
    });
    expect(bedrock.ran?.env.CLAUDE_CODE_USE_BEDROCK).toBe("1");
    expect(bedrock.ran?.env).not.toHaveProperty("ANTHROPIC_API_KEY");

    const vertex = await runConnection({
      stream: [init(), result({ structured_output: ANSWER })],
      env: {
        HERON_PROVIDER: "vertex",
        HERON_VERTEX_PROJECT: "proj",
        HERON_VERTEX_REGION: "us-east5",
      },
    });
    expect(vertex.ran?.env.CLAUDE_CODE_USE_VERTEX).toBe("1");
    expect(vertex.ran?.env.ANTHROPIC_VERTEX_PROJECT_ID).toBe("proj");
    expect(vertex.ran?.env.CLOUD_ML_REGION).toBe("us-east5");
    expect(vertex.ran?.env).not.toHaveProperty("ANTHROPIC_API_KEY");

    const foundry = await runConnection({
      stream: [init(), result({ structured_output: ANSWER })],
      env: { HERON_PROVIDER: "foundry", HERON_FOUNDRY_RESOURCE: "res" },
    });
    expect(foundry.ran?.env.CLAUDE_CODE_USE_FOUNDRY).toBe("1");
    expect(foundry.ran?.env.ANTHROPIC_FOUNDRY_RESOURCE).toBe("res");
    expect(foundry.ran?.env).not.toHaveProperty("ANTHROPIC_API_KEY");
  });

  it("stops the session before the agent works when the CLI loaded a tool beyond the three", async () => {
    const { reading, answer, workedFile } = await runConnection({
      stream: [
        { type: "system", subtype: "ui_invalidate" },
        init([...THREE_TOOLS, "Bash", "Agent"]),
        result({}),
      ],
      pauseMs: 1500,
    });
    expect(reading.code).not.toBe(0);
    expect(reading.stdout).toContain(
      "::error::The Claude Code CLI reported the tool Bash, the tool Agent; the reading session is stopped.",
    );
    expect(answer).toBeUndefined();
    await delay(2000);
    expect(await workedFile()).toBe("");
  });

  it("stops the session when the CLI loaded an MCP server", async () => {
    const { reading } = await runConnection({
      stream: [init(THREE_TOOLS, [{ name: "github", status: "connected" }]), result({})],
    });
    expect(reading.code).not.toBe(0);
    expect(reading.stdout).toContain(
      "reported the MCP server github; the reading session is stopped.",
    );
  });

  it("stops the session when the agent begins before the CLI reports what it loaded", async () => {
    const { reading } = await runConnection({
      stream: [{ type: "assistant", message: {} }, init(), result({ structured_output: ANSWER })],
    });
    expect(reading.code).not.toBe(0);
    expect(reading.stdout).toContain(
      "reported nothing of what it loaded before the session began; the reading session is stopped.",
    );
  });

  it("fails when the CLI ends before it reports what it loaded", async () => {
    const { reading } = await runConnection({ stream: [], status: 1 });
    expect(reading.code).not.toBe(0);
    expect(reading.stdout).toContain(
      "::error::The Claude Code CLI ended before it reported what it loaded.",
    );
  });
});

describe("the answer", () => {
  it("is the session's structured output, written to a file, with the session's summary in the log", async () => {
    const { answer, answered, temp } = await runConnection({
      stream: [init(), result({ structured_output: ANSWER })],
    });
    expect(answer?.code).toBe(0);
    expect(answer?.outputs.answer).toBe(join(temp, "heron-answer", "answer.json"));
    expect(answered).toEqual(ANSWER);
    expect(answer?.stdout).toBe(
      "Heron's reading session ended (completed) after 7 turns, costing $0.42.\n",
    );
  });

  it("fails the run when the budget ran out, saying to narrow the paths or raise it", async () => {
    const { answer } = await runConnection({
      stream: [
        init(),
        result({
          subtype: "error_max_budget_usd",
          is_error: true,
          terminal_reason: "budget_exhausted",
          num_turns: 31,
          total_cost_usd: 2.0412,
          structured_output: null,
        }),
      ],
      status: 1,
    });
    expect(answer?.code).not.toBe(0);
    expect(answer?.outputs.answer).toBeUndefined();
    expect(answer?.stdout).toContain(
      "::error::The reading session reached its budget of $2 before it answered, after 31 turns, costing $2.04. Narrow the paths or raise the budget.",
    );
  });

  it("fails the run on an API error, with the error's message", async () => {
    const { answer } = await runConnection({
      stream: [
        init(),
        result({
          is_error: true,
          terminal_reason: "api_error",
          num_turns: 1,
          total_cost_usd: 0,
          result: "Invalid API key",
        }),
      ],
    });
    expect(answer?.code).not.toBe(0);
    expect(answer?.stdout).toContain(
      "::error::The reading session ended on an API error after 1 turn, costing $0.00: Invalid API key",
    );
  });

  it("fails the run when the session ended with no answer in the answer form", async () => {
    const { answer } = await runConnection({
      stream: [init(), result({ structured_output: null, result: "I could not finish." })],
    });
    expect(answer?.code).not.toBe(0);
    expect(answer?.stdout).toContain(
      "::error::The reading session ended (completed) with no answer in the answer form, after 7 turns, costing $0.42.",
    );
  });

  it("fails the run when the session gave no result at all", async () => {
    const { answer } = await runConnection({ stream: [init()], status: 2 });
    expect(answer?.code).not.toBe(0);
    expect(answer?.stdout).toContain(
      "::error::The reading session ended with no result: the Claude Code CLI exited with status 2.",
    );
  });

  it("is not handed on when it holds a value of the credential, and the error does not repeat it", async () => {
    for (const value of [API_KEY, OIDC_TOKEN]) {
      const leaked = {
        ...ANSWER,
        entries: [
          {
            type: "workaround",
            file: "a.ts",
            place: { start: 1, end: 1 },
            what: `x ${value}`,
            link: null,
            why: "y",
          },
        ],
      };
      const { answer, temp } = await runConnection({
        stream: [init(), result({ structured_output: leaked })],
      });
      expect(answer?.code).not.toBe(0);
      expect(answer?.outputs.answer).toBeUndefined();
      expect(answer?.stdout).toContain("part of the model credential; it is not handed on.");
      expect(answer?.stdout).not.toContain(value);
      expect(await readdir(join(temp, "heron-answer"))).toEqual([]);
    }
  });

  it("finds a cloud provider's temporary keys in the answer", async () => {
    const secret = "aws-secret-0123456789/abcdef+XYZ";
    const leaked = { ...ANSWER, entries: [{ why: `see ${secret}` }] };
    const dir = await tempDir();
    const stream = join(dir, "stream.jsonl");
    await writeFile(stream, `${JSON.stringify(result({ structured_output: leaked }))}\n`);
    const answer = await runStep(
      "answer",
      {
        PATH: process.env.PATH ?? "",
        RUNNER_TEMP: dir,
        HERON_STREAM: stream,
        HERON_STATUS: "0",
        HERON_BUDGET: "2",
        AWS_SECRET_ACCESS_KEY: secret,
      },
      dir,
    );
    expect(answer.code).not.toBe(0);
    expect(answer.stdout).toContain("The answer holds the value of AWS_SECRET_ACCESS_KEY");
    expect(answer.stdout).not.toContain(secret);
  });
});

describe("the copy the agent reads", () => {
  it("holds the tracked files alone, with no .git and nothing untracked", async () => {
    const repo = await makeRepo({
      "src/a.ts": "a\n",
      "README.md": "r\n",
      ".claude/settings.json": "{}\n",
    });
    await repo.write({ "untracked.txt": "u\n" });
    const temp = await tempDir();
    const copied = await runStep(
      "copy",
      { PATH: process.env.PATH ?? "", RUNNER_TEMP: temp },
      repo.root,
    );
    expect(copied.code).toBe(0);
    const copy = copied.outputs.copy ?? "";
    expect(copy).toBe(join(temp, "heron-copy"));
    const files = (await readdir(copy, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name).slice(copy.length + 1))
      .sort();
    expect(files).toEqual([".claude/settings.json", "README.md", "src/a.ts"]);
    expect(await readFile(join(copy, "src/a.ts"), "utf8")).toBe("a\n");
  });
});

describe("the inputs", () => {
  const check = async (env: Record<string, string>) =>
    runStep("inputs", { PATH: process.env.PATH ?? "", HERON_BUDGET: "2", ...env }, await tempDir());

  it("takes the API key, or each provider with the identifiers it needs", async () => {
    expect((await check({ HERON_PROVIDER: "anthropic", HERON_HAS_API_KEY: "true" })).code).toBe(0);
    expect(
      (
        await check({
          HERON_PROVIDER: "bedrock",
          HERON_AWS_ROLE_TO_ASSUME: "arn:r",
          HERON_AWS_REGION: "us-west-2",
        })
      ).code,
    ).toBe(0);
  });

  it("refuses a provider Heron does not connect, a missing secret or identifier, and a budget not above 0", async () => {
    expect((await check({ HERON_PROVIDER: "openai" })).stdout).toContain(
      "::error::The provider input names no provider Heron connects: anthropic, bedrock, vertex or foundry.",
    );
    expect(
      (await check({ HERON_PROVIDER: "anthropic", HERON_HAS_API_KEY: "false" })).stdout,
    ).toContain(
      "::error::The provider anthropic needs the anthropic-api-key secret, which the run does not set.",
    );
    expect((await check({ HERON_PROVIDER: "vertex", HERON_VERTEX_PROJECT: "p" })).stdout).toContain(
      "::error::The provider vertex needs gcp-workload-identity-provider, vertex-region, which the run does not set.",
    );
    const zero = await check({
      HERON_PROVIDER: "anthropic",
      HERON_HAS_API_KEY: "true",
      HERON_BUDGET: "0",
    });
    expect(zero.code).not.toBe(0);
    expect(zero.stdout).toContain("::error::The budget is an amount in US dollars above 0.");
  });
});

/** A GitHub expression as the workflow file writes it. */
const expression = (text: string) => `\${{ ${text} }}`;

describe("the reusable workflow", () => {
  it("gives the reading job no write permission but the OIDC token's, on GitHub-hosted Ubuntu", async () => {
    const read = (await workflow()).jobs.read;
    expect(read?.permissions).toEqual({ contents: "read", "id-token": "write" });
    expect(read?.["runs-on"]).toBe("ubuntu-latest");
  });

  it("gives the writing job write permission on contents and pull requests alone", async () => {
    const write = (await workflow()).jobs.write;
    expect(write?.permissions).toEqual({ contents: "write", "pull-requests": "write" });
  });

  it("runs Heron's own two actions from its own commit", async () => {
    const steps = Object.values((await workflow()).jobs).flatMap((job) => job.steps);
    const heron = steps.flatMap((step) => (step.uses?.includes("heron") ? [step.uses] : []));
    expect(heron).toEqual([]);
    const own = steps.flatMap((step) => (step.uses?.startsWith("$/") ? [step.uses] : []));
    expect(own).toEqual(["$/actions/before", "$/actions/after"]);
  });

  it("checks out with no git credential in both jobs", async () => {
    const { jobs } = await workflow();
    for (const job of [jobs.read, jobs.write]) {
      const checkout = job?.steps.find((step) => step.uses?.startsWith("actions/checkout@"));
      expect(checkout?.with?.["persist-credentials"]).toBe(false);
    }
  });

  it("pins every other action by a full commit SHA and the CLI by an exact version", async () => {
    const { jobs } = await workflow();
    const steps = Object.values(jobs).flatMap((job) => job.steps);
    for (const step of steps.filter((s) => s.uses !== undefined && !s.uses.startsWith("$/"))) {
      expect(step.uses).toMatch(/@[0-9a-f]{40}$/);
    }
    const install = steps.find((step) => step.run?.includes("@anthropic-ai/claude-code@"));
    expect(install?.run).toMatch(/@anthropic-ai\/claude-code@\d+\.\d+\.\d+\s*$/);
  });

  it("hands the answer file alone to the writing job, kept for a day", async () => {
    const { jobs } = await workflow();
    const upload = jobs.read?.steps.find((step) =>
      step.uses?.startsWith("actions/upload-artifact@"),
    );
    expect(upload?.with).toMatchObject({
      path: expression("steps.answer.outputs.answer"),
      "retention-days": 1,
    });
    const after = jobs.write?.steps.find((step) => step.uses === "$/actions/after");
    expect(after?.with?.answer).toBe(`${expression("runner.temp")}/heron-answer/answer.json`);
  });
});
