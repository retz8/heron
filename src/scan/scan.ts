import {
  type Commit,
  compareText,
  type HistoryQuery,
  lineCountOf,
  OpenCheckout,
} from "./checkout.js";
import { IdentityRegistry } from "./identity.js";
import {
  checkFoundItem,
  type FoundItem,
  type Item,
  isWrittenLink,
  type Place,
  type WrittenLink,
} from "./item.js";

/** What a finder sees of the checkout. */
export interface Repo {
  /** Every tracked regular file of the repo, as paths from its root, in order. */
  readonly files: readonly string[];
  isTracked(path: string): boolean;
  /**
   * Reads a tracked file, asked for by name. Gives undefined, with a warning, when the file is
   * not text or cannot be read; gives undefined, with no warning, when it is not tracked.
   */
  read(path: string): Promise<string | undefined>;
  /** Reads a tracked file when it is text. A file that is not text gives undefined, with no warning. */
  readIfText(path: string): Promise<string | undefined>;
  /** Whether a path is a directory that holds tracked files, at any depth; never the root. */
  isTrackedDirectory(path: string): boolean;
  /**
   * How many lines a tracked file has, text or not; undefined, with a warning, when it cannot be
   * read, and undefined, with no warning, when it is not tracked.
   */
  lineCount(path: string): Promise<number | undefined>;
  /** The commits of the checkout's history, newest first. */
  log(query?: HistoryQuery): Promise<Commit[]>;
  /** Whether the checkout's history is cut: a shallow clone. */
  isShallow(): Promise<boolean>;
  /** The URL of the checkout's `origin` remote; undefined when it has none. */
  originUrl(): Promise<string | undefined>;
}

/** What a finder sees while it finds the items of one file. */
export interface FileContext extends Repo {
  /** The file the finder is finding items in. */
  readonly file: string;
  /** Records a warning about this file, such as a part of it that could not be parsed. */
  warn(message: string): void;
}

/** The part that finds one kind of item in one ecosystem, run in the first stage. */
export interface Finder {
  readonly name: string;
  /** The files this finder finds items in, picked from the listing. */
  pick(repo: Repo): readonly string[] | Promise<readonly string[]>;
  /** The items in one picked file. */
  find(context: FileContext): readonly FoundItem[] | Promise<readonly FoundItem[]>;
}

/** What a whole-repo finder sees: the checkout, and a way to record a warning about any file. */
export interface RepoContext extends Repo {
  /** Records a warning about a file, or about no one file when `file` is null. */
  warn(file: string | null, message: string): void;
}

/** An item as a whole-repo finder returns it: it names its own file. */
export type LocatedItem = FoundItem & {
  /**
   * The tracked file the item is in, from the repo's root; for copied code, the copied unit, a
   * tracked file or a directory that holds tracked files.
   */
  readonly file: string;
};

/**
 * A finder run in the first stage over the whole repo at once, for a kind whose items are not
 * found one file at a time.
 */
export interface RepoFinder {
  readonly name: string;
  findInRepo(context: RepoContext): readonly LocatedItem[] | Promise<readonly LocatedItem[]>;
}

/** Links added to an item already found, named by its identity string. */
export interface AddedLinks {
  readonly to: string;
  readonly links: readonly WrittenLink[];
}

export interface SecondStageFound {
  readonly items?: readonly FoundItem[];
  readonly links?: readonly AddedLinks[];
}

/** A finder of the second stage, which runs with every item the first stage found. */
export interface SecondStageFinder {
  readonly name: string;
  pick(
    context: RepoContext,
    items: readonly Item[],
  ): readonly string[] | Promise<readonly string[]>;
  find(context: FileContext, items: readonly Item[]): SecondStageFound | Promise<SecondStageFound>;
}

export interface ScanOptions {
  /** The root of a git checkout. */
  readonly directory: string;
  readonly finders?: readonly (Finder | RepoFinder)[];
  readonly secondStage?: readonly SecondStageFinder[];
}

