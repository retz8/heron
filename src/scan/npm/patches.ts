import { entryKey, type FoundItem } from "../item.js";
import type { Finder } from "../scan.js";
import { baseName } from "./files.js";
import { declaredPatches, type PatchPackageName } from "./patch-forms.js";
import { npmFiles, npmView, PACKAGE_JSON, PNPM_WORKSPACE, parsedFor } from "./view.js";

/** The facts of a patch. */
export type PatchFacts = {
  readonly form: "patch-package" | "pnpm" | "yarn" | "bun";
  /** The package the patch is for. */
  readonly package: string;
  /** The packages above it, for patch-package's nested form; empty otherwise. */
  readonly parents: readonly string[];
  /** The version the patch is for, as written; null when none is written. */
  readonly version: string | null;
  /** The patch file, from the repo's root; as written when it resolves outside the repo. */
  readonly patchFile: string;
};

/** Patches: patch-package's files, pnpm's and Bun's `patchedDependencies`, and Yarn's `patch:`. */
export const npmPatchFinder: Finder = {
  name: "npm-patches",
  pick: async (repo) => {
    const view = await npmView(repo);
    return [
      ...npmFiles(repo, PACKAGE_JSON),
      ...npmFiles(repo, PNPM_WORKSPACE),
      ...view.patchPackage.keys(),
    ];
  },
  find: async (context) => {
    const name = baseName(context.file);
    if (name !== PACKAGE_JSON && name !== PNPM_WORKSPACE) {
      const read = (await npmView(context)).patchPackage.get(context.file);
      return patchPackageItem(context.file, read, await context.read(context.file));
    }
    const tree = await parsedFor(context);
    if (tree === undefined) return [];
    const items: FoundItem[] = [];
    for (const declared of declaredPatches(context.file, tree, context)) {
      const tracked = declared.patchFile !== undefined && context.isTracked(declared.patchFile);
      if (!tracked) {
        context.warn(
          `the patch file ${JSON.stringify(declared.written)} of ${declared.package} is not a tracked file`,
        );
      }
      const facts: PatchFacts = {
        form: declared.form,
        package: declared.package,
        parents: [],
        version: declared.version ?? null,
        patchFile: declared.patchFile ?? declared.written,
      };
      items.push({
        kind: "patch",
        key: entryKey(declared.section, declared.package),
        place: declared.entry.place,
        facts,
      });
    }
    return items;
  },
};

function patchPackageItem(
  file: string,
  read: PatchPackageName | undefined,
  text: string | undefined,
): FoundItem[] {
  if (read === undefined || text === undefined) return [];
  const lines = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  const facts: PatchFacts = {
    form: "patch-package",
    package: read.package,
    parents: read.parents,
    version: read.version,
    patchFile: file,
  };
  return [
    {
      kind: "patch",
      key: entryKey(undefined, [...read.parents, read.package]),
      place: { start: 1, end: Math.max(lines, 1) },
      facts,
    },
  ];
}
