# Task 2.2 — The after action

The action that runs after the reading job: each entry checked, links checked against GitHub, the original's commit found by blob hash, the traces written, the scan run again, and the draft pull request with its description. Sub-task 2.2 of `_dev/TODO.md`, under `_dev/docs/spec/phase-2-first-pull-request.md`.

## Scope

- The after action's inputs.
- The checks on each entry: a place the scan already covers, a trace that cannot be written, a workflow file, a repeated entry.
- The link and origin checks against GitHub, and a failing call.
- The walk for the original's commit and its bound.
- The traces' written form and placement.
- The scan run again.
- The commit, the branch and the draft pull request, and its description.
- How the tests stand in for GitHub.

## Locked decisions

### 1. Inputs

The after action takes `answer`, the path of a file holding the answer as JSON; `paths`, in the before action's form, from the run's inputs; and `token`, the workflow's `GITHUB_TOKEN` by default. The base branch and the commit are read from the checkout and from GitHub's run variables. An answer file that is missing, is not JSON, or does not keep the answer form's schema fails the run with the error.

### 2. A copied directory's trace

A copied directory's origin is written in the file at the directory's top that sub-task 2.3 makes the scan read. Its name and form are 2.3's. This applies to a copied-code entry whose place is null and names a directory, and to an origin entry whose scan item is a directory.

### 3. A workaround trace's link

The link is written as the full URL, `https://github.com/<owner>/<repo>/issues/<n>` or `…/pull/<n>`, as GitHub says it is.

### 4. A link to the project's own repo

A workaround entry's link whose repo is the project's own is dropped. The trace is written without it, and the description says the link was the project's own.

### 5. A copy trace

A copy trace is `copied from https://github.com/<owner>/<repo>/blob/<commit>/<path>` when the original's commit is found, and the same with `HEAD` in place of the commit when it is not. The opening words are always `copied from`. A pinned link always means the blob or the tree matched.

### 6. The walk for the original's commit

The walk reads the default branch's history of the origin's path through GitHub's REST API, newest version first, comparing each version's blob hash for a file, or tree hash for a directory, with the local copy's, and stops at the first match. It stops early while enough calls remain, by `x-ratelimit-remaining`, for the rest of the run: the link checks still to make, the commit and the pull request. A copy whose walk stopped early gets `HEAD`, and the description says the history was not walked to its end.

### 7. A partial copy

A copied-code entry with a line span is not walked. Its trace gets `HEAD`, and the description says the commit was not looked for because the copy is part of a file.

### 8. An origin that exists

An origin exists when its path is in the default branch's history: the list of commits for the path is not empty. When the path is no longer on the default branch, the description says so.

### 9. A failing call to GitHub

A 404 means not found with the run's token, and the description says it so. Any other error is retried as GitHub's response asks, then fails the run with the error and no pull request is opened. The walk's early stop is not an error.

### 10. A place the scan already covers

A workaround entry is covered when its span overlaps a spot of a workaround item, or the place of a patch, an override or a version cap. A copied-code entry is covered when its file is a copied unit or lies inside one. A copied item does not cover a workaround inside it.

### 11. A trace that cannot be written

A trace cannot be written when the file's family has no comment syntax in the scan's table, `package.json`'s `//` keys included; when the span's first line begins inside a string or a comment; or when the family has only block comments and the trace's text holds the mark that closes them. Each is judged by the scan's own syntax table and comment reader.

### 12. A workflow file

A workflow file is any file under `.github/workflows/`, any `action.yml` or `action.yaml`, and any file under `.github/actions/`.

### 13. A repeated entry

Entries are taken in the answer's order. An entry that names what an entry already kept names is left out as a repeat: an origin entry with the same `id`; a copied-code entry with the same file, or a copied-code entry and an origin entry for the same unit; a workaround entry with the same file and the same span. Workarounds with different spans, or the same span and a different `<what>`, are two items.

### 14. Placing a trace

A trace is written with the family's line-comment marker, or with its block marker on one line when it has none, indented as the span's first line, with the file's own line ending, a leading BOM kept. A whole-file copy's line goes at the top, after a shebang, a Python encoding line or an XML declaration. Two entries above one line are both written, in the answer's order. Places are counted at the material's commit.

### 15. The scan run again

Each entry must be found as its item: a workaround item in the file with a spot starting on the trace's line; a copied-code item for the file, or for the directory, with an origin written on the trace's line; the scan item of an origin entry's `id` with the origin written. Every other item stays as it was, by identity and facts, places aside. When a file breaks this, all its entries are left out with why, the file is put back, and the result is scanned again.

### 16. The commit, the branch and the pull request

The change is made through GitHub's API: a blob for each changed file, a tree, a commit whose parent is the scanned commit, a branch ref, and the draft pull request. The branch is `heron/traces-<run id>-<attempt>`, the base is the branch the run ran on, and the title is `Heron: traces for <paths>`, or `Heron: traces for the whole repository`. The commit's message is the title.

### 17. The description

The description holds, in order: the paths read and the commit scanned; each trace written, with its file and line, its text and its entry's `why`, and for a copy whether its commit was found and, when not, why; the links dropped from the traces; and the entries left out, each with why. The same text always goes to the run's summary. When the description is too long for a pull request, its last part is replaced by the count of entries left out and a link to the run's summary.

### 18. The tests' GitHub

The after action calls GitHub at `GITHUB_API_URL`. The tests run a local stand-in server that answers from fixtures, can answer a 404, an error or a low count of calls remaining, and records the commit and the pull request it is asked to make.
