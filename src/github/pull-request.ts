import type { GitHub } from "./client.js";

/** A changed file, as the commit holds it. */
export interface ChangedFile {
  readonly path: string;
  /** The file's mode in git, `100644` or `100755`. */
  readonly mode: string;
  readonly content: Uint8Array;
}

export interface PullRequestPlan {
  /** `owner/repo`, the repository the run ran in. */
  readonly repository: string;
  /** The branch the run ran on, which the pull request goes into. */
  readonly base: string;
  /** The branch made for the pull request. */
  readonly branch: string;
  /** The scanned commit, the new commit's parent. */
  readonly parent: string;
  /** The tree of the scanned commit. */
  readonly parentTree: string;
  readonly files: readonly ChangedFile[];
  /** The pull request's title, and the commit's message. */
  readonly title: string;
  readonly body: string;
}

export interface PullRequestOpened {
  readonly url: string;
  readonly number: number;
  readonly commit: string;
}

/** How many calls opening the pull request makes besides one for each changed file. */
export const PULL_REQUEST_CALLS = 4;

/**
 * Opens the draft pull request through GitHub's API: a blob for each changed file, a tree, a
 * commit whose parent is the scanned commit, a branch, and the pull request.
 */
export async function openPullRequest(
  github: GitHub,
  plan: PullRequestPlan,
): Promise<PullRequestOpened> {
  const repo = `/repos/${plan.repository}`;
  const tree = [];
  for (const file of plan.files) {
    const blob = await github.post<{ sha: string }>(`${repo}/git/blobs`, {
      content: Buffer.from(file.content).toString("base64"),
      encoding: "base64",
    });
    tree.push({ path: file.path, mode: file.mode, type: "blob", sha: blob.sha });
  }
  const made = await github.post<{ sha: string }>(`${repo}/git/trees`, {
    base_tree: plan.parentTree,
    tree,
  });
  const commit = await github.post<{ sha: string }>(`${repo}/git/commits`, {
    message: plan.title,
    tree: made.sha,
    parents: [plan.parent],
  });
  await github.post(`${repo}/git/refs`, { ref: `refs/heads/${plan.branch}`, sha: commit.sha });
  const pull = await github.post<{ html_url: string; number: number }>(`${repo}/pulls`, {
    title: plan.title,
    head: plan.branch,
    base: plan.base,
    body: plan.body,
    draft: true,
  });
  return { url: pull.html_url, number: pull.number, commit: commit.sha };
}
