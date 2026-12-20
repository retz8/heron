# Heron

Heron follows what a project did because of its upstreams: its patches, overrides, version caps, copied code and workarounds. It finds them in the repo, reads what upstream does against the reason each one is there, prepares the change when one can go, and keeps a record of how each was judged.

Heron is not ready for use yet. [`SPEC.md`](SPEC.md) is its design.

## Requirements

- Node.js 22 or later. Developing Heron needs Node.js 22.12 or later, for the test runner.
- The `git` program. The scan reads what git tracks.
- Developing Heron also needs `bash` and `jq`, for the tests of the reusable workflow's steps.

## Development

The repo's root is the package, managed with npm. It is written in TypeScript and built as ES modules only.

| Step | Command | Tool |
|---|---|---|
| Install | `npm install` | |
| Build | `npm run build` | `tsc`, from `src/` to `dist/` |
| Bundle the actions | `npm run bundle` | esbuild, each action's entry into one `index.js` in `actions/`, committed |
| Typecheck | `npm run typecheck` | `tsc`, over the source and the tests |
| Test | `npm test` | Vitest |
| Lint and check formatting | `npm run lint` | Biome |
| Format and fix | `npm run format` | Biome |

The tests build small git repos in the system's temporary directory and run finders over them: made-up ones for the frame, and the scan's own. They also run the actions and their committed bundles over such repos, the after action against a local stand-in for GitHub's API that answers from fixtures and records the commit and the pull request it is asked to make. They run the steps of the reusable workflow's reading job, taken from `.github/workflows/heron.yml`, around a stand-in for the Claude Code CLI that prints a fixed session. CI fails when a committed bundle differs from a fresh build: after changing `src/`, run `npm run bundle` and commit `actions/`.

## License

Apache License 2.0. See [`LICENSE`](LICENSE).