export interface ScanWarning {
  /** The file the warning is about, from the repo's root; null when it is about no one file. */
  readonly file: string | null;
  /** The finder that met the problem; null when the frame met it. */
  readonly finder: string | null;
  readonly message: string;
}

export interface Scanned {
  /** The commit the checkout is at; null in a repo with no commit yet. */
  readonly commit: string | null;
}

export interface ScanResult {
  readonly scanned: Scanned;
  /** Ordered by file and then by place. */
  readonly items: readonly Item[];
  /** Ordered by file. */
  readonly warnings: readonly ScanWarning[];
}

/** One found item, waiting for its identity. */
interface Pending {
  readonly found: FoundItem;
  readonly file: string;
  readonly finder: number;
  readonly seq: number;
}

/** Scans a checkout: every finder on the checkout alone, then the second stage on its items. */
export async function scan(options: ScanOptions): Promise<ScanResult> {
  const checkout = await OpenCheckout.open(options.directory);
  const warnings = new Warnings(checkout.root);
  const registry = new IdentityRegistry();
  let seq = 0;

  const firstFound: Pending[] = [];
  for (const [index, finder] of (options.finders ?? []).entries()) {
    if ("findInRepo" in finder) {
      const context = repoContext(checkout, warnings, finder.name);
      const found = await attempt(
        finder.name,
        null,
        warnings,
        () => finder.findInRepo(context),
        "failed on the repo",
      );
      for (const item of listOf(found, finder.name, null, warnings, "items")) {
        const file = located(item, checkout, finder.name, warnings);
        if (file === undefined) continue;
        const { file: _file, ...rest } = item;
        const accepted = accept(rest as FoundItem, finder.name, file, warnings, checkout);
        if (accepted !== undefined)
          firstFound.push({ found: accepted, file, finder: index, seq: seq++ });
      }
      continue;
    }
    const files = await pickFiles(finder.name, checkout, warnings, (repo) => finder.pick(repo));
    for (const file of files) {
      const context = fileContext(checkout, warnings, finder.name, file);
      const found = await attempt(finder.name, file, warnings, () => finder.find(context));
      for (const item of listOf(found, finder.name, file, warnings, "items")) {
        const accepted = accept(item, finder.name, file, warnings, checkout);
        if (accepted !== undefined)
          firstFound.push({ found: accepted, file, finder: index, seq: seq++ });
      }
    }
  }
  const items = assign(firstFound, registry);

  const frozen = deepFreeze(structuredClone(items));
  const secondFound: Pending[] = [];
  const addedLinks: { finder: string; file: string; added: AddedLinks }[] = [];
  for (const [index, finder] of (options.secondStage ?? []).entries()) {
    const files = await pickFiles(finder.name, checkout, warnings, (repo) =>
      finder.pick(repo, frozen),
    );
    for (const file of files) {
      const context = fileContext(checkout, warnings, finder.name, file);
      const found = await attempt(finder.name, file, warnings, () => finder.find(context, frozen));
      if (found === undefined) continue;
      for (const item of listOf(found.items, finder.name, file, warnings, "items")) {
        const accepted = accept(item, finder.name, file, warnings, checkout);
        if (accepted !== undefined)
          secondFound.push({ found: accepted, file, finder: index, seq: seq++ });
      }
      for (const added of listOf(found.links, finder.name, file, warnings, "added links")) {
        addedLinks.push({ finder: finder.name, file, added });
      }
    }
  }

  const byId = new Map(items.map((item) => [item.id, item]));
  for (const { finder, file, added } of addedLinks) {
    const target = byId.get(added.to);
    if (target === undefined) {
      warnings.add(file, finder, `links were added to an item that does not exist: ${added.to}`);
      continue;
    }
    for (const link of listOf(added.links, finder, file, warnings, "written links")) {
      if (!isWrittenLink(link)) {
        warnings.add(file, finder, `a malformed written link was added to ${added.to}`);
        continue;
      }
      const present = target.links.some((l) => l.link === link.link && l.comment === link.comment);
      if (!present) target.links.push({ link: link.link, comment: link.comment });
    }
  }

  const all = [...items, ...assign(secondFound, registry)].sort(compareItems);
  const scanned: Scanned = { commit: checkout.commit };
  return { scanned, items: all, warnings: warnings.sorted() };
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type Building = Item & { links: WrittenLink[] };

/** Gives found items their identities, numbering collisions in file order. */
function assign(pending: Pending[], registry: IdentityRegistry): Building[] {
  pending.sort(
    (a, b) =>
      compareText(a.file, b.file) ||
      startOf(a.found.place) - startOf(b.found.place) ||
      endOf(a.found.place) - endOf(b.found.place) ||
      compareText(a.found.kind, b.found.kind) ||
      compareText(a.found.key, b.found.key) ||
      a.finder - b.finder ||
      a.seq - b.seq,
  );
  return pending.map(({ found, file }) => {
    const { identity, id } = registry.claim({ kind: found.kind, file, key: found.key });
    const item: Mutable<Building> = {
      ...found,
      id,
      identity,
      file,
      links: (found.links ?? []).map(({ link, comment }) => ({ link, comment })),
    };
    return item as Building;
  });
}

function compareItems(a: Item, b: Item): number {
  return (
    compareText(a.file, b.file) ||
    startOf(a.place) - startOf(b.place) ||
    endOf(a.place) - endOf(b.place) ||
    compareText(a.id, b.id)
  );
}

/** A place's first line; an item with no place comes before every line of its file. */
const startOf = (place: Place | null) => place?.start ?? 0;
const endOf = (place: Place | null) => place?.end ?? 0;

/** The file a whole-repo finder's item names, or undefined, with a warning, when it names none. */
function located(
  item: LocatedItem,
  checkout: OpenCheckout,
  finder: string,
  warnings: Warnings,
): string | undefined {
  const file = (item as { file?: unknown } | null)?.file;
  if (typeof file === "string" && (checkout.isTracked(file) || checkout.isTrackedDirectory(file))) {
    return file;
  }
  const what = typeof file === "string" ? `names ${file}, which` : "names no file, so it";
  warnings.add(null, finder, `an item ${what} is not tracked; it is left out`);
  return undefined;
}

/** A finder's list, or an empty one, with a warning, when what it gave is not a list. */
function listOf<T>(
  value: readonly T[] | undefined,
  finder: string,
  file: string | null,
  warnings: Warnings,
  what: string,
): readonly T[] {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) return value;
  warnings.add(file, finder, `gave ${what} that are not a list; they are left out`);
  return [];
}

