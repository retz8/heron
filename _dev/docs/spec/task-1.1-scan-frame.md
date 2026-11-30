# Task 1.1 — The scan's frame

The frame every other part of the scan plugs into: the tracked files of a checkout read, the item and its identity, the machine-readable output and the report for a person. Sub-task 1.1 of `_dev/TODO.md`, under `_dev/docs/spec/phase-1-scan-and-preview.md`.

## Scope

- The package itself, created at the repo's root.
- The scan as a function from a checkout to a result, and the seam a finder plugs into.
- The item: what every item carries, the facts of an override and of a version cap, and the identity.
- The rendering of the result as the machine-readable output and as the report for a person.
- How the checkout is read: what is listed, what is read, and what happens when part of the scan fails.

## Locked decisions

### 1. The finder chooses its files

A finder is the part that finds one kind of item in one ecosystem. The frame lists the tracked files once, and owns the listing, the reading and the access to git history. It hands every finder the whole listing and a way to read any file in it. A finder picks what it needs and returns items.

### 2. Two fixed stages

First, every finder runs on the checkout alone, with no view of what the others found. Then a second stage runs with the checkout and the full list of items so far. The second stage may add items and may add written links to existing items. It may not remove an item or change its identity.

### 3. A finder reads anywhere in the repo; an item is reported inside the scanned directory

A finder may read any tracked file of the repo. An item is reported only when its own file is under the scanned directory.

### 4. What every item carries

Every item, whatever its kind, carries:

- its kind, one of the five
- its file, the tracked file it is in, as a path from the repo's root
- its key, what tells it apart within that file
- its place, the line span of the entry in that file
- its written links, the links found at the item's own place, with the comment text they sit in

Place is required on every item. The package and its ecosystem are not among these; they sit in the kind's own facts.

### 5. Who fixes a kind's own facts

This sub-task fixes the facts of the override and of the version cap, the kinds more than one sub-task produces. The facts of the patch, of copied code and of the workaround are fixed by the sub-task that owns each. The machine-readable output carries the facts of those three kinds without the frame knowing their shape.

### 6. The facts of a version cap

- the ecosystem, npm or PyPI, which may be absent on a Renovate rule
- the package, a name or a name pattern, with which of the two it is
- the range as written
- the form: a dependency, a constraint or an update-bot rule

The range is not interpreted. Which rule made the entry a cap is not recorded.

### 7. The facts of an override

- the ecosystem, npm or PyPI
- the package that is forced, taken out of the selector
- the selector as written, parents included; for npm's nested form, the path of keys down to the entry
- the value as written

The parent chain is not parsed out.

### 8. What an identity guarantees

An identity is unique within one scan, the same on every scan of the same checkout, and unmoved by unrelated edits. A key is never a line number or an array index.

### 9. Colliding identities

When two items would share an identity, the frame keeps both and numbers the later ones in file order. The frame does the numbering, not the finder.

### 10. The key of a cap and of an override

The key of a cap and of an override is the section of the file the entry sits in plus the entry. A flat requirements file has no section, so its key is the package alone. The key of a Renovate or Dependabot rule is left to sub-task 1.4, bound by the guarantees of decision 8.

### 11. The machine-readable output

The output is one JSON document with four parts:

- a format version
- what was scanned: the commit the checkout is at, and for a fetched repo its `owner/name`; a local path is left out
- the items, in one list, ordered by file and then by place, each carrying its identity as its three parts and as one string the frame builds; workaround candidates are in the same list with their kind
- the warnings: what the scan could not read or parse, each with its file

It carries no timestamp, no duration and no version of Heron. The same checkout gives the same bytes on every scan.

### 12. The report for a person

The report is a rendering of the same result as the machine-readable output. It is plain text, grouped by kind and then by file. One item is one line: its place as `file:line`, what it concerns, what is written, and its written link when it has one. Counts per kind are at the top, the workaround candidates are in their own section after the four other kinds, marked as candidates, and the warnings are at the end.

The frame writes the lines of a cap and of an override. For a patch, copied code and a workaround, the sub-task that owns the kind supplies how its line is written.

### 13. The working tree is what is read

The list of files comes from git, and the content comes from the working tree. When tracked files have uncommitted changes, the output's account of what was scanned says so. A tracked file deleted on disk is not read, and is not a warning.

### 14. A directory that is not the root of a checkout

A directory that is not in a git repo is refused, with a message that the scan reads what git tracks. A directory inside a repo that is not its root has only the tracked files under it scanned, with each item's file path written from the repo's root.

### 15. Paths

Paths are written with forward slashes from the repo's root, on every operating system.

### 16. Submodules and symlinks

Submodules are not entered. Symlinks are not followed, and a symlink is not read as a file.

### 17. The frame runs git

The frame runs the installed `git` program for the list of tracked files, for whether tracked files have uncommitted changes, and for the history. Where git is missing, the scan refuses and says so.

### 18. When part of the scan fails

The scan always finishes and never hides a failure.

- A file a finder cannot parse becomes a warning naming the file and what failed.
- A file that is not text is skipped with no warning when no finder asked for it by name, and becomes a warning when one did.
- A finder that throws is caught by the frame. Its failure becomes a warning, the items of the other finders are kept, and nothing from the failed finder is reported for the file it failed on.

Whether warnings change the command's exit status is sub-task 1.7's.

### 19. Where this sub-task stops

This sub-task owns the scan as a function from a checkout to a result, the rendering of that result as JSON, and the rendering of it as the report. Sub-task 1.7 owns the command: its name and arguments, pointing at a local directory or fetching a GitHub repo, the token, where the JSON and the report are written, the exit status, and the install offer. This sub-task ships no command.

### 20. How this sub-task is proved

By tests alone: made-up finders run over small git repos that the tests build.

### 21. The lowest Node version

The lowest Node version Heron supports is 22. The floor follows the Node.js release schedule: a version is dropped when it reaches end of life.

### 22. The package

The repo's root is the package. Heron's own repo uses npm.

### 23. The rest of the tooling

The test runner, how the TypeScript is built, whether the package is ES modules only, and the linter and formatter are chosen when this sub-task is built, and written in the package's README.
