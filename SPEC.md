# Heron

Heron follows what a project did because of its upstreams. It finds those things in the repo, reads what upstream does against the reason each one is there, prepares the change when one can go, and keeps a record of how each was judged.

## The problem

A project piles up patches, overrides, version caps, copied code and workarounds in its repo because of upstreams it cannot control. Why each one is there, and when it can go, is not recorded, and nobody looks at them again. Existing dependency bots look only at versions, so they do not see these. So they stay after their reason is gone, and upstream's fixes do not reach that far.

## Who it is for

A project that carries such things and does not want to follow its upstreams itself. Heron is for a project of any size.

## Use cases

1. Waiting for a feature upstream does not have yet.
2. Waiting for upstream to fix a bug.
3. Waiting for the project's own fix to land upstream.
4. A security fix upstream.
5. A version held back because of a breaking change.
6. Keeping a copy in step with its original.
7. A transitive dependency forced to a version.

## What Heron is

Heron is a bot a project installs as a GitHub workflow. Heron has no plugin and no skill for an agent's session.

Its core is reading and memory about what the project did because of upstream. Mechanical detection finds the items that leave a trace in the repo and supplies the facts. Reading finds the items that leave none. Heron does not analyse whether an upgrade breaks the project's code.

## Items

Heron works on items, not on packages. An item is one thing the project did because of upstream. The first version knows five kinds:

- a patch on a dependency
- an override
- a version cap
- copied code
- a workaround

Heron finds, records and reads all five kinds. The first version's state check establishes:

| Kind | What the state check establishes | What it needs |
|---|---|---|
| every kind | whether the upstream issue or pull request the item links is closed, is merged, and is in a release | an upstream link |
| a patch | whether a newer release already has the patch, whether the patch no longer fits, whether the package it points at is gone | |
| an override | whether the override still does anything, against the range the parent package asks for | |
| a version cap | whether a release the cap holds back exists | |
| copied code | how the original changed since the copy was taken | the original's place and commit, written down |
| a workaround | nothing beyond the first row | |

An item that lacks what a check needs is handled by reading alone.

The repo is the source of truth for which items exist. The scan finds them again on every run, and Heron keeps no list of its own. An item that leaves no trace the scan finds is found by reading, and a pull request writes a trace at its own place, which the scan finds from then on. A trace is a comment in the form a person writes: `workaround for <what> — <upstream link>`, the link left out when there is none, and for copied code a comment naming where it was copied from.

The first version covers npm and PyPI, upstreams on GitHub and a project's repo on GitHub. It leaves out sources that point at a git repository or a commit, forks published under another name, lists of advisory exceptions, banned packages and runtime monkey-patches.

## Mechanical detection and reading

Mechanical detection is a deterministic program with no model in it. Its scan finds the items in the repo. Its state check establishes the facts about each item against upstream.

Reading is an agent's work. The agent reads what upstream changed against the item's reason and the project's code, and says whether upstream has answered the item. It also infers an item's reason, its upstream link and its removal condition, and finds the items that leave no trace.

An item is payable when upstream has answered it and the project can take it out.

Heron runs on a schedule, to see what upstream did, and on every pull request. The agent reads on events from both sides:

- From the project: an item added or changed is read; an item removed has its record closed; a version changed has its facts computed again; a change that may add an item with no trace is read for one: the diff of a pull request, and on the schedule the commits that came in without one.
- From upstream: a mechanical fact about an item changes, or the upstream of a condition no mechanical check can state moves.

Before the agent reads a change for items with no trace, the router, a mechanical step, drops the changes that clearly need no look.

A run has the agent read a fixed number of items at most. The rest wait for a later run, and the dashboard shows them as not read yet.

## The agent

Heron does not call a model itself. Reading runs on the project's own agent, in CI. A project with no agent gets the mechanical results alone.

Heron defines a contract: the material the agent is given and the form of what it returns. Anything that keeps the contract can be connected. Heron provides the connections for the agent runners in wide use. A connection Heron provides takes an API key or a cloud provider's credential, not a subscription's.

## The reading job and the writing job

Reading is split into two jobs.

| | The reading job | The writing job |
|---|---|---|
| What runs | the agent | a program, with no model |
| Text written by others | reads it | never reads it |
| Write permission on the repo | none | comments, the record and pull requests |
| What it may do | read and edit files, with no network | a fixed set of actions |
| What it puts out | an answer in a fixed form, and a change set for a draft pull request | what it has validated from the reading job |

The text written by others is upstream's issues, pull requests, comments, release notes and diffs, and the title, description and diff of a pull request from a fork. A mechanical step fetches it before the reading job starts.

A pull request the agent proposed is always a draft, touches only the files that belong to its items, never touches a workflow file, and has its CI run only after a person approves.

## What Heron puts out

### On a pull request that touches or adds an item

Heron posts a draft comment: the reason, the upstream link and the removal condition the agent inferred for each item the pull request adds or changes. For an item with no trace the agent finds in the diff, the comment proposes a trace at its place. A person confirms or corrects it. What a person confirmed enters the record as `confirmed`; what nobody confirmed enters it as `inferred`.

Heron does not fail a pull request. A project may opt in to a failing check.

On a pull request from a fork the comment carries the mechanical facts alone, and the draft is made after the merge.

### When an item is payable

Heron always prepares a pull request.

