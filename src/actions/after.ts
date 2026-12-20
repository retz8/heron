import { appendFile, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Answer, AnswerOrigin, WorkaroundEntry } from "../contract/answer.js";
import { checkCommit, readAnswer } from "../contract/answer-file.js";
import { checkPaths, parsePaths, type RunPaths } from "../contract/paths.js";
import { GitHub, type Sleep, urlPath } from "../github/client.js";
import {
  type ChangedFile,
  openPullRequest,
  PULL_REQUEST_CALLS,
  type PullRequestOpened,
} from "../github/pull-request.js";
import {
  findIssue,
  findOrigin,
  type IssueFound,
  type OriginFound,
  Versions,
  walkHistory,
} from "../github/reads.js";
import { OpenCheckout } from "../scan/checkout.js";
import { scanRepo } from "../scan/finders.js";
import { runGit, ScanRefused } from "../scan/git.js";
import { pypiView } from "../scan/pypi/view.js";
import { repoOf, type ScanResult } from "../scan/scan.js";
import { linksIn } from "../scan/text/links.js";
import {
  describe,
  describeForPullRequest,
  type LinkDropped,
  type Told,
  type TraceTold,
} from "../write/description.js";
import { judge, type LeftOut, type Planned } from "../write/entries.js";
import { checkRescan, type WrittenTrace } from "../write/rescan.js";
import { appendTrace, insertTraces, unwritableText } from "../write/traces.js";
import { type Env, input } from "./io.js";

/** The run the after action runs in, read from GitHub's variables. */
interface Run {
  /** `owner/repo`. */
  readonly repository: string;
  /** The branch the run ran on. */
  readonly base: string;
  readonly runId: string;
  readonly attempt: string;
  readonly apiUrl: string;
  readonly serverUrl: string;
  readonly token: string;
}

export interface AfterOptions {
  /** How the action waits when GitHub asks it to; tests pass one that does not wait. */
  readonly sleep?: Sleep;
}

/** What the after action did. */
export interface AfterOutput {
  /** The description, which is also the run's summary. */
  readonly description: string;
  /** The draft pull request; undefined when no entry could be written. */
  readonly pullRequest: PullRequestOpened | undefined;
  readonly traces: readonly TraceTold[];
  readonly dropped: readonly LinkDropped[];
  readonly leftOut: readonly LeftOut[];
}

/** A kept entry, with what the checks against GitHub found for it. */
interface Kept {
  readonly planned: Planned;
  /** For a workaround, the issue or pull request its trace links. */
  issue?: IssueFound;
  /** For a copy, its origin as GitHub has it. */
  origin?: { readonly found: OriginFound; readonly versions: Versions };
  /** For a copy, the commit its link is pinned at, or why it is not. */
  pin?: { readonly commit: string } | { readonly notPinned: string };
  gone?: string;
  text?: string;
  written?: WrittenTrace;
}

/**
 * The after action: takes the agent's answer, checks each entry, checks the links and finds the
 * original's commit against GitHub, writes the traces, scans again, and opens the draft pull
 * request with its description, which also goes to the run's summary.
 */
export async function afterAction(
  env: Env,
  directory: string,
  options: AfterOptions = {},
): Promise<AfterOutput> {
  const run = runOf(env);
  const answer = await readAnswer(input(env, "answer"));
  const checkout = await OpenCheckout.open(directory);
  const paths = checkPaths(parsePaths(input(env, "paths")), checkout);
  if (checkout.commit === null) {
    throw new ScanRefused(`${directory} has no commit yet; the after action scans a commit.`);
  }
  const before = await scanRepo(directory);
  const commit = before.scanned.commit ?? checkout.commit;
  checkCommit(answer, commit);
  const github = new GitHub({
    apiUrl: run.apiUrl,
    token: run.token,
    ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
  });

  const { kept, leftOut, dropped } = await checkEntries(
    run,
    github,
    checkout,
    before,
    paths,
    answer,
  );
  await pinCopies(checkout, commit, kept);
  for (const entry of [...kept]) {
    const text = traceText(run, entry);
    const unwritable = unwritableText(text, entry.planned.form);
    if (unwritable === undefined) {
      entry.text = text;
      continue;
    }
    kept.splice(kept.indexOf(entry), 1);
    leftOut.push(outOf(entry, `a trace cannot be written: ${unwritable}`));
  }

  const originals = await writeTraces(checkout.root, kept);
  await scanAgain(checkout.root, before, kept, originals, leftOut);

  leftOut.sort((a, b) => a.number - b.number);
  const traces = kept.map(toldOf);
  const linesOf = new Map(kept.map((entry) => [entry.planned.number, entry.written?.line ?? 0]));
  const told: Told = {
    paths,
    commit,
    traces,
    dropped: dropped
      .filter((link) => linesOf.has(link.number))
      .map(({ number, ...link }) => ({ ...link, line: linesOf.get(number) ?? 0 })),
    leftOut,
    ...(kept.length === 0 ? { noPullRequest: "no entry could be written" } : {}),
  };
  const description = describe(told);
  let pullRequest: PullRequestOpened | undefined;
  if (kept.length > 0) {
    const summaryUrl = `${run.serverUrl}/${run.repository}/actions/runs/${run.runId}/attempts/${run.attempt}`;
    pullRequest = await openPullRequest(github, {
      repository: run.repository,
      base: run.base,
      branch: `heron/traces-${run.runId}-${run.attempt}`,
      parent: commit,
      parentTree: await gitOutput(checkout.root, ["rev-parse", `${commit}^{tree}`]),
      files: await changedFiles(checkout.root, commit, kept),
      title: titleOf(paths),
      body: describeForPullRequest(told, summaryUrl),
    });
  }
  await writeSummary(env, description);
  return { description, pullRequest, traces, dropped: told.dropped, leftOut };
}

