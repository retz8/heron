# Task 1.2 — npm

The npm part of the scan: patches, overrides and caps, with pins by policy. Sub-task 1.2 of `_dev/TODO.md`, under `_dev/docs/spec/phase-1-scan.md`, plugged into the frame of `_dev/docs/spec/task-1.1-scan-frame.md`.

## Scope

- Patches in their four npm forms: patch-package's `patches/` files, pnpm's `patchedDependencies`, Yarn's `patch:` protocol and Bun's `patchedDependencies`.
- Overrides in npm's `overrides`, Yarn's `resolutions` without its `patch:` entries, pnpm's `overrides`, and Bun's `overrides` and `resolutions`.
- Version caps in npm manifests and catalogs, and the exact pin's exception when a manifest pins by policy.
- The facts of a patch.

## Locked decisions

### 1. Where a patch item lives

A patch item sits at its declaration where there is one: pnpm's or Bun's `patchedDependencies` entry, or Yarn's `patch:` value in `dependencies` or `resolutions`. patch-package has no declaration, so its item sits at the patch file. A patch is one item, never one at the declaration and another at the patch file.

### 2. A patch-package patch

A `.patch` file is a patch-package patch when it is named in patch-package's form (`<name>+<version>.patch`, with `@scope+name+version` for a scoped package, `a++b+version` for a nested one, and an optional `+dev`), sits in the `patches/` folder next to a `package.json` or in the folder a `--patch-dir` in that `package.json`'s scripts names, and that `package.json` names `patch-package` in its dependencies or in a script. A file in that folder not named in patch-package's form is skipped with no warning. A patch file a pnpm, Bun or Yarn declaration points at belongs to that declaration's item and is never a patch-package item.

### 3. The key of a patch

The key of a patch is the section plus the package name, with no version. Two patches of the same package in one file are told apart by the frame's numbering. A patch-package item's key is the package name, or the nested path for `a++b`.

### 4. The facts of a patch

- the form: patch-package, pnpm, Yarn or Bun
- the package: the name, with the parent path for patch-package's nested form
- the version as written, absent when none is written
- the patch file's path from the repo's root, as the declaration resolves it

There is no ecosystem and no dev marker.

### 5. A declared patch file that is not there

A declaration whose patch file is not a tracked file is still an item, with the path as written, and a warning that the patch file is not tracked.

### 6. The place of a patch-package item

A patch-package item's place is its whole file, from the first line to the last.

### 7. pnpm's settings in `pnpm-workspace.yaml`

pnpm's `overrides` and `patchedDependencies` are read both from the `pnpm` field of a `package.json` and from `pnpm-workspace.yaml`. Each entry is an item in the file it is written in.

### 8. Catalogs

An entry of pnpm's `catalog` and `catalogs` in `pnpm-workspace.yaml`, and of Bun's `workspaces.catalog` and `workspaces.catalogs` in `package.json`, is a cap item when its range is a cap. Bun's top-level `catalog` and `catalogs` are read as Bun reads them: when the `package.json` has `workspaces` with no catalog under it. It sits at the catalog entry, its form is a dependency, and its key is the section plus the package. A `catalog:` reference in a `package.json` is not an item.

### 9. Overrides and patches wherever written

Overrides and patch declarations are recorded in every `package.json` they are written in, whether or not it is the root of an install.

### 10. `node_modules`

A file with a `node_modules` directory anywhere in its path is not read as a manifest, a config file or a patch, with no warning.

### 11. Lockfiles

Lockfiles are not read for items.

### 12. Which dependency values are checked for caps

A registry range is checked against the cap rules, and so is the range inside an `npm:` alias; for an alias, the cap's package is the real package and its key is the dependency's own name. `workspace:`, `file:`, `link:`, `portal:`, git, GitHub and URL sources, `catalog:` references and dist-tags are never an item and never a warning. A Yarn `patch:` value is a patch item alone, not also a cap.

### 13. The repo's own packages

A dependency whose name is the `name` of a tracked `package.json` in the repo is not checked for caps and does not count toward the pin policy. An override or a patch of such a package is still an item.

### 14. The sections checked for caps

`dependencies`, `devDependencies`, `optionalDependencies` and `peerDependencies` are checked for caps. `engines`, `devEngines` and `packageManager` are not.

### 15. When a range is a cap

A range with an upper bound is a cap when it ends below where a caret on its own lower bound would end. A range with an upper bound and no lower bound is always a cap. A range with no upper bound is never a cap. Exact pins fall under decision 17. This is how decision 7 of the phase spec, a cap as a range narrower than the one the package manager writes by default, is read.

### 16. Unions

A union is a cap when the part that reaches highest is a cap: the part with the highest upper bound, a part with no upper bound reaching highest of all.

### 17. Every direct dependency is exact

The test that every direct dependency in a manifest is exact counts the entries of `dependencies`, `devDependencies` and `optionalDependencies` that decision 12 checks, leaving out `peerDependencies` and whatever decisions 12 and 13 leave unchecked. A catalog is its own manifest, counted over every entry of its `catalog` and `catalogs`. A manifest with no counted entry does not pin by policy. There is no minimum count.

### 18. The config says to save exact

A tracked config file that says to save exact covers every manifest in its own directory and below. The settings are:

- `.npmrc`: `save-exact=true`, or an empty `save-prefix`
- `pnpm-workspace.yaml`: `saveExact: true`, or an empty `savePrefix`
- `.yarnrc.yml`: `defaultSemverRangePrefix: ""`
- `.yarnrc`: `save-exact true`, or an empty `save-prefix`
- `bunfig.toml`: `exact = true` under `[install]`

A setting counts whichever package manager the repo uses. User-level and global config are not read. The setting names are checked against each tool's own documentation when this sub-task is built.

### 19. Overrides: the entries and the package

Every leaf with a string value is one override item, npm's `.` key included; an object that groups leaves is not an item. The forced package is the last name in the selector with its version or descriptor removed: the part after the last `>` for pnpm, the last name in the path for Yarn, the key above a `.` for npm. pnpm's `-` value is an override item.

### 20. `packageExtensions` and `peerDependencyRules`

pnpm's and Yarn's `packageExtensions` and pnpm's `peerDependencyRules` are not found by this sub-task.

### 21. How this sub-task is proved

By tests alone, on small git repos that the tests build.