- Where a program can build the diff, the writing job builds it: a mechanical pull request.
- Where it cannot, the agent builds a change set and the writing job opens it as a draft pull request.
- Where the agent cannot build a change set within its limits, Heron posts a notice.

Merged, the item is paid. Closed with a reason, the judgement and its reason enter the record.

### When an item is not payable

Heron speaks only when the project has something to do.

| State | What Heron does |
|---|---|
| Upstream moved and the item is not concerned | Nothing said. The record's checked version moves. |
| The fix is merged upstream and not released | Nothing said. Heron waits for the release. |
| The reading is uncertain | Nothing said. The record marks the item as needing a person's look. |
| The condition died: the pull request waited for is closed unmerged, or the issue is closed as not planned | A notice, with the choices the agent sees. |
| The item is in danger: it no longer fits a newer release | A comment on the pull request that moves the project to that release. Until then, the record alone. |
| The item holds back a security fix | At once: a draft pull request where one can be built, a notice where not. |

### Versions

Heron touches a version only because of an item:

- the bump is part of paying the item, or
- the item holds back a security fix, and the bump comes with the change to the item.

Every other bump stays Renovate's and Dependabot's. A pull request of Heron's that bumps a version states the range of versions the bump crosses.

## The record

What Heron remembers lives in three places.

| | What it is | Where it lives |
|---|---|---|
| Knowledge | what scanning the repo and upstream again cannot compute: an item's reason, its upstream link, its removal condition, whether each is `inferred` or `confirmed`, and a person's judgements with their reasons | a file in the repo |
| Reading results | what the agent read of an upstream change | a cache |
| State | what the next scan computes again: whether a patch applies, whether an issue is open, the version last checked, whether an item is payable | a dashboard issue, rewritten by every run |

The file changes only through pull requests. It holds no list of items, only which item each piece of knowledge is about.

An item's identity is what one scan computes from its kind, its file and its key. When a change renames or moves an item, the diff of that change pairs the item that went with the one that came, and the knowledge follows it. A pair the diff leaves unclear is asked on the pull request.

A removal condition may name a fact on the project's side, such as the lowest version of a dependency the project supports.

The dashboard issue is where the states Heron says nothing about can be seen. A repo with issues turned off has the dashboard written to a file.

## Installing and the first run

What a project puts in its repo to install Heron depends on its agent:

- A project on an agent runner Heron provides a connection for adds a thin workflow file that calls Heron's own workflow. The mechanical step, the reading job and the writing job are defined in Heron's repo. The workflow file pins Heron to a full commit SHA, and the project's Dependabot or Renovate moves the pin.
- A project that connects another agent by the contract writes the reading job itself, and calls Heron's actions for the steps before and after it. Holding that agent to the reading job's limits is that project's to do.

On its first run Heron checks the state of every item mechanically, and prepares a pull request for each one found payable. The agent reads the codebase once for items that leave no trace, and a pull request proposes a trace at each one's place. Reasons are filled within each run's number: the agent infers each from the commit and the pull request that brought the item in, and it enters the record as `inferred`. An item whose upstream moves is read ahead of its turn.

## Tech stack

Heron's program, which is the scan, the router, the state check and the writing job, is written in TypeScript and runs on Node.

## Project structure

Heron is one program in one package. The program is the scan, the router, the state check and the writing job; each ecosystem and each kind of item is a part of its own inside it. The actions and the workflows other repos call are thin ways in to the same program. The contract with the agent and the connections to agent runners live in the same repo.

## Roadmap

1. The scan: the five kinds, npm and PyPI, read-only on any repo.
2. The first pull request: the contract with the agent and one connection to an agent runner, the reading job and the writing job, the agent reading the codebase once for items with no trace and proposing a trace at each one's place, and installing.
3. The router and the pull request's diff: every pull request through the router, and the comment on a pull request that touches or adds an item.
4. Watching upstream: the state check, reading upstream, the reading job and the writing job widened to it, the record file, the dashboard and the cache, and the reasons of the items already there filled in.
5. Paying: the pull requests for a payable item, the notices for one that is not, and the rule on versions.

## What proves the first version

- On the first adopters, Heron runs end to end. Each reading of upstream made by hand during A2UIVerse's Phase 21, its move to A2UI v1.0, is a test case: what Heron's dashboard should have shown at that moment.

## Out of the first version

A hosted agent, a setup UI, Cargo, Go and other ecosystems, forges other than GitHub, a model in the router connected by the contract, connections beyond the first, mechanical checks beyond the first version's, and Salmon, the contribution pack.

## Name and repository

The name is Heron. The repository is `retz8/heron`, public from its first commit, under the Apache License 2.0.

## First adopters

`a2uiverse` and `a2uiverse-apps` adopt Heron first. Spectra adopts it later.

## Invariants

- Mechanical detection is facts, with no judgement in it.
- The model never closes anything alone: a pull request is merged or closed by a person.
- Heron touches a version only because of an item.

## Open items

- How each connection Heron provides holds the agent to reading and editing files with no network, and how the reading job's model credential is kept out of what it puts out.
- For which kinds a program can build the diff of a mechanical pull request.
- How false wait candidates are dropped.
- Which changes the router drops, and how many items with no trace are lost with them.
- What Heron does when a person declines the trace proposed for an item.
- How many pull requests Heron keeps open at once.
- Where the cache lives.
- What Heron does when another bot's pull request covers the same bump.
