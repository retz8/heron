# Heron

Heron follows what a project did because of its upstreams: its patches, overrides, version caps, copied code and workarounds. It finds them in the repo, reads what upstream does against the reason each one is there, prepares the change when one can go, and keeps a record of how each was judged.

Heron is in initial development. Installed at this version, it runs the one-time read by hand: an agent reads the repository for workarounds and copied code that carry no trace, and Heron opens a draft pull request proposing a trace at each one's place. Watching upstream, the record and the rest of [`SPEC.md`](SPEC.md) are to come.

## Installing

### With the Claude Code CLI

Heron's reusable workflow runs the Claude Code CLI as the agent, on the project's own credential: an Anthropic API key, or Amazon Bedrock, Google Vertex AI or Microsoft Foundry through GitHub OIDC.

#### 1. The workflow file

Add `.github/workflows/heron.yml`:

```yaml
name: Heron

on:
  workflow_dispatch:
    inputs:
      paths:
        description: The paths to read, files or directories from the repository's root, separated by commas. Empty reads the whole repository.
        type: string
        required: false
        default: ""
      budget:
        description: The most the reading session may spend, in US dollars.
        type: number
        required: true

jobs:
  heron:
    permissions:
      contents: write
      pull-requests: write
      id-token: write
    uses: retz8/heron/.github/workflows/heron.yml@bdcff67818193fee80a1db815a96042dba31ca1e # v0.1.0
    with:
      paths: ${{ inputs.paths }}
      budget: ${{ inputs.budget }}
    secrets:
      anthropic-api-key: ${{ secrets.ANTHROPIC_API_KEY }}
```

Store the Anthropic API key as the repository secret `ANTHROPIC_API_KEY`. The budget is the project's: the run's form asks for it each time. To choose the model, add `model:` under `with:`, as the provider names it; without it the CLI's default is used.

On a cloud provider, replace the `secrets:` block with the provider's lines under `with:`, and set up the provider's side as its login action's docs say:

| Provider | Lines under `with:` | Setup |
|---|---|---|
| Amazon Bedrock | `provider: bedrock`, `aws-role-to-assume`, `aws-region` | [`aws-actions/configure-aws-credentials`](https://github.com/aws-actions/configure-aws-credentials) |
| Google Vertex AI | `provider: vertex`, `gcp-workload-identity-provider`, `gcp-service-account` (empty for direct workload identity federation), `vertex-project`, `vertex-region` | [`google-github-actions/auth`](https://github.com/google-github-actions/auth) |
| Microsoft Foundry | `provider: foundry`, `azure-client-id`, `azure-tenant-id`, `azure-subscription-id`, `foundry-resource` | [`azure/login`](https://github.com/Azure/login) |

#### 2. The repository setting

Heron opens its pull request with the workflow's `GITHUB_TOKEN`, which the repository must allow: Settings → Actions → General → Workflow permissions → "Allow GitHub Actions to create and approve pull requests". Or, with the GitHub CLI:

```sh
gh api -X PUT repos/<owner>/<repo>/actions/permissions/workflow -F can_approve_pull_request_reviews=true
```

In an organization's repository the setting comes from the organization, and an owner may have to allow it first.

#### 3. Moving the pin

The workflow file pins Heron to a full commit SHA, with its version in a comment on the same line. Dependabot or Renovate moves it. A project with neither set up for GitHub Actions adds `.github/dependabot.yml`:

```yaml
version: 2
updates:
  - package-ecosystem: github-actions
    directory: /
    schedule:
      interval: weekly
```

Renovate's [GitHub Actions manager](https://docs.renovatebot.com/modules/manager/github-actions/) moves the pin from its version comment.

#### Running it

In the repository's Actions tab, choose Heron, then Run workflow, and give the paths and the budget. Or:

```sh
gh workflow run heron.yml -f paths=<paths> -f budget=<dollars>
```

A run that finds traces to propose opens one draft pull request, titled by the paths it read, on a branch of its own. Its CI runs wait until a person with write access selects Approve workflows to run on it. A session that reaches its budget before it answers fails the run, and says so.

### Connecting another agent

A project that connects another agent writes the reading job itself and calls Heron's two actions around it. Heron's own [reusable workflow](.github/workflows/heron.yml) is the example.

- **`retz8/heron/actions/before`** runs in the reading job, on a checkout with its full history. It scans the checkout and prepares the agent's material. Its input `paths` takes the paths separated by commas or newlines, empty for the whole repository. Its outputs `prompt` and `schema` are the paths of the finished prompt, to hand to the agent unchanged, and of the answer form's JSON schema, both outside the checkout.
- The agent's answer is a JSON file that keeps that schema.
- **`retz8/heron/actions/after`** runs in the writing job, on a checkout of the same commit with its full history. Its inputs are `answer`, the answer file's path; `paths`, the same paths; and `token`, the workflow's `GITHUB_TOKEN` by default. It checks each entry, writes the traces, scans again and opens the draft pull request.

Pin both actions to a full commit SHA with the version in a comment:

```yaml
uses: retz8/heron/actions/before@bdcff67818193fee80a1db815a96042dba31ca1e # v0.1.0
uses: retz8/heron/actions/after@bdcff67818193fee80a1db815a96042dba31ca1e # v0.1.0
```

The writing job needs write permission on contents and pull requests, and the repository setting above.

Holding the agent to the reading job's limits is the project's to do: the reading job has no write permission on the repository and its checkout keeps no git credential; the agent reads and edits files with no network, and is not given the git history.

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

The tests build small git repos in the system's temporary directory and run finders over them: made-up ones for the frame, and the scan's own. They also run the actions and their committed bundles over such repos, the after action against a local stand-in for GitHub's API that answers from fixtures and records the commit and the pull request it is asked to make. They run the steps of the reusable workflow's reading job, taken from `.github/workflows/heron.yml`, around a stand-in for the Claude Code CLI that prints a fixed session, and read the workflow file this README gives against the reusable workflow. CI fails when a committed bundle differs from a fresh build: after changing `src/`, run `npm run bundle` and commit `actions/`.

### Releasing

Heron's versions are [Semantic Versioning](https://semver.org) tags `vX.Y.Z`, each with a GitHub release.

1. Commit `package.json`'s version set to `X.Y.Z`.
2. Tag that commit `vX.Y.Z`, push the tag, and publish a GitHub release on it whose notes say what changed.
3. Commit on `main` the README's pins moved to the tagged commit's full SHA, with `# vX.Y.Z`.

## License

Apache License 2.0. See [`LICENSE`](LICENSE).
