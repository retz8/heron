# Task 1.3 — PyPI: plan

Builds `_dev/docs/spec/task-1.3-pypi.md`. The PyPI finders sit in `src/scan/pypi/`, beside `src/scan/npm/`, and are proved by `test/pypi.test.ts`.

## Libraries

- `toml-eslint-parser` 0.12.0: TOML with a place on every node. 1.x asks for Node 22.13; 0.12.0 keeps the floor at 22.
- `@lezer/python`: the syntax tree of `setup.py`.
- PEP 440 versions and specifiers are read by Heron's own code: `@renovatebot/pep440` asks for Node 24.10.

## Parts

1. `src/scan/paths.ts` — the path helpers npm and PyPI share, moved out of `npm/files.ts`.
2. `pypi/version.ts` — PEP 440 versions compared; a specifier, and a Poetry constraint, read into its parts; a range judged under one of three rules: any upper bound, a caret on its lower bound, the next minor of its lower bound. Unions as `npm/range.ts` judges them.
3. `pypi/requirement.ts` — a PEP 508 string read into its name, extras, specifier, direct reference and marker; the normalized name.
4. `pypi/toml.ts` — a TOML file read into a tree whose tables, arrays and values keep their place.
5. `pypi/requirements-file.ts` — a requirements file read line by line: continuations, comments, `-r`, `-c`, `-e`, options, `--hash`.
6. `pypi/setup-cfg.ts`, `pypi/setup-py.ts` — `install_requires`, `extras_require`, the package's `name`, setuptools' `file:`.
7. `pypi/view.ts` — what the PyPI finders share in one scan: the parsed manifests, the repo's own names, the bound settings by directory, the requirements and constraints files reached, and the references that name an untracked file.
8. `pypi/caps.ts` — caps in every manifest and constraint list, with pins by policy.
9. `pypi/overrides.ts` — uv's and PDM's overrides.
10. `src/index.ts` exports `pypiFinders` and each finder.

## Tests

One `describe` per spec decision that has behaviour, on small git repos, in the style of `test/npm.test.ts`.
