# Heron — Dev TODO, done phases

## Phase 0 — Spec [done]
Grill `_dev/docs/spec/first-version.md` into the first version of `SPEC.md`: project structure, tech stacks, roadmap, v1 coverage in detail, and more.

## Phase 1 — Scan [done]
The scan: the five kinds of item, npm and PyPI, read-only on any repo.
Spec: `_dev/docs/spec/phase-1-scan.md`

- [x] **1.1** The scan's frame: the tracked files of a checkout read, the item and its identity, and the machine-readable output.
- [x] **1.2** npm: patches, overrides and caps, with pins by policy.
- [x] **1.3** PyPI: the manifests, overrides, caps and constraints, with pins by policy.
- [x] **1.4** Hold-backs in Renovate and Dependabot config.
- [x] **1.5** Copied code.
- [x] **1.6** Workarounds, and a link at an item's own place attached to that item.

1.1 comes first. After it, 1.2, 1.3, 1.4 and 1.5 can run in parallel; 1.6 follows 1.2–1.5.
