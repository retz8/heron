# Phase 2 — The first pull request

The first pull request as it stands in the product: the contract with the agent and one connection to an agent runner, the agent reading the codebase once for items with no trace and proposing a trace at each one's place, and installing. Phase 2 of `_dev/TODO.md`; roadmap step 2 of `SPEC.md`.

## Scope

- The reading job and the writing job, for the one-time read.
- The contract with the agent, for the one-time read.
- One connection to an agent runner.
- The scan reading a copied directory's origin from a file at its top.
- Installing: Heron's reusable workflow, the thin workflow file, and the two actions for a project connecting another agent.

## Locked decisions

### 1. The reading job and the writing job

The reading job and the writing job are built in their real shape, for the one-time read alone. A mechanical step prepares the agent's material; the reading job runs the agent under its limits and returns an answer; the writing job validates the answer and opens the draft pull request. Phase 4 widens the same two jobs to reading upstream.

### 2. What the one-time read looks for

The one-time read looks for a workaround with no trace, copied code with no trace, and a copy the scan finds whose origin is not written. For each it proposes a trace at the item's place: `workaround for <what> — <upstream link>`, the link left out when there is none, or a comment naming where the code was copied from. Reasons for patches, overrides and version caps are Phase 4's.

### 3. What starts the one-time read

The one-time read is started by hand: a manual run of the installed workflow. Heron keeps nothing about having run it. The project runs it once after installing, and again whenever it chooses.

### 4. One pull request per run

A run proposes all its traces in one draft pull request. Each line it touches belongs to an item its answer names.

### 5. The agent answers, the writing job writes

The agent writes no file. Its answer names, for each item, its kind, its file, its place and the trace's content: the `<what>` and the link for a workaround, the origin for copied code. The writing job inserts each trace in the file's comment syntax and scans the result again; each trace must be found as the item its entry names. The reading job puts out no change set.

### 6. Links checked before writing

Before the writing job writes, a program asks GitHub whether each proposed link exists: the issue or pull request in its repo, or the origin's repo and path. It reads only whether the link exists. A link that does not exist is dropped, the trace is written without it, and the pull request's description says so.

### 7. The original's commit

For copied code, a program walks the history of the original on GitHub and compares each version's git blob hash with the local copy's. The newest commit whose file is the same is the original's commit, and the trace is a link pinned at that commit. When no version is the same, the trace carries the place alone and the pull request's description says the commit was not found.

### 8. The agent's material

The agent is given the tracked files of the checkout, the scan's result and Heron's instructions. It is not given the git history.

### 9. False workaround candidates

The one-time read does not judge the scan's workaround candidates.

### 10. Two actions

Heron has two actions: one before the reading job, which runs the scan and prepares the material, and one after it, which checks the links, finds the commits, writes the traces, scans again and opens the pull request. Heron's own reusable workflow calls the same two actions around its connection.

### 11. A failing answer or entry

Each entry of the answer is judged on its own. An entry whose place does not exist, whose place the scan already covers, where a trace cannot be written, that is in a workflow file, or whose item the scan does not find after writing, is left out, and the pull request's description lists it with why. An answer that does not keep the answer form fails the run with the error, and no pull request is opened. With no valid entry, no pull request is opened, and the run's summary lists what was found and dropped.

### 12. Paths and a budget

A run is one agent session over the paths the manual run names, the whole repo by default, within a budget the connection passes to the agent runner. The pull request's description states the paths read.

### 13. A run while another run's pull request is open

Each run opens its own draft pull request on its own branch, titled by the paths it read.

### 14. The contract's version

The contract carries a version of its own. The material states it, the answer states the version it was written to, and the after action refuses a version it does not support. Adding to the contract keeps the version; removing or changing a field moves it.

### 15. A copied directory's origin

A copied directory's origin is written in a file at the directory's top, and the scan reads a copy line there as the directory's origin.

### 16. The credential

The connection takes an API key or a cloud provider's credential. It does not take a subscription's credential.

### 17. The connection

The connection runs the Claude Code CLI directly, not through its GitHub Action: headless, with only its file-reading tools, reading confined to the checkout, the project's hooks, MCP servers and instruction files skipped, and the answer validated against the answer form's JSON schema.

### 18. The reading job's limits

The reading job has no write permission. Its checkout keeps no git credential. The agent has no tool that reaches the network.

### 19. The pin

The installed workflow file pins Heron's reusable workflow to a full commit SHA with its version in a comment on the same line, and the project's Dependabot or Renovate moves it. A project connecting another agent pins Heron's two actions the same way.

### 20. The writing job's identity

The writing job opens the pull request with the workflow's `GITHUB_TOKEN`, with write permission on contents and pull requests given to the writing job alone. The pull request's CI runs wait for a person's approval. Installing turns on the repository's setting that lets GitHub Actions create pull requests.

### 21. What proves the phase

Tests run the two actions around a stand-in agent that returns a fixed answer. The installed workflow is run by hand on `a2uiverse` and `a2uiverse-apps`, and each opens a trace pull request.
