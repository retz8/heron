import { posix } from "node:path";

/** Whether a path has a `node_modules` directory anywhere in it. */
export function inNodeModules(path: string): boolean {
  return path.split("/").slice(0, -1).includes("node_modules");
}

/** The file's name, without its directory. */
export function baseName(path: string): string {
  return posix.basename(path);
}

/** The file's directory from the repo's root; `""` for a file at the root. */
export function dirName(path: string): string {
  const dir = posix.dirname(path);
  return dir === "." ? "" : dir;
}

/** Whether `path` is inside `dir`, at any depth; every path is inside the root, `""`. */
export function isInside(path: string, dir: string): boolean {
  return dir === "" || path.startsWith(`${dir}/`);
}

/**
 * Resolves a path written in a file of `dir` to a path from the repo's root. Undefined when it
 * leaves the repo or is absolute.
 */
export function resolveIn(dir: string, written: string): string | undefined {
  if (written === "" || posix.isAbsolute(written)) return undefined;
  const joined = posix.normalize(posix.join(dir, written));
  if (joined === ".." || joined.startsWith("../")) return undefined;
  return joined === "." ? "" : joined.replace(/\/$/, "");
}