/** The pull request's title, and its commit's message. */
export function titleOf(paths: RunPaths): string {
  return paths.length === 0
    ? "Heron: traces for the whole repository"
    : `Heron: traces for ${paths.join(", ")}`;
}

function runOf(env: Env): Run {
  const missing = (name: string) =>
    new Error(`${name} is not set; the after action runs in a GitHub Actions run.`);
  const repository = env.GITHUB_REPOSITORY ?? "";
  if (!/^[^/\s]+\/[^/\s]+$/.test(repository)) throw missing("GITHUB_REPOSITORY");
  const ref = env.GITHUB_REF ?? "";
  if (!ref.startsWith("refs/heads/")) {
    throw new Error(
      `The run ran on ${ref || "no ref"}, not a branch; the pull request goes into the branch the run ran on.`,
    );
  }
  const runId = env.GITHUB_RUN_ID ?? "";
  if (runId === "") throw missing("GITHUB_RUN_ID");
  const token = input(env, "token");
  if (token === "") throw new Error("No token was given; the after action calls GitHub with it.");
  return {
    repository,
    base: ref.slice("refs/heads/".length),
    runId,
    attempt: env.GITHUB_RUN_ATTEMPT || "1",
    apiUrl: env.GITHUB_API_URL || "https://api.github.com",
    serverUrl: (env.GITHUB_SERVER_URL || "https://github.com").replace(/\/+$/, ""),
    token,
  };
}

/** A link dropped from a workaround's trace, before its trace has a line. */
type Dropped = Omit<LinkDropped, "line"> & { readonly number: number };

/**
 * Takes each entry in the answer's order: judged on the checkout and the scan, then its link or
 * its origin checked against GitHub.
 */
async function checkEntries(
  run: Run,
  github: GitHub,
  checkout: OpenCheckout,
  result: ScanResult,
  paths: RunPaths,
  answer: Answer,
): Promise<{ kept: Kept[]; leftOut: LeftOut[]; dropped: Dropped[] }> {
  const requirementsFiles = (await pypiView(repoOf(checkout))).requirementsFiles;
  const judging = { checkout, result, paths, requirementsFiles };
  const kept: Kept[] = [];
  const leftOut: LeftOut[] = [];
  const dropped: Dropped[] = [];
  for (const [index, entry] of answer.entries.entries()) {
    const planned = await judge(
      judging,
      entry,
      index + 1,
      kept.map((k) => k.planned),
    );
    if ("why" in planned) {
      leftOut.push(planned);
      continue;
    }
    if (planned.entry.type === "workaround") {
      const checked = await checkLink(run, github, checkout, planned.entry);
      if ("issue" in checked) kept.push({ planned, issue: checked.issue });
      else {
        kept.push({ planned });
        if (checked.dropped !== undefined) {
          const { link, why } = checked.dropped;
          dropped.push({ number: planned.number, file: planned.file, link, why });
        }
      }
      continue;
    }
    const origin = planned.origin as AnswerOrigin;
    const path = origin.path.replace(/^(?:\.?\/)+|\/+$/g, "").replace(/^\.$/, "");
    if (path === "" && planned.readme === undefined) {
      leftOut.push({
        number: planned.number,
        entry,
        why: "its origin's empty path names its repository's root, a directory, and the copy is a file",
      });
      continue;
    }
    const found = await findOrigin(github, origin.owner, origin.repo, path);
    if ("missing" in found) {
      leftOut.push({
        number: planned.number,
        entry,
        why: `its origin does not exist: ${found.missing}`,
      });
      continue;
    }
    kept.push({ planned, origin: { found, versions: new Versions(github, found) } });
  }
  return { kept, leftOut, dropped };
}

