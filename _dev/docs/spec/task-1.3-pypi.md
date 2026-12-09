# Task 1.3 — PyPI

The PyPI part of the scan: the manifests, overrides, caps and constraints, with pins by policy. Sub-task 1.3 of `_dev/TODO.md`, under `_dev/docs/spec/phase-1-scan.md`, plugged into the frame of `_dev/docs/spec/task-1.1-scan-frame.md`.

## Scope

- Version caps in the Python manifests the phase spec names, and the exact pin's exception when a manifest pins by policy.
- Overrides in uv's `override-dependencies` and PDM's resolution overrides.
- Constraints in uv's constraint lists and in pip constraints files.
- Which tracked files are requirements and constraints files, and the files a manifest pulls in.

## Locked decisions

### 1. The lists checked for caps

These lists are checked for caps:

- `pyproject.toml`: `[project].dependencies` and `[project].optional-dependencies`; `[dependency-groups]`; Poetry's `tool.poetry.dependencies`, `tool.poetry.group.<name>.dependencies` and `tool.poetry.dev-dependencies`; PDM's `tool.pdm.dev-dependencies`; uv's `tool.uv.dev-dependencies`; and `[build-system].requires`
- `Pipfile`: `[packages]`, `[dev-packages]` and every other category
- `setup.cfg`: `options.install_requires` and `options.extras_require`
- `setup.py`: `install_requires`

The Python version is not checked: `[project].requires-python`, Poetry's `python` key, `Pipfile`'s `[requires]` and `setup.cfg`'s `python_requires`. Neither are `setup_requires` and `tests_require`.

### 2. When a range is a cap

A range is judged against where the bound the manifest's own tool writes by default ends:

- In a `pyproject.toml` managed by Poetry, which has a `[tool.poetry]` table or Poetry's build backend, in `[project]` and in `tool.poetry` alike, and in a `pyproject.toml` whose uv `add-bounds` is `major` or whose PDM `strategy.save` is `compatible`: a range with an upper bound is a cap when it ends below where a caret on its own lower bound would end, as sub-task 1.2 reads npm.
- In a `pyproject.toml` whose uv `add-bounds` is `minor` or whose PDM `strategy.save` is `safe_compatible`: a range with an upper bound is a cap when it ends below the next minor of its own lower bound.
- Everywhere else, requirements files, `setup.cfg`, `setup.py`, `Pipfile`, and uv and PDM on their defaults: any upper bound is a cap.

A range with an upper bound and no lower bound is always a cap. A range with no upper bound is never a cap. This is how decision 7 of the phase spec, a cap as a range narrower than the one the package manager writes by default, is read on PyPI.

### 3. Which config covers which manifest

uv's `add-bounds`, in `[tool.uv]` of a `pyproject.toml` or at the top level of a `uv.toml`, is read where uv reads it. For a member of a uv workspace, a `pyproject.toml` whose directory the `members` of a `[tool.uv.workspace]` above it name and its `exclude` does not, the search starts at the workspace root; for any other `pyproject.toml`, at its own directory. Going up from there, the first directory with a `uv.toml`, or with a `pyproject.toml` that has a `[tool.uv]` table, decides, and a `uv.toml` wins over `[tool.uv]` in the same directory. Where the config that decides has no `add-bounds`, uv's default applies.

PDM's `strategy.save`, under `[strategy]` in a `pdm.toml`, covers every `pyproject.toml` in its own directory and below, the nearest one winning.

Between uv's setting and PDM's, the one found nearer wins.

### 4. An exact pin

An exact pin is a specifier that allows exactly one version: `==` or `===` without `.*`, or Poetry's bare version, a local version and `!=` clauses beside it included. `==X.*` is a range, judged by decision 2.

### 5. Every direct dependency is exact

Each file is its own manifest for the test that every direct dependency in it is exact:

- A `pyproject.toml` is counted over every list of decision 1 except `[build-system].requires`. uv's constraint and override lists are not counted in it.
- Each requirements file is its own manifest, and so is a file it pulls in with `-r`.
- A constraints file is its own manifest.
- A `Pipfile` is counted over all its categories, `setup.cfg` over `install_requires` and `extras_require`, and `setup.py` over `install_requires`.

Values decision 7 leaves unchecked and the repo's own packages are not counted. A manifest with no counted entry does not pin by policy. There is no minimum count.

### 6. The config says to save exact

