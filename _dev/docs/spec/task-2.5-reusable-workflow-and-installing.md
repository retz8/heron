# Task 2.5 — Heron's reusable workflow and installing

Heron's reusable workflow finished and installing: the manual run with its paths and budget, the thin workflow file, the pin, the repository setting, and the README. Sub-task 2.5 of `_dev/TODO.md`, under `_dev/docs/spec/phase-2-first-pull-request.md`, taking up what sub-task 2.4's decision 15 left to it.

## Scope

- The manual run's form and what the thin workflow file fixes.
- The budget's default.
- How several paths are named.
- The writing job's permissions, the permissions the thin workflow file grants, and the pull request's CI waiting for a person.
- The repository setting that lets GitHub Actions create pull requests.
- How Heron's reusable workflow uses its own two actions.
- Heron's versions and cutting a release.
- The README: its status line, the thin workflow file, the providers, moving the pin, and the way in for a project connecting another agent.
- How 2.5 is proved.

## Locked decisions

### 1. The manual run's form

The thin workflow file runs on a manual run alone. Its form asks for the paths and the budget. The provider, the provider's identifiers, the model and the secret are fixed in the file. The paths are optional, and empty reads the whole repository.

### 2. The budget's default

The budget has no default, neither in the form nor in Heron's reusable workflow. The form requires it, and the README says the budget is the project's.

### 3. Naming several paths

A comma or a newline separates two paths, and the spaces around each are trimmed. The one reading of the paths, shared by both actions, does this, so the form, the reusable workflow and both actions take the same text, and their input descriptions say so.

### 4. The permissions

The writing job has write permission on contents and pull requests, and no other. The reading job keeps read permission on contents and write permission on the OIDC token, for every provider. The thin workflow file's calling job grants write permission on contents, pull requests and the OIDC token, the same for every provider.

### 5. The pull request's CI

A pull request opened with the workflow's `GITHUB_TOKEN` has its CI runs wait for the approval of a person with write access, and Heron adds nothing to it. The README says how a person starts them.

### 6. The repository setting

The README tells how to turn on the setting that lets GitHub Actions create and approve pull requests: its place in the repository's settings, the command that turns it on, and that in an organization an owner may have to allow it first. When GitHub refuses the pull request because the setting is off, the after action fails the run with an error that names the setting, its place, and the branch it pushed.

### 7. Heron's own two actions

Heron's reusable workflow calls its two actions through GitHub's self-repository reference, from the commit of the reusable workflow that is running, with no pin of their own.

### 8. Heron's versions

Heron's versions are Semantic Versioning tags `vX.Y.Z`, each with a GitHub release whose notes say what changed. `package.json`'s version follows the tag. The first is `v0.1.0`, cut when 2.5 lands.

### 9. Cutting a release

A release is cut by hand: a commit setting `package.json`'s version, the tag and the GitHub release on it, then a commit on `main` moving the README's pins to the tagged commit with its version. The steps are written in a part of the README's development section on releasing.

### 10. The README's status line

The README's status line says what an installed Heron does at its version, the one-time read, and that the rest of `SPEC.md` is to come.

### 11. The thin workflow file in the README

The README carries the thin workflow file whole, for the Anthropic API key, passed by name from a repository secret `ANTHROPIC_API_KEY`. A table gives, for each cloud provider, the lines that take the secret's place and a link to the setup docs of its login action.

### 12. Moving the pin

The README gives a minimal Dependabot configuration for GitHub Actions, and one line linking to Renovate's GitHub Actions manager.

### 13. A project connecting another agent

The README has a second installing part for a project connecting another agent: the two actions' inputs and outputs, the answer keeping the schema the before action writes, the two actions pinned to a full commit SHA with the version in a comment, the writing job's permissions, and the reading job's limits as the project's to hold. It links to Heron's reusable workflow as the example, with no sample workflow of its own.

### 14. What proves 2.5

Tests read the files: the README's thin workflow file parses, every input it passes is one Heron's reusable workflow declares, and every required input is passed; every pin on `retz8/heron` in the README is a full commit SHA with a `vX.Y.Z` comment; and both jobs' permissions are as decision 4 states. Whether GitHub accepts them is sub-task 2.6's runs.

## Open items

- A default budget, from the costs sub-task 2.6's runs measure.
- Whether a project using the API key can leave the OIDC token's permission out of its thin workflow file: expected to fail at start-up, confirmed in sub-task 2.6.