/**
 * Checks a workaround's link: written where the answer says, not the project's own, and found on
 * GitHub. A link that fails is dropped, with why.
 */
async function checkLink(
  run: Run,
  github: GitHub,
  checkout: OpenCheckout,
  entry: WorkaroundEntry,
): Promise<{ issue: IssueFound } | { dropped: { link: string; why: string } | undefined }> {
  const { link } = entry;
  if (link === null) return { dropped: undefined };
  const name = `${link.owner}/${link.repo}#${link.number}`;
  const drop = (why: string) => ({ dropped: { link: name, why } });
  const { file, line } = link.written;
  const loaded = await checkout.load(file);
  const text = loaded.state === "text" ? (loaded.text.split("\n")[line - 1] ?? "") : "";
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const written = linksIn(text).some(
    ({ issue }) =>
      issue !== null &&
      same(issue.owner, link.owner) &&
      same(issue.repo, link.repo) &&
      issue.number === link.number,
  );
  if (!written) return drop(`it is not written on ${file} line ${line}`);
  const own = (owner: string, repo: string) => same(`${owner}/${repo}`, run.repository);
  if (own(link.owner, link.repo)) return drop("it is in the project's own repository");
  const issue = await findIssue(github, link.owner, link.repo, link.number);
  if (issue === undefined) return drop("it is not found with the run's token");
  if (own(issue.owner, issue.repo)) return drop("it is in the project's own repository");
  return { issue };
}

/**
 * Finds the commit each copy's link is pinned at: the walk for a whole copy, bounded by the calls
 * the rest of the run needs; a copy that is part of a file is not walked.
 */
async function pinCopies(checkout: OpenCheckout, commit: string, kept: Kept[]): Promise<void> {
  const reserve = new Set(kept.map((entry) => entry.planned.file)).size + PULL_REQUEST_CALLS;
  for (const entry of kept) {
    const { origin, planned } = entry;
    if (origin === undefined) continue;
    const { found, versions } = origin;
    if (!(await versions.onDefaultBranch())) {
      entry.gone = `The original's path, ${found.path}, is no longer on ${found.repository}'s default branch`;
    }
    if (planned.partial) {
      entry.pin = {
        notPinned: "the commit was not looked for, because the copy is part of a file",
      };
      continue;
    }
    const hash = await gitOutput(checkout.root, ["rev-parse", `${commit}:${planned.unit}`]);
    const type = planned.readme === undefined ? "file" : "dir";
    const walked = await walkHistory(versions, { type, hash }, reserve);
    entry.pin =
      walked.state === "found"
        ? { commit: walked.commit }
        : {
            notPinned:
              walked.state === "stopped"
                ? "the history was not walked to its end, so that enough calls to GitHub remain for the rest of the run"
                : `no version of ${found.path} in the history of ${found.repository}'s default branch is the same as the copy`,
          };
  }
}

/** The trace's text, without its comment marks. */
function traceText(run: Run, entry: Kept): string {
  const { planned } = entry;
  if (planned.entry.type === "workaround") {
    const link = entry.issue === undefined ? "" : ` — ${entry.issue.url}`;
    return `workaround for ${planned.entry.what}${link}`;
  }
  const { found } = entry.origin ?? {};
  const pin = entry.pin !== undefined && "commit" in entry.pin ? entry.pin.commit : "HEAD";
  const segment = planned.readme === undefined ? "blob" : "tree";
  const path = found?.path ?? "";
  const tail = path === "" ? "" : `/${urlPath(path)}`;
  return `copied from ${run.serverUrl}/${found?.repository}/${segment}/${pin}${tail}`;
}

/**
 * Writes each kept entry's trace in the checkout; gives each changed file's original bytes, null
 * for a README created, which is added to git's index so that the scan run again reads it.
 */
