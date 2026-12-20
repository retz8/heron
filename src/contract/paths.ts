import { posix } from "node:path";
import { isInside } from "../scan/paths.js";

/**
 * The paths a run names, each a tracked file or a directory that holds tracked files, from the
 * repo's root. An empty list is the whole repo.
 */
export type RunPaths = readonly string[];

/** A path a run names that cannot be read: the run fails before the agent starts. */
export class PathsRefused extends Error {
  override readonly name = "PathsRefused";
}

/** What the check needs to know of the checkout. */
export interface TrackedListing {
  isTracked(path: string): boolean;
  isTrackedDirectory(path: string): boolean;
}

/** Characters that would make a glob; a path is read as written, so they match only themselves. */
const GLOB = /[*?[\]{}]/;

/** The paths of a run's input: separated by commas or newlines, each trimmed, empty ones skipped. */
export function parsePaths(input: string): string[] {
  return input
    .split(/\r?\n|,/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/**
 * Checks the paths a run names against the checkout. A path that is absolute, leaves the repo
 * through `..`, or matches no tracked file fails the run, with an error naming each such path.
 * The repo's root, `.`, names the whole repo.
 */
export function checkPaths(written: readonly string[], listing: TrackedListing): RunPaths {
  const problems: string[] = [];
  const paths: string[] = [];
  let whole = written.length === 0;
  for (const path of written) {
    if (posix.isAbsolute(path) || /^[A-Za-z]:[\\/]/.test(path)) {
      problems.push(`${path} is absolute; a path is written from the repo's root`);
      continue;
    }
    const normal = posix.normalize(path).replace(/\/+$/, "");
    if (normal === ".." || normal.startsWith("../")) {
      problems.push(`${path} leaves the repo`);
      continue;
    }
    if (normal === "." || normal === "") {
      whole = true;
      continue;
    }
    if (!listing.isTracked(normal) && !listing.isTrackedDirectory(normal)) {
      const glob = GLOB.test(normal) ? "; a path is read as written, with no globs" : "";
      problems.push(`${path} matches no tracked file${glob}`);
      continue;
    }
    if (!paths.includes(normal)) paths.push(normal);
  }
  if (problems.length > 0) {
    throw new PathsRefused(`The paths cannot be read: ${problems.join("; ")}.`);
  }
  return whole ? [] : paths;
}

/** Whether a file, or a copied directory, lies under the paths. */
export function isUnderPaths(file: string, paths: RunPaths): boolean {
  return paths.length === 0 || paths.some((path) => file === path || isInside(file, path));
}
