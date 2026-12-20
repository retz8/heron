import { compareText } from "../checkout.js";
import type { JsonValue } from "../item.js";
import { baseName, dirName, isInside } from "../paths.js";
import type { LocatedItem, RepoContext, RepoFinder } from "../scan.js";
import { copyLines } from "./comments.js";
import { type CopiedCodeFacts, type CopyOrigin, type CopySignal, SIGNALS } from "./facts.js";
import { isReadme } from "./readme.js";
import { readGitrepo } from "./subrepo.js";
import { subtrees } from "./subtree.js";
import { vendirContents } from "./vendir.js";
import {
  childUnits,
  directoriesOf,
  isVendorDirectory,
  isWrittenByPackageManager,
  packageManagerDirectories,
} from "./vendor-directories.js";
import { vendoredChildren } from "./vendoring.js";

export type {
  CopiedCodeFacts,
  CopyOrigin,
  CopySignal,
  WrittenInCommit,
  WrittenInFile,
} from "./facts.js";

/** The signals of a vendoring tool's manifest. */
const MANIFESTS: readonly CopySignal[] = ["git-subrepo", "vendir", "vendoring"];

/** The key of every copied-code item. */
const KEY = "copy";

/** How many files are read at once while looking for copy lines. */
const BATCH = 64;

/** One copied unit, as the signals that point at it found it. */
interface Unit {
  readonly path: string;
  readonly unit: "directory" | "file";
  readonly signals: Set<CopySignal>;
  readonly origins: CopyOrigin[];
}

/**
 * Copied code: the units a vendor directory's name, a subtree commit, a copy comment,
 * git-subrepo, vendir, pypa `vendoring` or a README at a directory's top points at, each the
 * outermost one, one item.
 */
export const copiedCodeFinder: RepoFinder = {
  name: "copied-code",
  findInRepo: async (context) => {
    const directories = directoriesOf(context.files);
    const written = await packageManagerDirectories(context, directories);
    const units = new Units(context, written);

    for (const dir of directories) {
      if (!isVendorDirectory(dir)) continue;
      for (const child of childUnits(context, dir)) {
        units.add(child.path, child.unit, "vendor-directory-name");
      }
    }
    for (const { dir, origin } of await subtrees(context)) {
      units.add(dir, "directory", "git-subtree", origin);
    }
    for (const file of manifests(context, ".gitrepo", written)) {
      const dir = dirName(file);
      if (dir === "") continue;
      const text = await context.read(file);
      if (text === undefined) continue;
      const read = readGitrepo(file, text);
      if ("error" in read) context.warn(file, read.error);
      else units.add(dir, "directory", "git-subrepo", read.origin);
    }
    for (const file of manifests(context, "vendir.yml", written)) {
      for (const { dir, origin } of await vendirContents(context, file)) {
        if (context.isTrackedDirectory(dir)) units.add(dir, "directory", "vendir", origin);
      }
    }
    for (const file of manifests(context, "pyproject.toml", written)) {
      const vendored = await vendoredChildren(context, file);
      if (vendored.requirements !== undefined) units.exclude(vendored.requirements);
      for (const child of vendored.children) {
        units.add(child.path, child.unit, "vendoring", child.origin);
      }
    }

    // A copy line in a README gives its directory's origin, and the README is not a copied
    // file; at the repo's root it gives nothing.
    const readmes = context.files.filter(
      (file) => isReadme(file) && !isWrittenByPackageManager(file, written),
    );
    await readCopyLines(context, readmes, (file, text) => {
      const dir = dirName(file);
      if (dir === "") return;
      const origins = copyLines(file, text, "readme");
      if (origins.length === 0) return;
      units.add(dir, "directory", "readme");
      for (const origin of origins) units.add(dir, "directory", "readme", origin);
    });

    // A copy line inside a unit adds nothing, so only the files outside every unit, and the
    // units that are files, are read for one.
    const outer = units.directories();
    const candidates = context.files.filter(
      (file) =>
        !isReadme(file) &&
        !isWrittenByPackageManager(file, written) &&
        !outer.some((dir) => isInside(file, dir)),
    );
    await readCopyLines(context, candidates, (file, text) => {
      const origins = copyLines(file, text);
      if (origins.length === 0) return;
      units.add(file, "file", "copy-comment");
      for (const origin of origins) units.add(file, "file", "copy-comment", origin);
    });

    return units.items();
  },
};