async function writeTraces(root: string, kept: Kept[]): Promise<Map<string, Uint8Array | null>> {
  const originals = new Map<string, Uint8Array | null>();
  const byFile = new Map<string, Kept[]>();
  for (const entry of kept) {
    const list = byFile.get(entry.planned.file) ?? [];
    list.push(entry);
    byFile.set(entry.planned.file, list);
  }
  for (const [file, entries] of byFile) {
    const readme = entries[0]?.planned.readme;
    if (readme !== undefined) {
      const bytes = readme.created ? undefined : new Uint8Array(await readFile(join(root, file)));
      originals.set(file, bytes ?? null);
      let current: Uint8Array | undefined = bytes;
      for (const entry of entries) {
        const { content, line } = appendTrace(current, entry.text ?? "");
        current = content;
        entry.written = writtenOf(entry, file, line, line);
      }
      await writeFile(join(root, file), current ?? new Uint8Array());
      if (readme.created) await runGit(root, ["add", "--intent-to-add", "--", file]);
      continue;
    }
    const bytes = new Uint8Array(await readFile(join(root, file)));
    originals.set(file, bytes);
    const insertions = entries.map(({ planned, text }) => ({
      above: planned.above,
      indent: planned.indent,
      form: planned.form,
      text: text ?? "",
    }));
    const { content, lines } = insertTraces(bytes, insertions);
    await writeFile(join(root, file), content);
    const firstAbove = new Map<number, number>();
    for (const [index, entry] of entries.entries()) {
      const line = lines[index] ?? 0;
      const { above } = entry.planned;
      firstAbove.set(above, Math.min(firstAbove.get(above) ?? line, line));
    }
    for (const [index, entry] of entries.entries()) {
      const line = lines[index] ?? 0;
      entry.written = writtenOf(entry, file, line, firstAbove.get(entry.planned.above) ?? line);
    }
  }
  return originals;
}

function writtenOf(entry: Kept, file: string, line: number, firstLine: number): WrittenTrace {
  const { planned, issue } = entry;
  return {
    kind: planned.kind,
    file,
    unit: planned.unit,
    line,
    firstLine,
    issue:
      issue === undefined ? null : { owner: issue.owner, repo: issue.repo, number: issue.number },
    what: planned.entry.type === "workaround" ? planned.entry.what : null,
  };
}

/**
 * Scans the checkout again with the traces written. A file that breaks what the scan must find
 * is put back, all its entries are left out with why, and the result is scanned again.
 */
async function scanAgain(
  root: string,
  before: ScanResult,
  kept: Kept[],
  originals: ReadonlyMap<string, Uint8Array | null>,
  leftOut: LeftOut[],
): Promise<void> {
  while (kept.length > 0) {
    const after = await scanRepo(root);
    const traces = kept.flatMap((entry) => (entry.written === undefined ? [] : [entry.written]));
    const broken = checkRescan(before, after, traces);
    if (broken.size === 0) return;
    for (const [file, whys] of broken) {
      const original = originals.get(file);
      if (original === null) {
        await runGit(root, ["rm", "--cached", "--quiet", "--", file]);
        await rm(join(root, file));
      } else if (original !== undefined) {
        await writeFile(join(root, file), original);
      }
      for (const entry of kept.filter((k) => k.planned.file === file)) {
        kept.splice(kept.indexOf(entry), 1);
        const why = `after the traces were written, ${whys.join("; ")}; the file was put back`;
        leftOut.push(outOf(entry, why));
      }
    }
  }
}

function outOf(entry: Kept, why: string): LeftOut {
  return { number: entry.planned.number, entry: entry.planned.entry, why };
}

function toldOf(entry: Kept): TraceTold {
  const { planned } = entry;
  const told = {
    file: planned.file,
    line: entry.written?.line ?? 0,
    text: entry.text ?? "",
    why: planned.entry.why,
  };
  if (planned.kind === "workaround") return told;
  const notPinned =
    entry.pin !== undefined && "notPinned" in entry.pin ? entry.pin.notPinned : undefined;
  return {
    ...told,
    copy: {
      ...(notPinned === undefined ? {} : { notPinned }),
      ...(entry.gone === undefined ? {} : { gone: entry.gone }),
    },
  };
}

/** The changed files, with their modes at the scanned commit and their new bytes. */
async function changedFiles(root: string, commit: string, kept: Kept[]): Promise<ChangedFile[]> {
  const files = [...new Set(kept.map((entry) => entry.planned.file))].sort();
  const listed = await gitOutput(root, ["ls-tree", "-z", commit, "--", ...files], "\0");
  const modes = new Map<string, string>();
  for (const line of listed.split("\0")) {
    const tab = line.indexOf("\t");
    if (tab !== -1) modes.set(line.slice(tab + 1), line.slice(0, line.indexOf(" ")));
  }
  return Promise.all(
    files.map(async (path) => ({
      path,
      mode: modes.get(path) ?? "100644",
      content: new Uint8Array(await readFile(join(root, path))),
    })),
  );
}

async function gitOutput(root: string, args: string[], keep?: string): Promise<string> {
  const output = (await runGit(root, args)).toString("utf8");
  return keep === undefined ? output.trim() : output;
}

/** Appends the description to the run's summary; does nothing outside GitHub. */
async function writeSummary(env: Env, description: string): Promise<void> {
  const file = env.GITHUB_STEP_SUMMARY;
  if (file === undefined || file === "") return;
  await appendFile(file, `${description}\n`, "utf8");
}
