# Component validation contract

The project declares literal targets in each Component's Makefile. Keep recipes local
so checking one Component does not trigger sibling checks.

- `depot`: optional dependency preparation for this Component. Without this target,
  RepoKit uses the supported package manager and lockfile. A failed recipe is an error.
- `format`, then `fmt`, then `fix`: optional source normalization, explicitly requested before checks.
- `lint-ci`, then `lint`: static checks.
- `test`, then `test-ci`, then `test-local`: behavior checks.
- `build`: optional compilation, packaging and artifact checks. Only Components that need
  build verification declare this target. Each recipe owns its output paths and toolchain.

Repocli parses this contract without evaluating Make, freezes commands and uses
`make -f Makefile`. It does not infer language-specific runners. The project owns
whether recipes perform meaningful checks and their internal resource budgets.

## Focused static quality

`LINT_FILES` and `TEST_FILES` are optional space-delimited Component-relative paths.
An empty value must mean the complete check. Repocli selects focused inputs only
when the corresponding variable is explicitly consumed and paths are representable.
Incremental lint can fall back to a full Component check. Incremental tests require
`TEST_FILES` and a direct selection. Use `--full` to run the whole suite.

Format may consume `FORMAT_FILES` (existing recipes can use `LINT_FILES`),
and build may consume `BUILD_FILES` for an explicit file selection. Impact-based builds remain full.

## Worker budgets

Projects may consume positive integer `LINT_WORKERS` / `TEST_WORKERS` for the internal capacity
of one lint/test invocation. Declare overridable defaults, for example `TEST_WORKERS ?= 2`, and
map them to the pinned runner's supported options. Omitted overrides retain project defaults;
empty worker values are not the file-list full-scope convention. Do not use Make `override`
assignments to defeat the caller's budget. Serial tools can remain serial.

Repocli accepts `--lint-workers` on lint/validate and `--test-workers` on test/validate.
An explicit flag must be positive. It freezes `LINT_WORKERS=N` or `TEST_WORKERS=N` in only the
corresponding Make command, visible in plans/results/history and included in reuse matching.
Changing test workers does not invalidate lint reuse, and format receives neither override.
Inherited environment values participate in the environment digest.
Format and build accept their own worker budgets through `--format-workers` and
`--build-workers`, passed to Make as `FORMAT_WORKERS` and `BUILD_WORKERS`.
The flags apply to every selected Component's corresponding check; select a Component when
tuning it independently. Repocli does not infer native runner flags or automatically tune them.

## Capacity tuning

Use project defaults for the first normal validation, then inspect `cost.wallSeconds`, measured
phases and `cost.validation.steps`. Separate impact/planning, dependency preparation, reuse lookup
and actual lint/test execution. Worker changes cannot repair a slow analysis phase or missing file
filtering; address the measured bottleneck through its owner.

For a slow executed check with a working worker contract and available CPU/memory, increase its
budget gradually, for example 2 to 4, while holding scope and other settings
constant. Use comparable natural validation rounds where possible; changed inputs, scope or warm
caches limit causal comparisons. A reused result has no current execution timing to tune against.
Use `--force` only for a deliberate execution comparison, not automatically on each validation.

Each worker value applies within one check. RepoCLI schedules concurrent checks.
Account for concurrent Components, native nested pools and shared databases/ports. The Makefile
allocates its budget across internal stages instead of multiplying every pool by the same value.
Keep useful improvements, lower the budget when contention or resource failures appear, and stop
when checks are fast enough or higher capacity brings no meaningful benefit. Do not repeatedly run
a large suite solely to seek a marginal speedup, weaken assertions or suppress failures.
Report chosen settings, comparable timings, execution/reuse and any limits on the comparison.
No additional tuning cache or persistent settings are required; retain the command/result for the task.

## Execution and evidence

`repocli format`, `lint`, `test` are independent. `validate` defaults to lint, test and build.
`--check` replaces this list. `validate --check format,lint,test,build` finishes format before fresh planning and bounded parallel
checks. Failed format stops the round; absent optional format allows checks. Format-only
success is never lint/test evidence. Validation does not invoke `depot`.

