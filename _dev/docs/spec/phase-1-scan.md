# Phase 1 — Scan

The scan as it stands in the product: the five kinds of item, npm and PyPI, read-only on any repo. Phase 1 of `_dev/TODO.md`; roadmap step 1 of `SPEC.md`.

## Scope

- The scan: what it reads and what it finds of each of the five kinds, on npm and PyPI.

## Locked decisions

### 1. The scan reads a checkout

The scan reads a checkout from its root, at whatever is checked out.

### 2. The scan's result as data

The scan puts out its result as data, in a machine-readable form, which the rest of Heron reads.

### 3. The files the scan reads

The scan reads every file git tracks, at every depth. Ignored and untracked files are not read. Every tracked manifest is scanned, and each item records the manifest it is in.

### 4. Python manifests

On PyPI the scan reads `pyproject.toml` (PEP 621 dependencies, PEP 735 dependency groups, and the Poetry, PDM and uv tables), requirements files and those they pull in with `-r` or `-c`, `setup.cfg`, `Pipfile`, and `setup.py` where `install_requires` is a literal, read from its syntax tree; where it is not a literal, nothing is recorded. Lockfiles are not read for items.

### 5. Patches

A patch is found in four npm forms: patch-package's `patches/` files, pnpm's `patchedDependencies`, Yarn's `patch:` protocol, and Bun's `patchedDependencies`. There is no PyPI patch form; a Python project's patching shows as copied code or a workaround.

### 6. Overrides

An override is found in npm's `overrides`, Yarn's `resolutions` without its `patch:` entries, pnpm's `overrides`, Bun's `overrides` and `resolutions`, uv's `override-dependencies` and PDM's resolution overrides. Each entry is one item.

### 7. Version caps

A cap is a range narrower than the one the package manager writes by default. On npm: a tilde, an x-range below the major, an explicit `<` or `<=`, a hyphen range ending below the next major, or an exact pin. On PyPI: any upper bound, and a Poetry range narrower than its caret. A caret is never a cap.

### 8. Exact pins and constraints

An exact pin is a cap unless its manifest pins by policy: every direct dependency in it is exact, or the project's config says to save exact. Constraints, uv's `constraint-dependencies` and a pip constraints file pulled in with `-c`, follow the same cap rule, pins included.

### 9. Hold-backs in Renovate and Dependabot config

An entry in Renovate or Dependabot config that holds back versions of packages it names, by name or by name pattern, is one cap item for each package it names. An entry matching every package is not. Presets extended from elsewhere are not fetched. A hold-back written in two places is two items, each at its own place.

### 10. Copied code

Copied code is found in a vendoring tool's manifest, in git subtree trailers read from the history, in a comment saying the file is copied, vendored, adapted, ported, taken or borrowed from a link, and in a conventional vendor directory name. Each copied unit, one subdirectory or one file, is one item. A copy with no written origin is handled by reading. A vendor directory written by another ecosystem's package manager is not counted. Git submodules are not copies.

### 11. Workarounds

A workaround is any link to an issue or pull request in another GitHub repository, as a URL or `owner/repo#123`, in a comment or a doc in the repo, changelogs left out. Wait words are not required. A comment that begins with `workaround for` is a workaround too, with a link or without one. Workarounds are not looked for inside a copied unit, except in a file found only by its copy comment. False candidates are dropped by reading.

### 12. A link at an item's own place belongs to that item

A link, and the comment text it sits in, found at an item's own place belongs to that item as a written fact: on the same line, in the comment block directly above the entry, in a patch file's header, or in a Renovate rule's `description`. It is not a separate workaround item. Neither is a `workaround for` comment at an item's own place, with a link or without one. For copied code, the copy comment's link is the origin. How a written link enters the record is Phase 4's.

### 13. An item's identity

Each item in the machine-readable output carries an identity built from its kind, its file and its key within that file: the package name, the override selector or, for a workaround, the linked issue or pull request as `owner/repo#123`; for copied code, whose file is the copied unit itself, a fixed word; for a `workaround for` comment with no link to an issue or pull request in another GitHub repository, the text after `workaround for`.