uv's `add-bounds = "exact"` and PDM's `strategy.save = "exact"` say to save exact, with the reach of decision 3. They exempt pins in a `pyproject.toml` only. A requirements file pins by policy through the count of decision 5 alone. The setting names are checked against each tool's own documentation when this sub-task is built.

### 7. Which dependency values are checked for caps

These are never an item and never a warning:

- a direct reference, `name @ <url>`
- a Poetry table with `git`, `path` or `url`
- a `Pipfile` table with `git`, `path`, `file` or `editable`
- in a requirements file, an `-e` line, a bare path or URL line, and an option line
- a `[project]` entry that `tool.uv.sources` or Poetry's `tool.poetry.dependencies` sends to a git repository, a path, a URL or a workspace member

A Poetry table with only `source`, and a `tool.uv.sources` entry that names only an index, are checked. A Poetry or `Pipfile` table with a `version` key is checked on that `version`. A `{include-group = "…"}` entry of `[dependency-groups]` is not a dependency: no item and no warning. An entry's environment markers and extras do not change whether its range is checked. `--hash` options on a requirement's line do not stop that requirement from being checked.

### 8. The repo's own packages

A dependency whose name is the name of a tracked Python manifest in the repo, from `[project].name`, `tool.poetry.name`, `setup.cfg`'s `metadata.name` or `setup.py`'s literal `name=`, compared after normalization, is not checked for caps and does not count toward the pin policy. An override or a constraint of such a package is still an item.

### 9. Package names

The key and the facts' package carry the normalized name: lowercase, with every run of `-`, `_` and `.` turned into `-`. The range is as written.

### 10. Keys, and a package written more than once

The section of a key is the path to the list the entry sits in, such as `project.optional-dependencies.test`, `tool.poetry.group.dev.dependencies` or a `Pipfile` category. A requirements file and a constraints file have no section. A package written more than once in one section, with different markers or in Poetry's list of constraints, is one item per entry that is a cap, numbered by the frame in file order when they collide.

### 11. Overrides

uv's `override-dependencies` is read from `[tool.uv]` and from `uv.toml`; PDM's from `[tool.pdm.resolution.overrides]` and from the older `[tool.pdm.overrides]`. Overrides are recorded wherever they are written. Each entry is one item: the package is the normalized name, the selector is the name as written, and the value is the rest as written, the specifier or the URL with any marker. Its key is the section plus the normalized name. An entry whose value is a URL is an override item.

### 12. Constraints

uv's `constraint-dependencies` and `build-constraint-dependencies` are read from `[tool.uv]` and from `uv.toml`, wherever written. A constraint, in uv's lists or in a constraints file, is a cap on any upper bound, and its form is a constraint. Each of uv's constraint lists is its own manifest for the pin policy, and uv's exact setting does not cover it.

### 13. Requirements and constraints files

A requirements file is a tracked `.txt` or `.in` file whose name contains `requirements`, or any `.txt` or `.in` file in a directory named `requirements`. A tracked `.txt` file whose name contains `constraints`, and any file reached through `-c`, is a constraints file. `-r` and `-c` are followed relative to the file that names them. A target that is not a tracked file is a warning naming it; a URL target is not followed and is no warning. `tox.ini`, `noxfile.py`, pre-commit's `additional_dependencies`, and `pip install` lines in workflows and Dockerfiles are not read.

### 14. Files a manifest pulls in

A file named by setuptools' `file` reference, in `[tool.setuptools.dynamic]` of a `pyproject.toml` for `dependencies` or `optional-dependencies`, or as `file:` in `setup.cfg`'s `install_requires`, is read as a requirements file whatever its name, relative to the manifest, with a warning when it is not tracked. Its items sit in that file. A file reached both this way and by decision 13 is read once.

### 15. `setup.py`

`install_requires` is a literal when it is a list or tuple of string literals, written in the `setup()` call or bound once at module level to a name the call passes. A name bound more than once, or bound to anything else, is not a literal. Where `install_requires` is not a literal, there is no item and a warning naming the file. A `setup.py` with no `install_requires` gives no item and no warning.

### 16. Unions

Poetry's `||` and `|` unions are a cap when the part that reaches highest is a cap, as sub-task 1.2 reads npm's unions.

### 17. `site-packages` and `__pypackages__`

A file with a `site-packages` or `__pypackages__` directory anywhere in its path is not read as a Python manifest, a requirements file or a config file, with no warning.

### 18. Patches

There is no PyPI patch form, as decision 5 of the phase spec says.

### 19. How this sub-task is proved

By tests alone, on small git repos that the tests build.