`lint`, `test` and `build` can run concurrently. Each requested build runs afresh and gets
its own history record. Build covers the selected Component by default. An explicit file
selection may narrow it when the recipe consumes `BUILD_FILES`. A missing target is reported
as skipped. If delivery requires a verified artifact, check the build result before publishing.

The CLI command envelope and the ValidationReport in `data` answer different questions:
command completion versus validation coverage and evidence. Read
[the shared result contract](../../../references/repocli.md#command-results-and-recovery).

| Evidence | Acceptance |
|---|---|
| Exit 0, `outcome: succeeded`, `data.passed`, `data.complete`, `data.inputsConsistent` all true | Accept only the reported check scope; focused success is not full coverage. |
| A check failed, even without a top-level `error` | Report its diagnostics/output and repair the failure; preserve other check results. |
| `inputsConsistent: false` | Passing checks do not validate the current inputs. Only `inputVerification.state: changed` confirms a mismatch. For `unknown`, inspect the interrupted phase and timeout before deciding to retry. |
| Missing targets, skipped or unavailable checks | Describe the uncovered checks; do not call them passing. |
| Plan or history result | Planning/prior evidence only; not a newly executed validation round. |
| Successful checks but output export failed | Preserve the checks and report the export failure separately. |

Check `data.components[].checks[].scope` and individual results even when all report flags are true.
Format-only success is not validation coverage. Partial analysis alone does not mandate
full checks: RepoKit selects the scope and explains fallback. Cost is reported from the
current command's `cost`, with reuse accounting defined in
[cost reporting](../../../references/repocli.md#cost-reporting).

Repocli owns persistent execution history and checks reuse using Component/check inputs, command,
scope, environment and dependency receipts. The AI inspects this report before publishing code;
devloop does not import it into a commit gate or maintain a second reuse cache.

See [repository-toolkit](../../../docs/repository.md) for CLI/toolkit ownership
and skill-led validation. An unsupported CLI contract stops validation;
it does not trigger a second Make runner or a historical-protocol fallback.

## History diagnosis

Use a live checkout to identify the Repository. List retained executions, then inspect a run:

```sh
repocli validate history list --repo <repo> --check test --status failed --limit 20 --json
repocli validate history list --repo <repo> --component <root> --checkout <checkout-path> --json
repocli validate history show <runID> --repo <repo> --json
```

The default list spans all of that Repository's checkouts. `--checkout` matches an exact historical
path, including a removed worktree; `--component` is a repository-relative root (`.` for the root).
Omit `--status` when investigating slow checks regardless of success. Lists are newest first,
not slowest first; use `data.total`, `data.hasMore` and `--offset` to navigate the retained records.
Each actual execution appears once; reuse updates its counters without creating another execution.
`repocli validate --history` provides aggregate statistics.

In detail, `data.run` identifies checkout, Component/check, scope, status and input consistency;
`data.result` contains the original command, file scope, captured stdout/stderr and `testTimings`.
Use those timings to locate slow cases and compare focused selections. Parent/child timings and
parallel tests can overlap, so do not sum them as wall time. `data.inputs` supplies snapshot and
file digests; it does not expose source contents or environment values. JSON preserves the captured
output; text shows bounded excerpts. Use `--output <file>` to retain the result when needed.

A successful query can contain a failed historical check. Detail `data.complete` means evidence
availability, not passing validation. On `partial`, keep the available run and report diagnostics
for missing evidence. A missing run or a failed store read is not a successful empty history.
`unfinished` means no completion event was retained; it does not prove the process is still running.

Report historical execution from `data.run.durationSeconds` and result timings, separately from
this query's `cost.wallSeconds` and `history.query` phase. Completion events are recorded after
input verification, so subtracting run timestamps does not measure check execution.
History informs diagnosis; RepoKit still decides reuse during normal validation of current inputs.
