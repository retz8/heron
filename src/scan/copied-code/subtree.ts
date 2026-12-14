import { resolveIn } from "../paths.js";
import type { RepoContext } from "../scan.js";
import type { CopyOrigin } from "./facts.js";

/** A directory a subtree commit names, with the origin of its newest such commit. */
export interface Subtree {
  readonly dir: string;
  readonly origin: CopyOrigin;
}

const SHALLOW =
  "the history is cut: this is a shallow checkout, so a copy recorded only in a subtree commit may be missing";

/**
 * Every directory a commit's `git-subtree-dir` trailer names that still holds tracked files,
 * with the split and the mainline of the newest such commit as written.
 */
export async function subtrees(context: RepoContext): Promise<Subtree[]> {
  if (await context.isShallow()) context.warn(null, SHALLOW);
  const found = new Map<string, Subtree>();
  for (const commit of await context.log({ grep: "git-subtree-dir:" })) {
    const dirs = trailers(commit.message, "git-subtree-dir");
    const split = trailers(commit.message, "git-subtree-split")[0] ?? null;
    const mainline = trailers(commit.message, "git-subtree-mainline")[0] ?? null;
    for (const written of dirs) {
      const dir = resolveIn("", written);
      if (dir === undefined || dir === "" || found.has(dir)) continue;
      if (!context.isTrackedDirectory(dir)) continue;
      found.set(dir, {
        dir,
        origin: { signal: "git-subtree", split, mainline, written: { commit: commit.sha } },
      });
    }
  }
  return [...found.values()];
}

/** The values of a trailer, read from every line of the message that starts with it. */
function trailers(message: string, name: string): string[] {
  const values: string[] = [];
  for (const line of message.split("\n")) {
    if (!line.startsWith(`${name}:`)) continue;
    const value = line.slice(name.length + 1).trim();
    if (value !== "") values.push(value);
  }
  return values;
}
