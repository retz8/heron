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
The contract with the agent, and reading without posting, with one connection to an agent runner: measure the reasons inferred, the verdict on whether upstream answered, the change sets and the cost, and set the pass marks.

## Phase 4 — The bot that watches
The reading job and the writing job, the record file, the dashboard and the cache, and the reasons of the items already there filled in.

## Phase 5 — Paying
The pull requests for a payable item, the notices for one that is not, and the rule on versions.

## Phase 6 — The comment on a pull request
The draft comment on a pull request that touches an item, its confirming and correcting, and pull requests from forks.

## Phase 7 — Installing
The install pull request, the thin workflow file and the actions for a project connecting another agent, end to end on the first adopters.

## Phase 8 — Widening
More connections, and mechanical checks beyond the first version's.

## Backlog
