# Task 2.3 — A copied directory's origin in its README

The scan reading a copied directory's origin from a README at its top, and the after action writing a directory's trace there. Sub-task 2.3 of `_dev/TODO.md`, under `_dev/docs/spec/phase-2-first-pull-request.md`; it settles the open item of `_dev/docs/spec/task-1.5-copied-code.md` and the file `_dev/docs/spec/task-2.2-after-action.md` leaves to this sub-task.

## Scope

- The file at a directory's top that carries its origin, and the lines of it the scan reads.
- The new signal: the unit it makes, the README itself, the repo's root and a vendor directory.
- The signal and its origin in the facts.
- The after action writing a directory's trace: the README written to or created, where the line goes, and its form.
- A copy taken from a whole repository.
- How this sub-task is proved.

## Locked decisions

### 1. The file

A directory's origin is written in a tracked file at the directory's top whose name starts with `README`, with case ignored.

### 2. A signal of its own

A README at a directory's top that holds a copy line makes the directory a copied unit.

### 3. The README itself

A copy line in such a README gives the directory's origin. The README is not a copied file.

### 4. The lines read

The README's lines are read by the copy-comment rule of sub-task 1.5, unchanged: a line counts when its text, read past the leading whitespace and punctuation, begins with the opening words; its link sits on that line, or on the next line when that line has none; every copy line is one origin of the directory, listed in file order, each with the lines it is written on.

### 5. The repo's root

A copy line in a README at the repo's root gives no item and no warning.

### 6. A vendor directory's README

A README with a copy line at the top of a conventional vendor directory makes the vendor directory itself the unit, and its children are not units. Nothing inside a package manager's vendor directory is a copied-code item, and a README deeper inside a unit adds nothing to the outer unit, as sub-task 1.5 says.

### 7. The facts

The signal is `readme`. Its origin carries the link as written and where it is written, the README and its lines, as a copy comment's origin does. The contract's version stays 1.

### 8. The after action writes a directory's trace

The after action writes the trace of a copied-code entry for a directory and of an origin entry whose scan item is a directory in the directory's README, and no longer leaves such entries out.

### 9. A directory with no README

When the directory has no README at its top, the after action creates `README.md` holding the trace line alone.

### 10. A directory with more than one README

The trace is written in `README.md`, with case ignored, when there is one, and otherwise in the first README by name in byte order.

### 11. Where the line goes

The trace goes at the end of the README as its own paragraph: after a blank line unless the file already ends with one, with the file's own line ending, a leading BOM kept, and ending with a line ending.

### 12. The trace's form

A README's trace is a plain line, `copied from <link>`, with no comment marker. The checks of a trace that cannot be written and the comment markers and indentation of placing a trace, decisions 11 and 14 of sub-task 2.2, do not apply to it.

### 13. The link

A directory's link is `https://github.com/<owner>/<repo>/tree/<commit>/<path>`, and a file's keeps `blob/`, chosen by what the local copy is. A directory's link is pinned at the commit whose tree hash matched, and carries `HEAD` in its place otherwise.

### 14. A copy taken from a whole repository

An origin's path may be empty, meaning the repository's root. Its link is `https://github.com/<owner>/<repo>/tree/<commit>`, or with `HEAD`, with no path. The walk compares the local directory's tree hash with each commit's root tree. The origin exists when the repository's default branch has history. An empty path on a copied file is a failing entry. The contract's version stays 1, and Heron's instructions to the agent say an empty path names the repository's root.

### 15. How this sub-task is proved

By tests alone: the scan on small git repos that the tests build, and the after action against the stand-in GitHub of sub-task 2.2.
