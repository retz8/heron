# Phase 1 — Scan and preview

The scan and the preview command as they stand in the product: the five kinds of item, npm and PyPI, read-only on any repo. Phase 1 of `_dev/TODO.md`; roadmap step 1 of `SPEC.md`.

## Scope

- The scan: what it reads and what it finds of each of the five kinds, on npm and PyPI.
- The preview command: what it is pointed at, what its report shows, its machine-readable output, and how it ends.
- The corpus and the first part of the measuring tool, measuring the scan.
- The npm package name, chosen and held.

## Locked decisions

### 1. The preview offers the install pull request

The preview shows its report, then offers the install pull request. The pull request opens only when the person accepts and can write to the repo; otherwise the preview ends with the report. The install pull request's contents are Phase 7's.

### 2. What the preview is pointed at

The preview takes either a local directory, the current one by default, or a GitHub repo, which it fetches into a temporary checkout. The scan always reads a checkout: a fetched repo at its default branch, a local one at whatever is checked out.

### 3. A GitHub token from the environment

The preview uses a GitHub token from the environment when one is set, which lets it fetch and check private repos and gives it the higher API limits. Without one it works on public repos and says when it hits a limit. Heron has no login of its own.

### 4. What the report shows

The report shows each item's scan facts and its mechanical state. The mechanical state is added to the same report in Phase 2. The preview does no reading; reading is what installing adds.

### 5. Workaround candidates listed apart

Workaround items are listed apart from the other kinds, as candidates that reading confirms. Their mechanical state is shown.

### 6. A machine-readable output

Besides the report for a person, the preview puts out a machine-readable form of the same result, as part of the command's surface. The measuring tool reads it.

### 7. The files the scan reads

The scan reads every file git tracks, at every depth. Ignored and untracked files are not read. Every tracked manifest is scanned, and each item records the manifest it is in.

### 8. Python manifests

On PyPI the scan reads `pyproject.toml` (PEP 621 dependencies, PEP 735 dependency groups, and the Poetry, PDM and uv tables), requirements files and those they pull in with `-r` or `-c`, `setup.cfg`, `Pipfile`, and `setup.py` where `install_requires` is a literal, read from its syntax tree; where it is not a literal, nothing is recorded. Lockfiles are not read for items.

### 9. Patches

A patch is found in four npm forms: patch-package's `patches/` files, pnpm's `patchedDependencies`, Yarn's `patch:` protocol, and Bun's `patchedDependencies`. There is no PyPI patch form; a Python project's patching shows as copied code or a workaround.

### 10. Overrides

An override is found in npm's `overrides`, Yarn's `resolutions` without its `patch:` entries, pnpm's `overrides`, Bun's `overrides` and `resolutions`, uv's `override-dependencies` and PDM's resolution overrides. Each entry is one item.

### 11. Version caps

A cap is a range narrower than the one the package manager writes by default. On npm: a tilde, an x-range below the major, an explicit `<` or `<=`, a hyphen range ending below the next major, or an exact pin. On PyPI: any upper bound, and a Poetry range narrower than its caret. A caret is never a cap.

### 12. Exact pins and constraints

An exact pin is a cap unless its manifest pins by policy: every direct dependency in it is exact, or the project's config says to save exact. Constraints, uv's `constraint-dependencies` and a pip constraints file pulled in with `-c`, follow the same cap rule, pins included.

### 13. Hold-backs in Renovate and Dependabot config

An entry in Renovate or Dependabot config that holds back versions of packages it names, by name or by name pattern, is a cap item. An entry matching every package is not. Presets extended from elsewhere are not fetched. A hold-back written in two places is two items, each at its own place.

### 14. Copied code

Copied code is found in a vendoring tool's manifest, in git subtree trailers read from the history, in a comment saying the file is copied, vendored, adapted or ported from a link, and in a conventional vendor directory name. Each copied unit, one subdirectory or one file, is one item. A copy with no written origin is handled by reading. A vendor directory written by another ecosystem's package manager is not counted. Git submodules are not copies.

### 15. Workarounds

A workaround is any link to an issue or pull request in another GitHub repository, as a URL or `owner/repo#123`, in a comment or a doc in the repo. Wait words are not required. False candidates are dropped by reading.

### 16. A link at an item's own place belongs to that item

A link, and the comment text it sits in, found at an item's own place belongs to that item as a written fact: on the same line, in the comment block directly above the entry, in a patch file's header, or in a Renovate rule's `description`. It is not a separate workaround item. For copied code, the copy comment's link is the origin. How a written link enters the record is Phase 4's.

### 17. An item's identity

Each item in the machine-readable output carries an identity built from its kind, its file and its key within that file: the package name, the override selector, the rule or the link.

### 18. The scan is measured

Phase 1 builds a corpus of public repositories that are not ours, each with its items listed by hand, and the first part of the measuring tool, which compares the scan's machine-readable output with those lists and reports what was found, missed and false. Phase 2 adds the states to the same corpus. How the corpus repos are chosen is the corpus sub-task's own.

### 19. The npm name is held

Phase 1 chooses the npm package name and publishes a placeholder under it. No working release goes out. Choosing the name is its sub-task's own.

## Open items

- How an item is known as the same item when its name changes, taken up in Phase 4.
- The pass marks for the measured proofs.