/** A well-formed copy of a found item, or undefined, with a warning, when it is malformed. */
function accept(
  item: FoundItem,
  finder: string,
  file: string,
  warnings: Warnings,
  checkout: OpenCheckout,
): FoundItem | undefined {
  let problem = checkFoundItem(item);
  if (problem === undefined) problem = checkPlacement(item, file, checkout);
  if (problem === undefined) {
    try {
      return structuredClone(item);
    } catch {
      problem = `the ${item.kind} item ${JSON.stringify(item.key)} has facts that are not plain data`;
    }
  }
  warnings.add(file, finder, `${problem}; it is left out`);
  return undefined;
}

/**
 * Why an item does not fit its file, or undefined when it does: only a copied-code item may sit at
 * a directory, and an item at a directory has no place, while an item in a file has one.
 */
function checkPlacement(item: FoundItem, file: string, checkout: OpenCheckout): string | undefined {
  const what = `the ${item.kind} item ${JSON.stringify(item.key)}`;
  if (checkout.isTracked(file)) {
    return item.place === null ? `${what} is in a file and has no place` : undefined;
  }
  if (item.kind !== "copied-code") return `${what} is at a directory, and only copied code may be`;
  return item.place === null ? undefined : `${what} is at a directory and has a place`;
}

/** The files a finder picked that it may find items in: the tracked ones. */
async function pickFiles(
  finder: string,
  checkout: OpenCheckout,
  warnings: Warnings,
  pick: (context: RepoContext) => readonly string[] | Promise<readonly string[]>,
): Promise<string[]> {
  const picked = await attempt(finder, null, warnings, () =>
    pick(repoContext(checkout, warnings, finder)),
  );
  const files = new Set<string>();
  for (const file of listOf(picked, finder, null, warnings, "picked files")) {
    if (checkout.isTracked(file)) files.add(file);
    else warnings.add(file, finder, "was picked but is not a tracked file");
  }
  return [...files].sort(compareText);
}

