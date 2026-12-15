# Task 1.1 — The scan's frame

The frame every other part of the scan plugs into: the tracked files of a checkout read, the item and its identity, and the machine-readable output. Sub-task 1.1 of `_dev/TODO.md`, under `_dev/docs/spec/phase-1-scan.md`.

## Scope

- The package itself, created at the repo's root.
- The scan as a function from a checkout to a result, and the seam a finder plugs into.
- The item: what every item carries, the facts of an override and of a version cap, and the identity.
- The rendering of the result as the machine-readable output.
- How the checkout is read: what is listed, what is read, and what happens when part of the scan fails.

## Locked decisions

### 1. The finder chooses its files

A finder is the part that finds one kind of item in one ecosystem. The frame lists the tracked files once, and owns the listing, the reading and the access to git history. It hands every finder the whole listing and a way to read any file in it. A finder picks what it needs and returns items.

### 2. Two fixed stages

First, every finder runs on the checkout alone, with no view of what the others found. Then a second stage runs with the checkout and the full list of items so far. The second stage may add items and may add written links to existing items. It may not remove an item or change its identity.

### 3. What every item carries

Every item, whatever its kind, carries:

- its kind, one of the five
- its file, the tracked file it is in, as a path from the repo's root; for copied code, the copied unit itself, a tracked file or a directory that holds tracked files
- its key, what tells it apart within that file
- its place, the line span of the entry in that file
- its written links, the links found at the item's own place, with the comment text they sit in; the link is absent for a `workaround for` comment that has none

Place is required on every item except a copied-code item whose file is a directory, which has none. The package and its ecosystem are not among these; they sit in the kind's own facts.

### 4. Who fixes a kind's own facts

This sub-task fixes the facts of the override and of the version cap, the kinds more than one sub-task produces. The facts of the patch, of copied code and of the workaround are fixed by the sub-task that owns each. The machine-readable output carries the facts of those three kinds without the frame knowing their shape.

### 5. The facts of a version cap

- the ecosystem, npm or PyPI, which may be absent on a Renovate rule
- the package, a name or a name pattern, with which of the two it is
- the range as written, absent on an update-bot rule that writes none
- the form: a dependency, a constraint or an update-bot rule
- on an update-bot rule: which bot it belongs to, the ignored versions as written, and the update types held back as written

The range is not interpreted. Which rule made the entry a cap is not recorded.

### 6. The facts of an override

- the ecosystem, npm or PyPI
- the package that is forced, taken out of the selector
- the selector as written, parents included; for npm's nested form, the path of keys down to the entry
- the value as written

The parent chain is not parsed out.

### 7. What an identity guarantees

An identity is unique within one scan, the same on every scan of the same checkout, and unmoved by unrelated edits. A key is never a line number or an array index.

### 8. Colliding identities

When two items would share an identity, the frame keeps both and numbers the later ones in file order. The frame does the numbering, not the finder.

### 9. The key of a cap and of an override

The key of a cap and of an override is the section of the file the entry sits in plus the entry. A flat requirements file has no section, so its key is the package alone. The key of a Renovate or Dependabot rule is left to sub-task 1.4, bound by the guarantees of decision 7.

### 10. The machine-readable output

The output is one JSON document with four parts:

- a format version
- what was scanned: the commit the checkout is at; where the checkout sits on disk is left out
- the items, in one list, ordered by file and then by place, each carrying its identity as its three parts and as one string the frame builds; workaround candidates are in the same list with their kind
- the warnings: what the scan could not read or parse, each with its file, or with none when it is about no one file

It carries no timestamp, no duration and no version of Heron. The same checkout gives the same bytes on every scan.

### 11. The working tree is what is read

The list of files comes from git, and the content comes from the working tree. A tracked file deleted on disk is not read, and is not a warning.

### 12. A directory that is not the root of a checkout

A directory that is not in a git repo is refused, with a message that the scan reads what git tracks. A directory inside a repo that is not its root is refused: the scan reads the whole repo, from its root.

### 13. Paths

Paths are written with forward slashes from the repo's root, on every operating system.

### 14. Submodules and symlinks

Submodules are not entered. Symlinks are not followed, and a symlink is not read as a file.

### 15. The frame runs git

The frame runs the installed `git` program for the list of tracked files and for the history. Where git is missing, the scan refuses and says so.

### 16. When part of the scan fails

The scan always finishes and never hides a failure.

- A file a finder cannot parse becomes a warning naming the file and what failed.
- A file that is not text is skipped with no warning when no finder asked for it by name, and becomes a warning when one did.
- A finder that throws is caught by the frame. Its failure becomes a warning, the items of the other finders are kept, and nothing from the failed finder is reported for the file it failed on.

### 17. Where this sub-task stops

This sub-task owns the scan as a function from a checkout to a result, and the rendering of that result as JSON. It ships no command.

### 18. How this sub-task is proved

By tests alone: made-up finders run over small git repos that the tests build.

### 19. The lowest Node version

The lowest Node version Heron supports is 22. The floor follows the Node.js release schedule: a version is dropped when it reaches end of life.

### 20. The package

The repo's root is the package. Heron's own repo uses npm.

### 21. The rest of the tooling

The test runner, how the TypeScript is built, whether the package is ES modules only, and the linter and formatter are chosen when this sub-task is built, and written in the package's README.
