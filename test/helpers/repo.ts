import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { onTestFinished } from "vitest";

export type Files = Record<string, string | Uint8Array>;

export interface TestRepo {
  readonly root: string;
  git(...args: string[]): string;
  write(files: Files): Promise<void>;
  commit(message?: string): void;
}

const GIT_CONFIG = [
  "-c",
  "user.name=Heron Test",
  "-c",
  "user.email=test@example.invalid",
  "-c",
  "commit.gpgsign=false",
  "-c",
  "init.defaultBranch=main",
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "protocol.file.allow=always",
];

/** A temporary directory, removed when the test finishes. */
export async function tempDir(): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "heron-test-")));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

/** A git repo holding `files`, committed unless `commit` is false. */
export async function makeRepo(
  files: Files = {},
  options: { commit?: boolean } = {},
): Promise<TestRepo> {
  const root = await tempDir();
  const repo: TestRepo = {
    root,
    git: (...args) =>
      execFileSync("git", [...GIT_CONFIG, ...args], { cwd: root, encoding: "utf8", stdio: "pipe" }),
    write: async (more) => {
      for (const [path, content] of Object.entries(more)) {
        const full = join(root, path);
        await mkdir(dirname(full), { recursive: true });
        await writeFile(full, content);
      }
    },
    commit: (message = "commit") => {
      repo.git("add", "-A");
      repo.git("commit", "--allow-empty", "-q", "-m", message);
    },
  };
  repo.git("init", "-q");
  await repo.write(files);
  if (options.commit !== false) repo.commit("initial");
  return repo;
}
