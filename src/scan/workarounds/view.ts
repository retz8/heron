import {
  directoriesOf,
  isWrittenByPackageManager,
  packageManagerDirectories,
} from "../copied-code/vendor-directories.js";
import type { Item } from "../item.js";
import { baseName, isInside } from "../paths.js";
import { pypiView } from "../pypi/view.js";
import type { Repo } from "../scan.js";
import { isDoc } from "../text/docs.js";

/** What the workaround finder knows of one scan before it reads a file. */
export interface WorkaroundView {
  /** The project's own repo as `owner/repo`, lowercase; undefined when `origin` names none. */
  readonly ownRepo: string | undefined;
  /** The files workarounds are looked for in. */
  readonly lookedIn: ReadonlySet<string>;
  /** The items a link may attach to, by their file. */
  readonly items: ReadonlyMap<string, readonly Item[]>;
  /** The patch files an item points at. */
  readonly patchFiles: ReadonlySet<string>;
  /** The requirements and constraints files, whatever their names. */
  readonly requirementsFiles: ReadonlyMap<string, unknown>;
}

/** One view per scan: every file of a scan is given the same list of items. */
const views = new WeakMap<readonly Item[], Promise<WorkaroundView>>();

export function workaroundView(repo: Repo, items: readonly Item[]): Promise<WorkaroundView> {
  let view = views.get(items);
  if (view === undefined) {
    view = buildView(repo, items);
    views.set(items, view);
  }
  return view;
}

async function buildView(repo: Repo, items: readonly Item[]): Promise<WorkaroundView> {
  const written = await packageManagerDirectories(repo, directoriesOf(repo.files));
  const copies = items.filter((item) => item.kind === "copied-code");
  const copiedFiles = new Set(
    copies.filter((item) => !isFoundByCopyCommentAlone(item)).map((item) => item.file),
  );
  const copiedDirectories = copies.filter((item) => item.place === null).map((item) => item.file);
  const lookedIn = repo.files.filter(
    (file) =>
      !isChangelog(file) &&
      !copiedFiles.has(file) &&
      !copiedDirectories.some((dir) => isInside(file, dir)) &&
      !isWrittenByPackageManager(file, written),
  );

  const byFile = new Map<string, Item[]>();
  const patchFiles = new Set<string>();
  for (const item of items) {
    if (item.kind === "copied-code") continue;
    const inFile = byFile.get(item.file);
    if (inFile === undefined) byFile.set(item.file, [item]);
    else inFile.push(item);
    const patchFile = patchFileOf(item);
    if (patchFile !== undefined) patchFiles.add(patchFile);
  }

  const origin = await repo.originUrl();
  return {
    ownRepo: origin === undefined ? undefined : gitHubRepo(origin),
    lookedIn: new Set(lookedIn),
    items: byFile,
    patchFiles,
    requirementsFiles: (await pypiView(repo)).requirementsFiles,
  };
}

/** The patch file a patch points at, from the repo's root; undefined on an item of another kind. */
export function patchFileOf(item: Item): string | undefined {
  if (item.kind !== "patch") return undefined;
  const { patchFile } = (item.facts ?? {}) as { readonly patchFile?: unknown };
  return typeof patchFile === "string" ? patchFile : undefined;
}

function isFoundByCopyCommentAlone(item: Item): boolean {
  const { foundBy } = (item.facts ?? {}) as { readonly foundBy?: unknown };
  return Array.isArray(foundBy) && foundBy.length === 1 && foundBy[0] === "copy-comment";
}

/**
 * The names of a changelog: those Keep a Changelog gives (CHANGELOG, HISTORY, NEWS, RELEASES)
 * and those npm gives (CHANGES, CHANGELOG, HISTORY), in any case.
 */
const CHANGELOG = /^(?:changelog|changes|history|news|releases)(?:\.[^.]*)?$/i;

/** Whether a file is a changelog: a doc, a `.txt` or a file with no extension, named as one. */
function isChangelog(file: string): boolean {
  const name = baseName(file);
  return CHANGELOG.test(name) && (isDoc(name) || /\.txt$/i.test(name) || !name.includes("."));
}

/** A remote's URL on GitHub, over HTTPS or SSH, the latter also in its `git@host:path` form. */
const GITHUB_REMOTE =
  /^(?:https?:\/\/(?:[^@/]*@)?(?:www\.)?github\.com(?::\d+)?\/|ssh:\/\/(?:[^@/]*@)?(?:ssh\.)?github\.com(?::\d+)?\/|(?:[^@/:]+@)?github\.com:)\/*([^/]+)\/([^/]+?)(?:\.git)?\/*$/i;

function gitHubRepo(url: string): string | undefined {
  const match = GITHUB_REMOTE.exec(url);
  return match === null ? undefined : `${match[1]}/${match[2]}`.toLowerCase();
}
