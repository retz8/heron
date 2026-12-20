# Dev TODO

## Done — Phases 0–1
Each phase's full section, its sub-tasks and what landed, as it closed: `_dev/TODO-done.md`.

- **Phase 0 — Spec** · done 2026-11-30 · spec `SPEC.md`
- **Phase 1 — Scan** · done 2026-12-15 · spec `_dev/docs/spec/phase-1-scan.md`

## Phase 2 — The first pull request
The contract with the agent and one connection to an agent runner; the reading job and the writing job; the agent reading the codebase once for items with no trace and proposing a trace at each one's place; installing: the thin workflow file and the actions for a project connecting another agent.
Spec: `_dev/docs/spec/phase-2-first-pull-request.md`

- [x] **2.1** The contract and the before action: the material, the answer form, the contract's version, and Heron's instructions to the agent.
- [x] **2.2** The after action: each entry checked, links checked against GitHub, the original's commit found by blob hash, the traces written, the scan run again, and the draft pull request with its description.
- [WIP] **2.3** The scan reading a copied directory's origin from a file at its top.
- [ ] **2.4** The connection to the Claude Code CLI: the reading job, its tools, its budget, and the checkout with no git credential.
- [ ] **2.5** Heron's reusable workflow and installing: the manual run with its paths and budget, the thin workflow file, the pin, the repository setting, and the README.
- [ ] **2.6** The installed workflow run by hand on `a2uiverse` and `a2uiverse-apps`.

2.1 comes first. After it, 2.2, 2.3 and 2.4 can run in parallel; 2.5 follows 2.2–2.4, and 2.6 follows 2.5.

## Phase 3 — The router and the pull request's diff
Every pull request through the router; the draft comment on a pull request that touches or adds an item, proposing a trace for an item with no trace, its confirming and correcting, and pull requests from forks.

## Phase 4 — Watching upstream
The state check for each kind, reading upstream, the reading job and the writing job widened to it, the record file, the dashboard and the cache, and the reasons of the items already there filled in.

## Phase 5 — Paying
The pull requests for a payable item, the notices for one that is not, and the rule on versions.

## Backlog
- A model in the router, connected by the contract.
- More connections to agent runners.
- GitHub's own egress firewall on the reading job.
- Mechanical checks beyond the first version's.
- pnpm's and Yarn's `packageExtensions` and pnpm's `peerDependencyRules`.
- Copied code: the vendoring manifests not read — Chromium's `README.chromium`, Google's `METADATA`, Mozilla's `moz.yaml`, peru's, braid's and python-vendorize's, and Microsoft's `cgmanifest.json`.
- Copied code: `linguist-vendored` in `.gitattributes` and git-vendor's commit trailers.
- pypa `vendoring`'s `patches-dir`.
- A repo generated from a template (cruft, copier) or mirrored whole (Copybara).
- Workarounds: links to GitHub discussions.