/** Runs a finder's step; a throw becomes a warning and the step gives nothing. */
async function attempt<T>(
  finder: string,
  file: string | null,
  warnings: Warnings,
  step: () => T | Promise<T>,
  what = file === null ? "failed while picking its files" : "failed on this file",
): Promise<T | undefined> {
  try {
    return await step();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    warnings.add(file, finder, `${what}: ${reason}`);
    return undefined;
  }
}

function repoView(checkout: OpenCheckout, warnings: Warnings, finder: string): Repo {
  return {
    files: checkout.files,
    isTracked: (path) => checkout.isTracked(path),
    read: async (path) => {
      const loaded = await checkout.load(path);
      if (loaded.state === "text") return loaded.text;
      if (loaded.state === "not-text") warnings.add(path, finder, "is not text");
      if (loaded.state === "unreadable") warnings.add(path, finder, loaded.message);
      return undefined;
    },
    readIfText: async (path) => {
      const loaded = await checkout.load(path);
      if (loaded.state === "text") return loaded.text;
      if (loaded.state === "unreadable") warnings.add(path, finder, loaded.message);
      return undefined;
    },
    isTrackedDirectory: (path) => checkout.isTrackedDirectory(path),
    lineCount: async (path) => {
      const loaded = await checkout.load(path);
      if (loaded.state === "text") return lineCountOf(loaded.text);
      if (loaded.state === "not-text") return loaded.lines;
      if (loaded.state === "unreadable") warnings.add(path, finder, loaded.message);
      return undefined;
    },
    log: (query) => checkout.log(query),
    isShallow: () => checkout.isShallow(),
    originUrl: () => checkout.originUrl(),
  };
}

/** What a finder sees of a checkout, for a reader outside a scan: its warnings are dropped. */
export function repoOf(checkout: OpenCheckout): Repo {
  return repoView(checkout, new Warnings(checkout.root), "");
}

function repoContext(checkout: OpenCheckout, warnings: Warnings, finder: string): RepoContext {
  return {
    ...repoView(checkout, warnings, finder),
    warn: (file, message) => warnings.add(file, finder, message),
  };
}

function fileContext(
  checkout: OpenCheckout,
  warnings: Warnings,
  finder: string,
  file: string,
): FileContext {
  return {
    ...repoView(checkout, warnings, finder),
    file,
    warn: (message) => warnings.add(file, finder, message),
  };
}

class Warnings {
  readonly #entries = new Map<string, ScanWarning>();

  constructor(readonly root: string) {}

  add(file: string | null, finder: string | null, message: string): void {
    // A message must not carry where the checkout sits on disk: the same checkout gives the
    // same output wherever it is.
    const clean = message.replaceAll(`${this.root}/`, "").replaceAll(this.root, ".");
    const warning: ScanWarning = { file, finder, message: clean };
    this.#entries.set(JSON.stringify([file, finder, clean]), warning);
  }

  sorted(): ScanWarning[] {
    return [...this.#entries.values()].sort(
      (a, b) =>
        compareText(a.file ?? "", b.file ?? "") ||
        compareText(a.finder ?? "", b.finder ?? "") ||
        compareText(a.message, b.message),
    );
  }
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}
