import { lstat, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { GitFailed, runGit, ScanRefused } from "./git.js";

/** One commit of the checkout's history. */
export interface Commit {
  readonly sha: string;
  /** The full message, subject and body, trailers included. */
  readonly message: string;
}

export interface HistoryQuery {
  /** Only commits that touch these paths, from the repo's root. */
  readonly paths?: readonly string[];
  /** Only commits whose message contains this text, matched as a fixed string. */
  readonly grep?: string;
  readonly maxCount?: number;
}

/** What reading one tracked file gave. */
export type Loaded =
  | { readonly state: "text"; readonly text: string }
  | { readonly state: "not-text" }
  | { readonly state: "absent" }
  | { readonly state: "unreadable"; readonly message: string };

/** A checkout opened for one scan: the listing, the reading and the history. */
export class OpenCheckout {
  readonly #cache = new Map<string, Promise<Loaded>>();
  readonly #tracked: ReadonlySet<string>;

  private constructor(
    /** The absolute path of the repo's root. */
    readonly root: string,
    /** The scanned directory, from the repo's root, with a trailing `/`; empty for the root. */
    readonly scope: string,
    /** Every tracked regular file of the repo, from its root, in order. */
    readonly files: readonly string[],
    readonly commit: string | null,
    readonly uncommittedChanges: boolean,
  ) {
    this.#tracked = new Set(files);
  }

  static async open(directory: string): Promise<OpenCheckout> {
    const info = await stat(directory).catch(() => undefined);
    if (info === undefined || !info.isDirectory()) {
      throw new ScanRefused(`${directory} is not a directory.`);
    }
    const located = await runGit(directory, [
      "rev-parse",
      "--show-toplevel",
      "--show-prefix",
    ]).catch((error: unknown) => {
      if (error instanceof GitFailed) {
        throw new ScanRefused(
          `${directory} is not in a git checkout. The scan reads what git tracks, so it runs only inside a git repository's working tree.`,
        );
      }
      throw error;
    });
    const [root = "", prefix = ""] = located.toString("utf8").split("\n");
    if (root === "") {
      throw new ScanRefused(
        `${directory} is not in a git working tree. The scan reads what git tracks, so it runs only inside a git repository's working tree.`,
      );
    }
    const [files, commit, uncommittedChanges] = await Promise.all([
      listTrackedFiles(root),
      headCommit(root),
      hasUncommittedChanges(root),
    ]);
    return new OpenCheckout(root, prefix, files, commit, uncommittedChanges);
  }

  isTracked(path: string): boolean {
    return this.#tracked.has(path);
  }

  inScope(path: string): boolean {
    return path.startsWith(this.scope);
  }

  /** Reads a tracked file from the working tree, once per scan. */
  load(path: string): Promise<Loaded> {
    let loaded = this.#cache.get(path);
    if (loaded === undefined) {
      loaded = this.isTracked(path) ? loadFile(join(this.root, path)) : Promise.resolve(ABSENT);
      this.#cache.set(path, loaded);
    }
    return loaded;
  }

  async log(query: HistoryQuery = {}): Promise<Commit[]> {
    if (this.commit === null) return [];
    const args = ["log", "-z", "--no-show-signature", "--format=%H%n%B"];
    if (query.maxCount !== undefined) args.push(`--max-count=${query.maxCount}`);
    if (query.grep !== undefined) args.push("--fixed-strings", `--grep=${query.grep}`);
    args.push("HEAD", "--");
    if (query.paths !== undefined) args.push(...query.paths.map((path) => `:(literal)${path}`));
    const output = (await runGit(this.root, args)).toString("utf8");
    return output
      .split("\0")
      .filter((entry) => entry !== "")
      .map((entry) => {
        const newline = entry.indexOf("\n");
        const sha = newline === -1 ? entry : entry.slice(0, newline);
        const message = newline === -1 ? "" : entry.slice(newline + 1).trimEnd();
        return { sha, message };
      });
  }
}

const ABSENT: Loaded = { state: "absent" };

const REGULAR_FILE_MODES = new Set(["100644", "100755"]);

/**
 * The tracked files of the whole repo. Submodules and symlinks are left out, and so is a
 * tracked file that is not a regular file on disk, such as one deleted there.
 */
async function listTrackedFiles(root: string): Promise<string[]> {
  const output = (await runGit(root, ["ls-files", "-z", "--stage", "--full-name"])).toString(
    "utf8",
  );
  const paths = new Set<string>();
  for (const entry of output.split("\0")) {
    const tab = entry.indexOf("\t");
    if (tab === -1) continue;
    const mode = entry.slice(0, entry.indexOf(" "));
    if (REGULAR_FILE_MODES.has(mode)) paths.add(entry.slice(tab + 1));
  }
  const candidates = [...paths].sort(compareText);
  const present: boolean[] = [];
  for (let i = 0; i < candidates.length; i += 256) {
    const batch = candidates.slice(i, i + 256);
    const found = await Promise.all(
      batch.map((path) =>
        lstat(join(root, path)).then(
          (info) => info.isFile(),
          () => false,
        ),
      ),
    );
    present.push(...found);
  }
  return candidates.filter((_, i) => present[i]);
}

async function headCommit(root: string): Promise<string | null> {
  try {
    const output = await runGit(root, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
    return output.toString("utf8").trim() || null;
  } catch (error) {
    if (error instanceof GitFailed) return null;
    throw error;
  }
}

async function hasUncommittedChanges(root: string): Promise<boolean> {
  const output = await runGit(root, [
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=no",
    "--ignore-submodules=all",
  ]);
  return output.length > 0;
}

/** Fails on bytes that are not UTF-8, and drops a leading byte order mark. */
const decoder = new TextDecoder("utf-8", { fatal: true });

async function loadFile(absolutePath: string): Promise<Loaded> {
  let bytes: Buffer;
  try {
    const info = await lstat(absolutePath);
    if (!info.isFile()) return ABSENT;
    bytes = await readFile(absolutePath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return ABSENT;
    return { state: "unreadable", message: `could not be read (${code ?? "unknown error"})` };
  }
  if (bytes.includes(0)) return { state: "not-text" };
  let text: string;
  try {
    text = decoder.decode(bytes);
  } catch {
    return { state: "not-text" };
  }
  return { state: "text", text };
}

/** Orders strings by their character codes, the same on every machine and in every locale. */
export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
