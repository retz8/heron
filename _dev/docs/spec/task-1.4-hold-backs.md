# Task 1.4 — Hold-backs in Renovate and Dependabot config

The update-bot part of the scan: the entries in Renovate and Dependabot config that hold back versions of packages they name, each a version cap item. Sub-task 1.4 of `_dev/TODO.md`, under `_dev/docs/spec/phase-1-scan.md`, plugged into the frame of `_dev/docs/spec/task-1.1-scan-frame.md`.

## Scope

- Which tracked files are read as Renovate and Dependabot config.
- Which settings of each bot are a hold-back, and when one names a package.
- The item of a hold-back: one per package named, with its place, its key and its ecosystem.
- The facts of a version cap whose form is an update-bot rule.

## Locked decisions

### 1. The config in force

Only the config in force is read.

- Renovate: the first tracked file among the places Renovate looks, in its order: `renovate.json`, `renovate.jsonc` and `renovate.json5` at the root, the same three under `.github/`, the same three under `.gitlab/`, then `.renovaterc`, `.renovaterc.json`, `.renovaterc.jsonc` and `.renovaterc.json5` at the root, and last the `renovate` key of the root `package.json`. Nothing after the first is read.
- Dependabot: `.github/dependabot.yml` and `.github/dependabot.yaml` at the root. When both are tracked, both are read.

A config file of either bot anywhere else is not read, with no warning.

### 2. How a config file is parsed

Each file is parsed the way its bot parses it: Renovate's `.json`, `.jsonc` and extensionless files as JSON with comments, `.json5` as JSON5, `package.json` as plain JSON, and Dependabot's file as YAML. A file that does not parse is a warning. A `renovate` key of `package.json` whose value is a string gives nothing.

### 3. Where rules are read in a Renovate config

`packageRules` and `ignoreDeps` are read at the top level and in a manager block. Rules nested in another package rule, in an update-type block, in `vulnerabilityAlerts` or in a language block are not read, with no warning.

### 4. A Renovate hold-back

A Renovate hold-back is one of:

- `allowedVersions` in a package rule
- `enabled: false` in a package rule with no `matchUpdateTypes`
- `enabled: false` in a package rule whose `matchUpdateTypes` names `major`, `minor` or `patch`
- a `major`, `minor` or `patch` block with `enabled: false` inside a package rule
- an `ignoreDeps` entry

A rule with `enabled: false` whose `matchUpdateTypes` names none of `major`, `minor` and `patch` is not a hold-back. Neither are `dependencyDashboardApproval`, `minimumReleaseAge`, `schedule`, the rate limits, `followTag`, `rangeStrategy`, `updatePinnedDependencies`, `ignoreUnstable`, `respectLatest`, `ignoreDeprecated` and `maxMajorIncrement`.

### 5. A Dependabot hold-back

A Dependabot hold-back is an `ignore` entry: with `versions`, with `update-types`, with both, or with `dependency-name` alone. `allow`, `cooldown`, `open-pull-requests-limit` and `versioning-strategy` are not hold-backs. An ignore made with an `@dependabot ignore` comment is not written in the repo and is not found.

### 6. Which matchers name a package

In a Renovate rule, `matchPackageNames` and `matchDepNames` name a package. A rule with neither gives no item, whatever else it matches by: the deprecated name matchers, `matchSourceUrls` or any other matcher. In a Dependabot `ignore` entry, `dependency-name` names the package.

### 7. Every package, and negations

The literal `*` is every package, in both bots, and gives no item. Any other pattern, however broad, is an item. In Renovate, an entry that begins with `!` is never an item and is not recorded on the items of the entries beside it. A list with only such entries gives no item.

### 8. One item per package named

Each positive entry of `matchPackageNames` and of `matchDepNames` in a rule that is a hold-back is one cap item; a rule with both lists gives one item per entry of either. Each `ignoreDeps` entry is one item. Each Dependabot `ignore` entry is one item. A rule that holds in more than one way is still one item per name, carrying all of it.

### 9. A name or a pattern

An exact name is a name. A glob or a `/regex/` is a pattern, and so is a Dependabot `dependency-name` with a `*` in it. The entry is carried as written.

### 10. The place

A Renovate rule's items all sit at the whole rule. An `ignoreDeps` item sits at its own entry. A Dependabot item sits at its whole `ignore` entry.

### 11. The key

The key is the section plus the name or pattern as written. The section is the path of keys down to the list the entry sits in, with list positions left out.

- Renovate: `packageRules` or `ignoreDeps`, under the manager block's name for a rule inside one. In `package.json` the path starts at `renovate`.
- Dependabot: the `updates` entry, named by its `package-ecosystem`, its `directory` or `directories` and its `target-branch` when written, then `ignore`.

Items that share a key are numbered by the frame in file order.

### 12. The ecosystem

In Dependabot's file, `package-ecosystem` `npm` and `bun` mean npm, and `pip` and `uv` mean PyPI. An `updates` entry of any other ecosystem gives no item and no warning.

A Renovate rule's scope is read from `matchDatasources`, `matchCategories`, `matchManagers` and the manager block the rule sits in, from exact values only, against a list of the values that mean npm and that mean PyPI. The list is fixed against Renovate's own documentation when this sub-task is built.

- A scope that names exactly one of npm and PyPI gives that ecosystem. Values for other ecosystems beside it change nothing.
- A scope that names both gives one item with the ecosystem absent.
- A scope whose values are all exact and all outside npm and PyPI gives no item and no warning.
- A rule with no scope gives an item with the ecosystem absent.
- A matcher with any glob, regex or negation entry is read as no scope from that matcher.

### 13. The facts of an update-bot cap

- the ecosystem, by decision 12
- the package, by decision 9
- the range: `allowedVersions` as written, a `/regex/` or a template included, and absent on every other form
- the ignored versions: Dependabot's `versions` list as written
- the update types held back, as written in each bot's own words, with every value the rule lists
- which bot the rule belongs to
- the form, an update-bot rule

An item with no range, no ignored versions and no update types holds back every update.

### 14. Rules are not evaluated

Every written hold is an item, as written. A rule's other matchers, such as `matchCurrentVersion`, `matchDepTypes` and `matchFileNames`, do not change whether it is an item and are not recorded. The scan does not evaluate rule order: a hold that a later rule undoes is still an item.

### 15. Written links

This sub-task attaches no written link. The links of a rule's `description` are attached by sub-task 1.6.

### 16. Presets

Presets named in `extends` are not fetched, with no warning, as decision 9 of the phase spec says.

### 17. How this sub-task is proved

By tests alone, on small git repos that the tests build.
