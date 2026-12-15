# Task 1.6 — Workarounds and written links

The workaround part of the scan, and the links at an item's own place attached to that item. Sub-task 1.6 of `_dev/TODO.md`, under `_dev/docs/spec/phase-1-scan.md`, plugged into the second stage of the frame of `_dev/docs/spec/task-1.1-scan-frame.md`.

## Scope

- The workaround item: what makes one, where it sits, its key and its facts.
- Where a link is looked for: comments, docs and the `"//"` keys of `package.json`.
- What is not looked in: changelogs, copied units and package managers' directories.
- The written links of the other kinds: which links attach, and what an item's own place is.

## Locked decisions

### 1. A link in a comment

A link counts as being in a comment by the file's comment syntax, read from a small table that maps file names to comment families. Strings are skipped. JSON has no comments. A link in a file type outside the table is not found.

### 2. Python docstrings

A triple-quoted string that stands as a statement of its own is a comment. One that is assigned, passed as a value or inside an expression is not.

### 3. `"//"` keys in `package.json`

In `package.json`, the text under a top-level key that begins with `//`, a string or a list of strings, is read as a comment. It never attaches to an item.

### 4. A link in a doc

A doc is a file with the extension `.md`, `.markdown`, `.mdx`, `.rst` or `.adoc`, and its whole text is looked in. `.txt` is not a doc.

### 5. Changelogs

A changelog is not looked in. It is a doc, a `.txt` file or a file with no extension, told by its file name, with case ignored: `CHANGELOG`, `CHANGES`, `HISTORY`, `NEWS` and `RELEASES`. The names are checked against a published convention when this sub-task is built.

### 6. The links that make a workaround

A link to an issue or a pull request in another GitHub repository makes a workaround item:

- `github.com/owner/repo/issues/<number>` and `/pull/<number>`, with `http` or `https`, with or without `www.`, and with anything after the number
- `owner/repo#<number>`, the number 1 or more

A bare `#<number>` does not. Neither do links to discussions, commits, releases, source lines and security advisories.

### 7. The project's own repo

The project's own repo is read from the checkout's `origin` remote, over HTTPS or SSH, and compared with case ignored. Other remotes and manifest fields are not read. With no `origin` on GitHub, every full link counts, and one warning, about no one file, says that links to the project's own repo may be among the items. A fork's parent and the project's own former name are other repositories.

### 8. The `workaround for` line

A line of any tracked text file that is looked in, read past leading whitespace and punctuation, that begins with `workaround for`, with case ignored, is a workaround, with a link or without one. Its link is looked for in the whole comment where the file's comments are known, and otherwise on the same line, or on the next line when that line has none.

### 9. One item per issue per file

Every link to the same issue or pull request in one file is one item. Its place is the first spot.

### 10. The key

- An item that links an issue or a pull request in another GitHub repository is keyed `owner/repo#<number>`, the owner and repo in lower case, whichever form the link is written in.
- A `workaround for` line with no such link is keyed by the text after `workaround for`. Any other link it has, on any host, is carried as written.

Two such links in one comment are two items.

### 11. The comment text and the place

The text that goes with a link is the whole comment, or the paragraph in a doc, and a spot's lines are its line span.

- A comment is a run of adjacent whole-line comments, one block comment, or a trailing comment on its own.
- A paragraph is the lines up to a blank line or a heading. A list item and a table row each stand alone.

The text is carried as written, with comment markers and indentation removed.

### 12. Copied units

Workarounds are not looked for inside a copied unit, except in a file found only by its copy comment. The link of a copy line is never a workaround. `node_modules` and a package manager's vendor directory are not looked in.

### 13. The facts of a workaround

- the issue or pull request: its owner, repo and number, absent on an item keyed by its text
- what it works around: the text after `workaround for`, absent on an item found by its link alone
- the spots: every one in the file, in order, each with its lines, its link as written, its comment text, and whether it is a comment or a doc

The links and texts of the spots are also the item's written links.

### 14. The links that attach to an item

Any `http` or `https` URL on any host, and `owner/repo#<number>`, attaches to the item at whose own place it sits, links to the project's own repo included. A bare `#<number>` does not. A link that attaches to an item is not a workaround. Links attach inside a copied unit as they do elsewhere.

### 15. An item's own place

- An entry in a file that has comments: the comments on the entry's own lines, and the comment block directly above, which is whole-line comments with no blank line between them and the entry.
- A Renovate rule: the same, and the rule's `description`. Every item of the rule gets its links.
- A patch: the patch file's header, its text before the first diff. A pnpm, Yarn or Bun patch gets the header of the file it points at, and the comments at its own entry.
- Copied code: nothing attaches.

Entries written on one line all get that line's comment. A comment above a run of entries attaches to the first one only.

### 16. A `workaround for` comment at an item's own place

A `workaround for` comment at an item's own place belongs to that item and is not a workaround item, with a link or without one. Without one, the item's written link carries the comment text and no link. Any other comment with no link does not attach.

### 17. How this sub-task is proved

By tests alone, on small git repos that the tests build.
