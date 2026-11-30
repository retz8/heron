# Dev TODO

## Done — Phases 0–0
Each phase's full section, its sub-tasks and what landed, as it closed: `_dev/TODO-done.md`.

- **Phase 0 — Spec** · done 2026-11-30 · spec `SPEC.md`

## Phase 1 — Scan and preview [WIP]
The scan and the preview command: the five kinds of item, npm and PyPI, read-only on any repo.
Spec: `_dev/docs/spec/phase-1-scan-and-preview.md`

- [ ] **1.1** The scan's frame: the tracked files of a checkout read, the item and its identity, the machine-readable output and the report for a person.
- [ ] **1.2** npm: patches, overrides and caps, with pins by policy.
- [ ] **1.3** PyPI: the manifests, overrides, caps and constraints, with pins by policy.
- [ ] **1.4** Hold-backs in Renovate and Dependabot config.
- [ ] **1.5** Copied code.
- [ ] **1.6** Workarounds, and a link at an item's own place attached to that item.
- [ ] **1.7** The preview command: a local directory or a fetched GitHub repo, the token from the environment, workaround candidates listed apart, and the install offer at the end.
- [ ] **1.8** The corpus, its items listed by hand, and the first part of the measuring tool.
- [ ] **1.9** The npm name chosen, and a placeholder published under it.

1.1 comes first. After it, 1.2, 1.3, 1.4, 1.5, 1.7 and 1.8 can run in parallel; 1.6 follows 1.2–1.5. The hand-listing in 1.8 and all of 1.9 can start at any time.

## Phase 2 — State check
The mechanical state check for each kind, measured against the answers checked by hand.

## Phase 3 — Contract and reading
The contract with the agent, and reading without posting: measure the reasons inferred, the verdict on whether upstream answered, the change sets and the cost, and set the pass marks.

## Phase 4 — The bot
The reading job and the writing job, the record file, the dashboard, the comment on a pull request and the pull requests, with one connection to an agent runner.

## Phase 5 — Install and first run
Installing and the first run, end to end on the first adopters.

## Phase 6 — Widening
More connections, and mechanical checks beyond the first version's.

## Backlog
