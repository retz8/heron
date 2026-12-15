# Task 1.5 — Copied code

The copied-code part of the scan: the copies found by a vendoring tool's manifest, by git subtree trailers, by a copy comment and by a conventional vendor directory name, each copied unit one item. Sub-task 1.5 of `_dev/TODO.md`, under `_dev/docs/spec/phase-1-scan.md`, plugged into the frame of `_dev/docs/spec/task-1.1-scan-frame.md`.

## Scope

- The copied-code item: where it sits, its place, its key and its facts.
- The four signals: which subtree commits, which comment lines, which directory names and which manifests make a copied unit.
- What is not counted: a package manager's vendor directory, and a signal inside a copied unit.

## Locked decisions

### 1. Where a copied-code item sits

A copied-code item sits at the unit. Its file is the copied file or the copied directory, whichever signal found it. Where the origin is written, a manifest entry, a comment or a subtree commit, is a fact on the item and not its home. Signals that point at the same path are one unit and one item.

### 2. The place

A copied file's place is the whole file, from the first line to the last. A copied directory has no place.

### 3. The key

The key of every copied-code item is the fixed word `copy`.

### 4. The outermost unit only

Nothing inside a copied unit is a copied-code item, and a signal inside a unit adds nothing to the outer item: a file with a copy comment inside a copied directory, a vendor directory name inside a copied directory, a subtree whose directory is deeper than the unit that holds it.

A unit found only by its vendor directory name is not a unit when a unit that git-subrepo, vendir or pypa `vendoring` names sits inside it. What is inside it is then read as if it were not a unit.

### 5. The repo's root

The repo's root is never a unit. A manifest entry or a `.gitrepo` that names it gives no item and no warning.

### 6. Items of other kinds inside a copied unit

Every other finder keeps finding inside a copied unit, except that workarounds are looked for only in a file found by its copy comment alone.

### 7. Subtree commits

Any commit with a `git-subtree-dir` trailer makes its directory a copied unit when the directory still holds tracked files. The facts carry the `git-subtree-split` of the newest such commit as written, and its `git-subtree-mainline` when that commit has one. Newest is first in `git log` order from the checked-out commit. Nothing is said about which side is the original.

### 8. A shallow checkout

On a shallow checkout the scan reads the history that is there, and adds one warning, about no one file, that the history is cut and a copy recorded only in a subtree commit may be missing.

### 9. A copy line

A copy comment is told by the shape of the line, in any tracked text file: a line counts when its text, read past the leading whitespace and punctuation, begins with the opening words. There is no table of languages.

### 10. The opening words

The opening words are `copied from`, `vendored from`, `adapted from`, `ported from`, `taken from` and `borrowed from`, with case ignored.

### 11. The link

The link is any `http` or `https` URL, on any host, carried as written. It sits on the copy line, or on the next line when the copy line has none; every link on the line used is an origin. Opening words with no link give no item.

### 12. More than one copy line in a file

Any copy line makes the file one copied-code item. Each copy line's link is one origin of that item, listed in file order, each with the lines it is written on.

### 13. Vendor directory names

A conventional vendor directory is a directory named, with case ignored:

- at any depth: `vendor`, `vendors`, `vendored`, `_vendor`, `_vendored`, `extern`, `external`, `externals`, and `third_party`, `third-party` and `thirdparty` with `third` or `3rd`
- at the repo's root only: `deps` and `dependencies`

### 14. A unit inside a vendor directory

Every direct child of a vendor directory that git tracks, a directory or a file, is one unit, except: `__init__.py`; a file whose name starts with `README`, `LICENSE`, `LICENCE`, `COPYING` or `NOTICE`; a file whose name starts with a dot; and a `*.dist-info` directory. A namespace level is one unit.

### 15. A package manager's vendor directory

A vendor directory written by a package manager is told by a marker, a tracked file in the stated position:

- Go modules: `modules.txt` inside it
- govendor: `vendor.json` inside it
- dep and glide: `Gopkg.lock` or `glide.lock` beside it
- Composer: `autoload.php` inside it
- cargo vendor: `.cargo-checksum.json` inside each crate's directory
- Bundler: only the `bundle` and `cache` children of `vendor/`
- Deno: `"vendor": true` in the `deno.json` beside it
- jsonnet-bundler: `jsonnetfile.json` beside it
- Bazel's vendor mode: `VENDOR.bazel` inside it

Nothing inside such a directory is a copied-code item, by any signal. A tracked `node_modules` is treated the same way.

### 16. The manifests read

The scan reads three vendoring tools' manifests: git-subrepo's, vendir's and pypa `vendoring`'s.

### 17. git-subrepo

Every tracked `.gitrepo` at any depth is read as written. The unit is the directory the file sits in. The item carries one origin: `remote`, `branch` and `commit` as written, with the file's lines as where it is written. `parent` is not carried. A `.gitrepo` that does not parse, or has no `[subrepo]` section, is a warning and gives no item. The file's form is checked against git-subrepo's own documentation when this sub-task is built.

### 18. vendir

Every tracked `vendir.yml` at any depth is read, its paths resolved from its own directory. The unit is the directory's `path` joined with the content's `path`. The origin is the source as written, whichever kind it is, plus the commit from the `vendir.lock.yml` beside the manifest when one is tracked. An entry whose content comes from the repo itself or is written inline gives no item. An entry that names no source gives an item with no origin. The list of source kinds is fixed against vendir's own spec when this sub-task is built.

### 19. pypa `vendoring`

`[tool.vendoring]` of a tracked `pyproject.toml` is read. The direct children of its `destination` are units by decision 14, whatever the destination is called, and the requirements file is not a unit. A line of the requirements file is the origin of the child whose directory name, or file name without its extension, equals the package's name once both are normalized as sub-task 1.3 normalizes names. A child with no matching line has no origin, and a line with no matching child attaches to nothing. `patches-dir` is not read.

### 20. A destination that is not tracked

A manifest entry whose destination holds no tracked file gives no item and no warning.

### 21. The facts of copied code

- what the unit is: a directory or a file
- how it was found: every signal that points at the unit, among the vendor directory name, a subtree commit, a copy comment, git-subrepo, vendir and pypa `vendoring`
- its origins, none or more; a unit found only by its directory name has none

Each origin carries:

- which signal wrote it
- the original's place as written: the link of a copy comment, git-subrepo's `remote` and `branch`, vendir's source with its kind and `ref`, or the PyPI package name for pypa `vendoring`; absent for a subtree
- the commit or version as written, where one is written on its own: the subtree's split commit, and its mainline commit when present, git-subrepo's `commit`, vendir's locked commit, or the `vendoring` version
- where it is written: a file and its lines, or for a subtree the commit that holds the trailers

A link is carried as written and not taken apart. When signals name different origins for one unit, all are listed and none is chosen. There is no ecosystem.

### 22. Written links

This sub-task attaches no written link. A copy line's link goes into the item's origins and nowhere else.

### 23. Traces this sub-task does not read

`linguist-vendored` in `.gitattributes`, git-vendor's commit trailers, Copybara's `GitOrigin-RevId` label, and cruft's and copier's template files are not read. Neither are `README.chromium`, `METADATA`, `moz.yaml`, peru's, braid's and python-vendorize's manifests and `cgmanifest.json`.

### 24. How this sub-task is proved

By tests alone, on small git repos that the tests build. A subtree's history is made by writing commits with the trailers in their messages, and a shallow checkout by cloning a test repo with a cut history.

## Open items

- A copied directory has no origin a person can write by hand. Phase 2, which owns the trace Heron proposes, decides the form, and the scan is widened to find it then.
