# Task 2.4 — The connection to the Claude Code CLI

The connection Heron provides to the Claude Code CLI: the reading job, its tools, its budget, and the checkout with no git credential. Sub-task 2.4 of `_dev/TODO.md`, under `_dev/docs/spec/phase-2-first-pull-request.md`.

## Scope

- Heron's reusable workflow file, with the inputs and secrets the reading job takes, the reading job, the answer's handoff, and a writing job that runs the after action on the answer.
- The directory the agent reads.
- How the CLI is held to its limits, and the check that it is.
- The credentials, and keeping them out of what the reading job puts out.
- The budget, the model, and a session that ends with no answer.
- Installing the CLI.
- The reading job's permissions and runner.
- How the connection's steps are proved.

## Locked decisions

### 1. The connection is the reading job

The connection is steps in the reading job of Heron's reusable workflow. It is not an action of its own.

### 2. The directory the agent reads

The agent works in a copy of the tracked files at the scanned commit, in a directory of its own under the runner's temp directory, with no `.git` and no untracked files. The checkout, with its history, serves the before action's scan alone.

### 3. What the copy holds

The copy holds every tracked file, whatever the paths. The paths bound only the prompt's items and the answer, as sub-tasks 2.1 and 2.2 already do.

### 4. The limits and their check

The CLI's own flags hold the agent to its limits: headless, its hooks, skills, instruction files and settings skipped, its file tools confined to its working directory, its tools Read, Glob and Grep alone, and no MCP server. Before the agent works, the connection reads the CLI's own report of the tools and MCP servers it loaded, and fails the run with what it found when there is any tool beyond Read, Glob, Grep and the one that returns the answer, or any MCP server.

### 5. The credentials

The connection takes the Anthropic API key as a secret, or Bedrock, Vertex or Foundry through GitHub OIDC. For a cloud provider, the reading job runs the provider's own login action, pinned by SHA, before the CLI, and the provider's identifiers come in as inputs.

### 6. The credential kept out of what the reading job puts out

Confinement keeps the credential from the agent. Before the answer is handed on, the connection searches it for the credential's values: the API key, or the temporary keys and tokens the provider's login set. A match fails the run with no answer handed on, and the error does not repeat the value. The session's transcript is not uploaded; the job log carries the session's summary: how it ended, its cost and its number of turns.

### 7. The budget

The budget is an amount in US dollars, passed to the CLI as its spend cap. Its default is sub-task 2.5's.

### 8. A session with no answer

A session that ends with no answer fails the run: the budget reached, an API error, the agent declining, or no answer that keeps the schema. The error states how the session ended, its cost and its number of turns; a budget ending says to narrow the paths or raise the budget. Nothing goes to the writing job.

### 9. The model

The model is an optional input passed to the CLI. Empty leaves the CLI's own default.

### 10. Installing the CLI

The reading job installs the CLI through npm at an exact version written in Heron's reusable workflow, moved by a commit to Heron. The CLI's updater is off for the session.

### 11. The answer's handoff

The answer goes to the writing job as one workflow artifact holding the answer file alone, kept for a day. The writing job downloads it and passes its path to the after action.

### 12. The reading job's permissions

The reading job has `contents: read` and `id-token: write`, and no other permission. Its checkout keeps no git credential. The variables GitHub uses to hand out an OIDC token are cleared from the CLI step's environment.

### 13. The runner

The reading job runs on GitHub-hosted `ubuntu-latest`, fixed by Heron, with no input to change it.

### 14. The connection's steps and their proof

The connection's own logic is shell and `jq` in the reading job's steps: the check of the loaded tools and MCP servers, the answer taken from the CLI's result or the failure stating how the session ended, the search for the credential's values, and the session's summary. Heron's tests take those steps' scripts from the workflow file and run them against a stand-in CLI, one case for each: only the three tools, a tool beyond them, an MCP server, an answer, a budget ending, an API error, no answer, and an answer holding the credential.

### 15. Where 2.4 ends and 2.5 begins

Sub-task 2.4 creates Heron's reusable workflow file with the inputs and secrets the reading job takes — the paths, the budget, the model, the credential's kind and the provider's identifiers, and the API key — the reading job, the answer's handoff, and a writing job that runs the after action on the answer. The manual run with its inputs and defaults, the writing job's permissions and its CI waiting for a person's approval, the pins on Heron's own two actions, the thin workflow file, its pin, the repository setting and the README are sub-task 2.5's.

## Open items

- Whether the CLI's spend cap holds with a cloud provider: checked in sub-task 2.6's runs.
- Whether a project using the API key can leave `id-token: write` out of its thin workflow file: checked by hand in sub-task 2.6.
