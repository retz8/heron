import { posix } from "node:path";
import { type Answered, type GitHub, urlPath } from "./client.js";

/** An issue or a pull request as GitHub names it. */
export interface IssueFound {
  /** Its full URL, `…/issues/<n>` or `…/pull/<n>`, as GitHub gives it. */
  readonly url: string;
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
}

const ISSUE_URL = /^https?:\/\/[^/]+\/([^/]+)\/([^/]+)\/(?:issues|pull)\/(\d+)$/;

/** The issue or pull request, as GitHub names it; undefined when it is not found. */
export async function findIssue(
  github: GitHub,
  owner: string,
  repo: string,
  number: number,
): Promise<IssueFound | undefined> {
  const answered = await github.get<{ html_url?: unknown }>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${number}`,
  );
  if (answered === undefined) return undefined;
  const url = answered.body.html_url;
  const match = typeof url === "string" ? ISSUE_URL.exec(url) : null;
  if (typeof url !== "string" || match === null) {
    throw new Error(`GitHub named ${owner}/${repo}#${number} with no URL Heron can read.`);
  }
  return { url, owner: match[1] ?? owner, repo: match[2] ?? repo, number: Number(match[3]) };
}

/** A commit of a path's history, newest first, as GitHub lists them. */
interface ListedCommit {
  readonly sha: string;
}

/** An origin GitHub has: its repository as GitHub names it, and its path's history there. */
export interface OriginFound {
  /** `owner/repo`, as GitHub names it. */
  readonly repository: string;
  readonly defaultBranch: string;
  /** The path in the repository; `""` for its root. */
  readonly path: string;
  /** The first page of the path's history on the default branch, newest first. */
  readonly history: Answered<readonly ListedCommit[]>;
}

/** Why an origin does not exist with the run's token. */
export interface OriginMissing {
  readonly missing: string;
}

/**
 * Whether an origin exists: its repository is found, and its path is in the default branch's
 * history; for the repository's root, `""`, the default branch has history.
 */
export async function findOrigin(
  github: GitHub,
  owner: string,
  repo: string,
  path: string,
): Promise<OriginFound | OriginMissing> {
  const answered = await github.get<{ full_name?: unknown; default_branch?: unknown }>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
  );
  if (answered === undefined) {
    return { missing: `the repository ${owner}/${repo} is not found with the run's token` };
  }
  const { full_name: repository, default_branch: defaultBranch } = answered.body;
  if (typeof repository !== "string" || typeof defaultBranch !== "string") {
    throw new Error(`GitHub named the repository ${owner}/${repo} with no name or default branch.`);
  }
  const history = await github.get<ListedCommit[]>(`/repos/${repository}/commits`, {
    sha: defaultBranch,
    ...(path === "" ? {} : { path }),
    per_page: "100",
  });
  if (history === undefined) {
    return { missing: `the history of ${repository} is not found with the run's token` };
  }
  if (history.body.length === 0) {
    return path === ""
      ? { missing: `${repository}'s default branch has no commit` }
      : { missing: `${path} is in no commit of ${repository}'s default branch` };
  }
  return { repository, defaultBranch, path, history };
}

/** What a path is at one commit: a file or a directory, and its blob or tree hash. */
interface Version {
  readonly type: string;
  readonly sha: string;
}

/** The versions of an origin's path read so far, by commit. */
export class Versions {
  readonly #read = new Map<string, Version | undefined>();

  constructor(
    readonly github: GitHub,
    readonly origin: OriginFound,
  ) {}

  /**
   * What the path is at a commit, read from its parent directory, or for the repository's root
   * from the commit's tree; undefined when it is absent.
   */
  async at(commit: string): Promise<Version | undefined> {
    if (this.#read.has(commit)) return this.#read.get(commit);
    if (this.origin.path === "") {
      const answered = await this.github.get<{ tree?: { sha?: unknown } }>(
        `/repos/${this.origin.repository}/git/commits/${commit}`,
      );
      const sha = answered?.body.tree?.sha;
      const version = typeof sha === "string" ? { type: "dir", sha } : undefined;
      this.#read.set(commit, version);
      return version;
    }
    const parent = posix.dirname(this.origin.path);
    const name = posix.basename(this.origin.path);
    const where = parent === "." ? "" : `/${urlPath(parent)}`;
    const answered = await this.github.get<unknown>(
      `/repos/${this.origin.repository}/contents${where}`,
      { ref: commit },
    );
    let version: Version | undefined;
    if (answered !== undefined && Array.isArray(answered.body)) {
      const entry = answered.body.find(
        (e): e is { name: string; type: string; sha: string } =>
          typeof e === "object" && e !== null && e.name === name && typeof e.sha === "string",
      );
      if (entry !== undefined) version = { type: entry.type, sha: entry.sha };
    }
    this.#read.set(commit, version);
    return version;
  }

  /** Whether the path is on the default branch: it is there at the newest commit of its history. */
  async onDefaultBranch(): Promise<boolean> {
    if (this.origin.path === "") return true;
    const newest = this.origin.history.body[0];
    return newest !== undefined && (await this.at(newest.sha)) !== undefined;
  }
}

/** What the walk for the original's commit found. */
export type Walked =
  | { readonly state: "found"; readonly commit: string }
  | { readonly state: "not-found" }
  | { readonly state: "stopped" };

/**
 * Walks the origin's history on the default branch, newest version first, for the first whose
 * blob, or tree, hash is the local copy's. It stops early when one more call would leave fewer
 * than `reserve` calls for the rest of the run.
 */
export async function walkHistory(
  versions: Versions,
  local: { readonly type: "file" | "dir"; readonly hash: string },
  reserve: number,
): Promise<Walked> {
  const { github } = versions;
  let page: Answered<readonly ListedCommit[]> | undefined = versions.origin.history;
  while (page !== undefined) {
    for (const { sha } of page.body) {
      if (!github.canSpare(reserve)) return { state: "stopped" };
      const version = await versions.at(sha);
      if (version?.type === local.type && version.sha === local.hash) {
        return { state: "found", commit: sha };
      }
    }
    if (page.next === undefined) break;
    if (!github.canSpare(reserve)) return { state: "stopped" };
    page = await github.get<ListedCommit[]>(page.next);
  }
  return { state: "not-found" };
}
