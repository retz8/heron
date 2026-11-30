import { execFile } from "node:child_process";

/** The scan was refused before it started: the whole scan cannot run. */
export class ScanRefused extends Error {
  override readonly name = "ScanRefused";
}

/** A git command that ran and failed. */
export class GitFailed extends Error {
  override readonly name = "GitFailed";
  constructor(
    readonly args: readonly string[],
    readonly stderr: string,
  ) {
    super(`git ${args[0] ?? ""} failed: ${stderr.trim() || "no message"}`);
  }
}

const GIT_MISSING =
  "The scan reads what git tracks, and needs the git program, which was not found on this machine.";

/** Runs the installed git program in `cwd` and returns what it wrote to standard output. */
export function runGit(cwd: string, args: readonly string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      ["-c", "core.quotePath=false", ...args],
      {
        cwd,
        encoding: "buffer",
        maxBuffer: 1024 * 1024 * 1024,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" },
      },
      (error, stdout, stderr) => {
        if (error === null) {
          resolve(stdout);
          return;
        }
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          reject(new ScanRefused(GIT_MISSING));
          return;
        }
        reject(new GitFailed(args, stderr.toString("utf8")));
      },
    );
  });
}