/** Reads each text file of a list, a batch at a time, in order. */
async function readCopyLines(
  context: RepoContext,
  files: readonly string[],
  read: (file: string, text: string) => void,
): Promise<void> {
  for (let i = 0; i < files.length; i += BATCH) {
    const batch = files.slice(i, i + BATCH);
    const texts = await Promise.all(batch.map((file) => context.readIfText(file)));
    for (const [index, file] of batch.entries()) {
      const text = texts[index];
      if (text !== undefined) read(file, text);
    }
  }
}

/** The tracked files of one name outside a package manager's directory. */
function manifests(context: RepoContext, name: string, written: readonly string[]): string[] {
  return context.files.filter(
    (file) => baseName(file) === name && !isWrittenByPackageManager(file, written),
  );
}

/** The units found so far, by path; a unit found by two signals is one unit. */
class Units {
  readonly #byPath = new Map<string, Unit>();
  /** Paths that are never a unit, such as pypa `vendoring`'s requirements file. */
  readonly #excluded = new Set<string>();

  constructor(
    readonly context: RepoContext,
    readonly written: readonly string[],
  ) {}

  add(path: string, unit: Unit["unit"], signal: CopySignal, origin?: CopyOrigin): void {
    if (path === "" || isWrittenByPackageManager(path, this.written)) return;
    let found = this.#byPath.get(path);
    if (found === undefined) {
      found = { path, unit, signals: new Set(), origins: [] };
      this.#byPath.set(path, found);
    }
    found.signals.add(signal);
    if (origin !== undefined) found.origins.push(origin);
  }

  /** Makes a path never a unit, whatever signal points at it. */
  exclude(path: string): void {
    this.#excluded.add(path);
  }

  /**
   * The units that stand: none that is never a unit, and none found only by its vendor directory
   * name that holds a unit a manifest names.
   */
  #standing(): Unit[] {
    const all = [...this.#byPath.values()].filter((unit) => !this.#excluded.has(unit.path));
    const named = all
      .filter((unit) => MANIFESTS.some((signal) => unit.signals.has(signal)))
      .map((unit) => unit.path);
    return all.filter(
      (unit) =>
        !(
          unit.signals.size === 1 &&
          unit.signals.has("vendor-directory-name") &&
          named.some((path) => isInside(path, unit.path))
        ),
    );
  }

  /** The standing units that are directories, outermost or not. */
  directories(): string[] {
    return this.#standing()
      .filter((unit) => unit.unit === "directory")
      .map((unit) => unit.path);
  }

  /** One item for each outermost standing unit. */
  async items(): Promise<LocatedItem[]> {
    const outer = this.directories();
    const items: LocatedItem[] = [];
    const units = this.#standing().sort((a, b) => compareText(a.path, b.path));
    for (const unit of units) {
      if (outer.some((dir) => isInside(unit.path, dir))) continue;
      const place =
        unit.unit === "directory"
          ? null
          : { start: 1, end: (await this.context.lineCount(unit.path)) ?? 1 };
      const order = (signal: CopySignal) => SIGNALS.indexOf(signal);
      const facts: CopiedCodeFacts = {
        unit: unit.unit,
        foundBy: [...unit.signals].sort((a, b) => order(a) - order(b)),
        origins: unit.origins
          .map((origin, index) => ({ origin, index }))
          .sort((a, b) => order(a.origin.signal) - order(b.origin.signal) || a.index - b.index)
          .map(({ origin }) => origin),
      };
      items.push({ kind: "copied-code", file: unit.path, key: KEY, place, facts: toJson(facts) });
    }
    return items;
  }
}

/** The facts as the plain data the frame carries. */
function toJson(facts: CopiedCodeFacts): JsonValue {
  return JSON.parse(JSON.stringify(facts)) as JsonValue;
}
