import type { JsonValue } from "../item.js";
import { dirName, resolveIn } from "../paths.js";
import type { RepoContext } from "../scan.js";
import { type ConfigNode, memberOf, parseYamlConfig } from "../update-bots/tree.js";
import type { CopyOrigin } from "./facts.js";

/** The content source kinds of vendir's spec that fetch from outside the repo. */
const FETCHED = ["git", "hg", "http", "image", "imgpkgBundle", "githubRelease", "helmChart"];

/** The kinds whose content comes from the repo itself or is written inline. */
const LOCAL = ["directory", "manual", "inline"];

/** One content entry of a `vendir.yml`: its unit and its origin, none when it names no source. */
export interface VendirContent {
  readonly dir: string;
  readonly origin: CopyOrigin | undefined;
}

/**
 * The contents a `vendir.yml` fetches: each at its directory's `path` joined with its own
 * `path`, resolved from the manifest's directory, with the commit `vendir.lock.yml` beside it
 * locks the content at.
 */
export async function vendirContents(context: RepoContext, file: string): Promise<VendirContent[]> {
  const text = await context.read(file);
  if (text === undefined) return [];
  const parsed = parseYamlConfig(text);
  if ("error" in parsed) {
    context.warn(file, parsed.error);
    return [];
  }
  const base = dirName(file);
  const locked = await lockedCommits(context, base);
  const contents: VendirContent[] = [];
  for (const { dir, content } of entries(parsed.tree, base)) {
    if (LOCAL.some((kind) => memberOf(content, kind) !== undefined)) continue;
    const kind = FETCHED.find((name) => memberOf(content, name) !== undefined);
    if (kind === undefined) {
      contents.push({ dir, origin: undefined });
      continue;
    }
    contents.push({
      dir,
      origin: {
        signal: "vendir",
        kind,
        source: asWritten(memberOf(content, kind)),
        commit: locked.get(dir) ?? null,
        written: { file, lines: content.place },
      },
    });
  }
  return contents;
}

/** Every content entry of a vendir config, with the unit it is written to; none at the root. */
function* entries(tree: ConfigNode, base: string): Generator<{ dir: string; content: ConfigNode }> {
  const directories = memberOf(tree, "directories");
  if (directories?.type !== "array") return;
  for (const directory of directories.elements) {
    const path = memberOf(directory, "path");
    const contents = memberOf(directory, "contents");
    if (path?.type !== "string" || contents?.type !== "array") continue;
    for (const content of contents.elements) {
      const inner = memberOf(content, "path");
      if (inner?.type !== "string") continue;
      const dir = resolveIn(base, `${path.value}/${inner.value}`);
      if (dir === undefined || dir === "") continue;
      yield { dir, content };
    }
  }
}

/** The commits of a tracked `vendir.lock.yml` in `base`, by the unit each is locked for. */
async function lockedCommits(context: RepoContext, base: string): Promise<Map<string, string>> {
  const file = base === "" ? "vendir.lock.yml" : `${base}/vendir.lock.yml`;
  const commits = new Map<string, string>();
  if (!context.isTracked(file)) return commits;
  const text = await context.read(file);
  if (text === undefined) return commits;
  const parsed = parseYamlConfig(text);
  if ("error" in parsed) {
    context.warn(file, parsed.error);
    return commits;
  }
  for (const { dir, content } of entries(parsed.tree, base)) {
    for (const kind of ["git", "hg"]) {
      const sha = memberOf(memberOf(content, kind), "sha");
      if (sha?.type === "string" && sha.value !== "") commits.set(dir, sha.value);
    }
  }
  return commits;
}

/** A config node as plain data, as written. */
function asWritten(node: ConfigNode | undefined): JsonValue {
  if (node === undefined) return null;
  switch (node.type) {
    case "object": {
      const value: Record<string, JsonValue> = {};
      for (const member of node.entries) value[member.key] = asWritten(member.value);
      return value;
    }
    case "array":
      return node.elements.map(asWritten);
    default:
      return node.value;
  }
}
