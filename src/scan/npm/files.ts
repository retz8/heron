import { hasDirectory } from "../paths.js";

export { baseName, dirName, isInside, resolveIn } from "../paths.js";

/** Whether a path has a `node_modules` directory anywhere in it. */
export function inNodeModules(path: string): boolean {
  return hasDirectory(path, "node_modules");
}
