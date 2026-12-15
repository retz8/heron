# Dev TODO

## Done — Phases 0–0
Each phase's full section, its sub-tasks and what landed, as it closed: `_dev/TODO-done.md`.

- **Phase 0 — Spec** · done 2026-11-30 · spec `SPEC.md`

## Phase 1 — Scan [WIP]
The scan: the five kinds of item, npm and PyPI, read-only on any repo.
Spec: `_dev/docs/spec/phase-1-scan.md`

- [x] **1.1** The scan's frame: the tracked files of a checkout read, the item and its identity, and the machine-readable output.
- [x] **1.2** npm: patches, overrides and caps, with pins by policy.
- [x] **1.3** PyPI: the manifests, overrides, caps and constraints, with pins by policy.
- [x] **1.4** Hold-backs in Renovate and Dependabot config.
- [x] **1.5** Copied code.
- [WIP] **1.6** Workarounds, and a link at an item's own place attached to that item.

1.1 comes first. After it, 1.2, 1.3, 1.4 and 1.5 can run in parallel; 1.6 follows 1.2–1.5.

## Phase 2 — The first pull request
The contract with the agent and one connection to an agent runner; the agent reading the codebase once for items with no trace and proposing a trace at each one's place; installing: the thin workflow file and the actions for a project connecting another agent.

## Phase 3 — The router and the pull request's diff
Every pull request through the router; the draft comment on a pull request that touches or adds an item, proposing a trace for an item with no trace, its confirming and correcting, and pull requests from forks.

## Phase 4 — Watching upstream
The state check for each kind, reading, the reading job and the writing job, the record file, the dashboard and the cache, and the reasons of the items already there filled in.

## Phase 5 — Paying
The pull requests for a payable item, the notices for one that is not, and the rule on versions.

## Backlog
- A model in the router, connected by the contract.
- More connections to agent runners.
- Mechanical checks beyond the first version's.
- pnpm's and Yarn's `packageExtensions` and pnpm's `peerDependencyRules`.
- Copied code: the vendoring manifests not read — Chromium's `README.chromium`, Google's `METADATA`, Mozilla's `moz.yaml`, peru's, braid's and python-vendorize's, and Microsoft's `cgmanifest.json`.
- Copied code: `linguist-vendored` in `.gitattributes` and git-vendor's commit trailers.
- pypa `vendoring`'s `patches-dir`.
- A repo generated from a template (cruft, copier) or mirrored whole (Copybara).
- Workarounds: links to GitHub discussions.
