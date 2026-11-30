# AGENTS.md

Instructions for a coding agent working in this repository.

## What Heron is

A bot that follows what a project did because of its upstreams: its patches, overrides, version caps, copied code and workarounds. It finds them in the repo, reads what upstream does against the reason each one is there, prepares the change when one can go, and keeps a record of how each was judged. Nothing is built yet.

## Where things are

- [`SPEC.md`](SPEC.md) is the design authority.
- [`_dev/TODO.md`](_dev/TODO.md) holds the phases of the work.

## Building, running and testing

There is no code yet. Do not guess a command: a package's README has its build, run and test steps.

## The general frame

Heron is for any project tied to an upstream. Its first adopters are adopters, not its host: nothing in Heron names, assumes or is shaped for one adopter's upstream, repositories or workflow.

## Writing instruction files

Keep this file and the instructions Heron gives an agent vendor-neutral: no model names and no tool names of one assistant.
