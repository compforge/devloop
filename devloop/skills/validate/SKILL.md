---
name: validate
description: Use to validate changes before publishing, set up Makefile checks, or diagnose failed or slow checks with repocli.
---

## Validate a change

Run `repocli validate` (RepoKit 0.113.0+) from the repository root. It selects checks for the branch changes.
Each Component's local Makefile supplies lint, test and build targets. A missing target
is skipped. Do not repeat a successful build or substitute a parent Makefile.
Use `--check` to select specific steps and `--full` for full coverage.

If the scope is unclear, preview it with `repocli validate --plan`. Reuse a working
environment. Only prepare dependencies required by a selected check, with
`repocli depot prepare --repo <checkout> --component <root>`. Repeat `--component`
for additional roots that need preparation. RepoKit uses the Component's `depot`
target when available and otherwise selects a supported installer from project metadata.

Before publishing, finish all edits and keep the checkout unchanged during validation. Read the
result for each Component. Report which checks ran or were reused, what they covered, and any
failures or skipped checks. Accept the reported scope when validation passed, completed, and
verified that its inputs stayed unchanged.

For a failed or slow check, inspect its [recorded output and timings](references/spec.md#history-diagnosis).
Use the slowest step to decide [what to tune](references/spec.md#capacity-tuning).

## Set up a Component

A Component declares its checks in its own Makefile. Use the project's existing tools.
`format` updates source files, `lint` checks them, and `test` runs unit tests independently of
`build`. Declare `build` for deliverables such as a CLI or compiled SDK. Lint, test and build can
run concurrently.

See the [Makefile contract](references/spec.md) and the [Go](references/go.md),
[Python](references/python.md), or [Node](references/node.md) guide for recipe examples.
