# repocli

Use repocli directly to inspect repository changes. It reports changed source files,
symbols and potentially affected files; RepoKit also owns validation execution and history.
Skills invoke the CLI directly. Programmatic operations and queries use the explicit `repokit.cli` bounded client;
it owns no credentials, retry policy or repository state.

```sh
repocli version --json
repocli inspect --repo /path/to/repo --json
repocli snapshot --repo /path/to/repo --json
repocli impact --help
repocli impact --repo /path/to/repo --base HEAD --json
repocli impact --repo /path/to/repo --base HEAD^ --head HEAD --json
```

Use the installed command's help as the flag reference. `--base` is an exact ref;
compute the merge base explicitly when inspecting a branch. `--head` selects a
commit, `--staged` selects the index, and the default includes staged, unstaged and
non-ignored untracked files. Repeat `--changed-file` to restrict changed seeds while
retaining the dependency workset. Repocli selects symbol, file or package granularity
automatically. `data.affectedFiles` includes seeds, confidence, distance and relation evidence;
these describe static associations, not runtime probabilities.

## Code navigation

Use `rg` to locate the declaration when you only know its name. Run the query in the
relevant checkout, or pass `--repo <checkout>`. Point `--at` at the **declaration name** using
a repository-relative path, one-based line, and one-based UTF-8 byte column.

| Question | Command |
| --- | --- |
| Who directly calls this function or method? | `repocli code callers --at file.go:12:6` |
| What does it directly call? | `repocli code callees --at file.go:12:6` |
| Which types does this type extend or implement? | `repocli code hierarchy --at types.ts:4:7 --direction parents` |
| Which types extend or implement it? | `repocli code hierarchy --at types.ts:4:7 --direction children` |
| Which declarations may have become unused in my working-tree changes? | `repocli code dead --base HEAD` |

Call queries return one hop and preserve each call site. Hierarchy queries traverse
recursively. Omit `--direction` to see both ancestors and descendants of the selected
type. Follow reported locations into source. An empty caller list can occur for a
registered callback. Use `--json` for structured evidence, confidence, and diagnostics.

## Checkout writer

The branch workflow and write guards require repocli 0.110.0+ with `worktree writer` and
`worktree ensure --owner`. Upgrade the CLI before enabling these guards.
Read-only investigation can share a checkout. For writes, start with the managed
branch command and continue in its returned checkout. Git and standalone editors
can still change files without participating in this protocol.

## Worktree lifecycle

`repocli worktree ensure <name> --branch <branch> --base <branch> --remote origin --repo <repo> --json`
creates or reuses `<primary-checkout>/.worktrees/<name>`. `--repo` selects the actual repository explicitly;
RepoKit resolves the primary checkout from symlinks and linked checkouts. Use the returned `data.checkout`.
Require `data.confirmed=true`, matching name/branch and an absolute `data.checkout`;
action distinguishes `created`, `resumed` and `reused`. A new branch requires a successful remote refresh;
existing branches/checkouts are never reset to the creation base. Diagnostics can retain a confirmed checkout
with failed state publication. An unknown result needs inspection before retry; do not fall back to SDK mutation.
Reserve `--prepare` for explicitly requested checkout-wide installation. A confirmed checkout with incomplete
preparation is `partial` with `data.ready=false`; preserve it and inspect `data.preparation`. See [worktree workflow](../skills/git-ops/references/worktree.md).

## Branch creation

`repocli git branch create <name> --base <ref> [--remote origin] [--carry-changes] --repo <checkout> --json`
creates and switches to the requested branch. A remote base is refreshed before creation; a local base is resolved once.
Require matching checkout/branch, `data.branchConfirmed`, `data.changesRestored` and `data.confirmed` before continuing.
A failure can still report a created branch: update development context but stop before commit.
`data.stashOid` is a retained recovery backup; never pop a positional stash or automatically repeat apply.
On unknown results use `repocli git branch status <name>` and inspect `data.recoveryPath` and the live index/tree.
Unfinished operations block another create for that name. After deliberate manual recovery, archive the record named by
`recoveryPath` before reusing the operation; keep the stash until its contents are accounted for.
The devloop branch entrypoint adds session ownership and baseline policy around this CLI operation.

## Commit

`repocli git commit plan --mode staged|tracked|files [--file <root-relative-literal>]` returns
branch/head/tree/indexFingerprint and complete candidate changes without installing the index.
`staged` preserves partial staging; `tracked` omits untracked files; `files` includes explicit
non-ignored files/directories and rejects any staged content outside scope. Inspect the complete
candidate before authorizing it. Plan can run clean filters and write Git objects.

`repocli git commit create` takes the same selection plus `--branch`, `--head`, `--tree`,
`--index-fingerprint` and `--message` or `--message-file`. Require matching checkout and intent,
`confirmed=true`, actual tree/parents matching the plan and `indexInstalled=true` before continuing.
Native Git hooks can change messages; changed commit trees are reported as mismatches without
resetting the commit. A confirmed commit with an uninstalled index needs repair, never another commit.

For unknown output, use `repocli git commit check --repo <checkout> --branch <original> --head <parent>
--tree <planned-tree>`. Keep the original intent; do not substitute current HEAD. Check is read-only;
known different content has `confirmed=false`. Inspect `recoveryPath` when returned. Initial commits
use `head=unborn`. Devloop retains sensitive-path, session and PR lifecycle policies; it owns no index
transaction and has no SDK commit fallback.

## Branch publication

`repocli git push --branch <source> --commit <full-sha> --remote origin [--target <destination>] [--set-upstream] --repo <checkout> --json`
publishes one frozen local branch commit without force. Require matching checkout, source, destination and
`targetCommit`, plus `confirmed=true` and `remoteCommit=targetCommit`. A nonzero Git push can still be
confirmed by subsequent remote observation. Upstream configuration warnings do not retract publication.
On missing or unknown results, run the same identity with `--check` to observe without pushing. Never replace
the original commit with a newer HEAD for recovery. The command owns publication and reconciliation;
devloop owns protection, PR lifecycle and foreign-commit gates.

## Rebase lifecycle

`repocli git rebase start --branch <source> --target <target> --remote origin --repo <checkout> --json`
starts an explicit rewrite. `status`, `continue`, `abort` and `finish` operate on that checkout's
saved RepoKit transaction. Require matching checkout/action, `confirmed=true` and the expected phase.
`paused` means resolve/stage and continue; `ready` means local rewrite complete, still requiring validation;
`published` from finish confirms the destination branch. Status's terminal phase is retained local evidence,
not a fresh remote observation. Unknown writes require status/remote reconciliation before further action.
The CLI freezes the publication commit and exact lease; finish reconciles equality before attempting another
push. Devloop stores no rebase record and does not fall back to SDK mutations.

## Depot preparation

Use `repocli depot inspect --repo <checkout> --json` to observe dependency Bins;
`repocli depot prepare --repo <checkout> --component <root> --timeout 10m --json` prepares missing dependencies.
`--component <root>` selects a Component; shared workspace Bins are prepared once.
Check per-Bin status/action/error and `cost.phases`. `present` is unverified and preserved;
failed/unknown installation must not be treated as ready or automatically retried.
Prepare the selected Components when their dependencies are needed. Validate does not install dependencies.

## Organization

`inspect` supplies the Component catalog, language and package-tool metadata.
TypeScript uses `@compforge/repokit`; Python uses `compforge-repokit`. Both call native
`inspect` and `owner`, sharing the toolkit contract rather than the CLI JSON protocol.
Devloop retains workflow boundaries and managed-worktree preparation timing.

Each TypeScript policy operation shares one inspection promise per checkout, including in-flight
work and rejection. Python preparation passes one explicit catalog through the operation.
Validation planning and Makefile execution are owned by the Go CLI.
A new operation observes fresh metadata; `owner` includes
deleted paths. Discovery prefers manifests, then Makefiles with unknown language. No
repocli-specific repository configuration is needed. Fixture manifests such as
`testdata/corpus/go.mod` are not independent Components. Submodule contents belong to
their own repository inspection; a parent gitlink remains a parent-repository change.

Inspection is required for preparation and full/fallback validation: failure stops validation and
reports the dependency problem. It never produces a fabricated root Component or an
empty successful workset on failure. A successful inspection with zero Components is a valid
repository: validation is skipped without execution or passing stamps. Optional Board metadata can be unavailable while Git/review
state is still displayed. Environment preparation reports an inspection warning.

## Validation

Use `repocli validate` for incremental lint, test and build with RepoKit 0.113.0+.
`--base` supplies a comparison revision when needed. `--full` selects full scope.
`--check format,lint,test,build` adds a formatting pass before replanning.
`--plan` is read-only. The Go toolkit owns Makefile
parsing, plans, bounded execution, Component/check fingerprints and result reuse.

The AI selects validation scope and runs the CLI directly; commit hooks do not execute validation.
Automated repository queries prefer the CLI; SDKs cover operations without an equivalent CLI contract. Inspect the report before publishing code. See
[validation](../skills/validate/SKILL.md) and [repository-toolkit](../docs/repository.md).

Use `repocli validate history list/show` for retained executions, logs, slow cases and input evidence;
`validate --history` returns aggregate statistics. See
[history diagnosis](../skills/validate/references/spec.md#history-diagnosis) for query semantics.

## Installation and compatibility

Python entrypoints run through `<PLUGIN_ROOT>/scripts/python`. Its PEP 723 script
declares the toolkit requirement; the adjacent lockfile records the resolved
toolkit and transitive versions used for validation. uv owns the cached script environment,
outside both the plugin installation and the inspected repository;
it does not select the target project's virtual environment or uv configuration.
Python 3.11+ and uv are required. `DEVLOOP_PYTHON` selects a compatible interpreter.
Warm the environment before offline work:

```sh
<PLUGIN_ROOT>/scripts/python -c 'import repokit'
```

Update the pinned package version or immutable source revision in `devloop/scripts/_python.py`, then run
`uv lock --script devloop/scripts/_python.py`.
For the TypeScript library, use `npm update @compforge/repokit` in the plugin directory.
Validate the resulting dependencies before committing either lockfile. Keep the Python
lockfile in both Git and the npm package.


Install a compatible stable repocli release from [GitHub releases](https://github.com/compforge/repokit/releases)
outside validation, verify its published SHA-256 checksum, and put its binary on
`PATH`. Use repocli CLI 0.88.0 or later with output schema `"1.0"`. The AI may invoke another installed binary by
absolute path. Native toolkit operations do not require the CLI and never download or build it.
Python and TypeScript toolkit dependencies remain independently locked.
The shared user directory is explicit `home` / CLI `--home`, then `REPOKIT_HOME`, then `~/.repokit`.
Devloop uses the toolkit default and never supplies its `.devloop` workflow directory as RepoKit home.
Home bridges remote repository/PR facts and local clones/worktrees. Its resource records are
expiring caches and coordination data, not durable Forge facts. Devloop reads them through SDKs;
`repocli clean` owns global resource ordering, soft count budgets, active-operation protection
and lock reclamation. Devloop keeps no Home paths or parallel cleanup policy.

Use `repocli upgrade --check` (or add `--json`)
to discover updates and `repocli upgrade` to install the latest stable release.
Older installations can bootstrap from GitHub releases. Package-manager-owned
installations should use that package manager's upgrade command. Updating the CLI
does not update the TypeScript/Python libraries or their lockfiles.

## Command results and recovery

RepoKit owns the [CLI output contract](https://github.com/compforge/repokit/blob/main/docs/cli-output.md);
the guidance here covers its use in devloop workflows.

Use default text when a person or AI reads the result to decide the next workflow action.
Use explicit `--json` when a program needs to parse fields or filter results; non-TTY execution
and AI use alone do not require JSON. Text must retain the verdict, scope, gaps and evidence.
In JSON mode stdout contains one final command result; stderr contains progress and logs.
Capture the exit status and read the result even on nonzero exit. The field contract below
applies when parsing JSON; do not add JSON solely to read a validation or PR/cleanup summary.
`version --json` reports the product version at `data.version`; help and `--version` remain text.

The envelope has `schemaVersion`, `command`, `outcome`, `summary`, `diagnostics`, `data`,
`artifacts` and `cost`, plus `error` when the command cannot complete. Check schema `"1.0"`
and the expected command before interpreting `data`. Native SDKs return domain objects;
they do not return this envelope. Domain schema versions inside `data` are independent.
An unsupported schema, unknown outcome, missing or malformed result cannot authorize the
next workflow step; report the protocol failure. Do not fall back to the old raw report shape.

| Outcome | Workflow decision |
|---|---|
| `succeeded` | Check domain coverage and diagnostics before accepting evidence or proceeding. |
| `failed` | Preserve available `data` and diagnose the failed step before retrying. |
| `partial` | Report confirmed successes and remaining failures separately; do not replay completed actions. |
| `unknown` | Reconcile the target's current state before deciding whether to retry a write. |

Exit codes are 0 for command success, 1 for execution/domain failure or unknown results,
and 2 for argument errors. Exit status and result must agree; neither a parseable object nor
an exit code alone proves completion. `data: null` means no available result; `data: []` means
a known empty collection only after a successful query. Analysis can succeed with
`data.complete: false`; inspect its gaps without inventing a full-validation fallback.

Use `error.code` for classification and `op`, `subject`, `httpStatus`, `retryAt`, `uncertain`
and `hint` for context. `error` is optional: failed checks and partial batches can be fully
explained by `data` and diagnostics. Programs must not parse `message` or `summary` for control decisions.
Diagnostics carry severity/code/phase and may link evidence via a JSON Pointer into the
whole result (for example `/data/components/0/checks/1`). Preserve these links and any
successfully exported artifacts when reporting a failure.

`error.uncertain: true`, `outcome: unknown`, or interrupted output after a write requires
observation of the same repository, branch and target identity. A timeout/network code alone
never makes a write safe to retry. Honor an available `retryAt` before another remote attempt;
resolve authentication, access or argument problems at their source. Missing output must not
be interpreted as absence of side effects. PR-specific recovery is in
[PR management](../skills/git-ops/references/pr-management.md).

`--output <file>` on validation saves the whole command result, including failed rounds,
plans and history. File export is independent of stdout format: use
`repocli validate --output result.json` for a readable summary and full JSON evidence. Do not also redirect JSON stdout
to another copy of the result, or to the same path. Alternatively, use `--json > result.json`
without `--output` when only a file is needed. Successful export matches the JSON envelope,
not the raw ValidationReport; `artifacts` identifies the file. Repocli 0.93.0+ also prints its
path in text mode and defaults `--plan` / `--history` to text; add `--json` for field parsing.
Keep reports in ignored local state: they contain project output, and the caller owns retention. Export failure does not erase checks already
completed in `data`, but must be reported separately. Do not rerun checks solely to reconstruct
an export. Repocli owns execution identity and reuse; devloop does not import this result
into a commit gate or maintain another validation cache.

## Cost reporting

All durations are seconds. Report `cost.wallSeconds` as this invocation's elapsed time,
then use measured `cost.phases` and `cost.validation.steps` to identify expensive work.
For validation, report Component/check, scope, status, executed/reused, `executionSeconds`
and `lookupSeconds`; include the slowest steps and the result artifact when available.

`cost.validation.executionSeconds` and `lookupSeconds` are sums across checks, which may
run concurrently. A reused check has zero current execution cost; its historical
`data` check `durationSeconds` is not charged again. Zero cost alone does not prove a check ran
or passed. History totals belong to `data`, not this invocation's cost. Do not add parent
phases to their checks, subtract summed work from wall time to infer CLI overhead, or
invent timings for unmeasured lock/scan work. `wallSeconds` ends before final serialization
and output delivery. See [validation](../skills/validate/references/spec.md) for acceptance.

## Repository access

RepoKit owns Forge instance/provider, API host and credentials in `<home>/config.json`.
Devloop does not load access settings or inject token environment variables. SDK fallbacks use
RepoKit configuration; workflow configuration only selects the PR target repository.
This workflow requires Python RepoKit 0.31.0 and TypeScript RepoKit 0.26.0.
The lockfiles pin registry packages. Publish the required RepoKit version before releasing
this plugin. For joint development, build and pack the SDK, then install its tarball with
`npm install --no-save --package-lock=false <tarball>`; keep local paths out of the manifests.
TypeScript history queries use native `fs-ext` locking on Linux/macOS;
installation requires native build tooling.

## PR comments

Skills invoke `repocli pr comment` directly for list/show/create/reply/update/delete/resolve/unresolve; there is no
Python PR command wrapper. See [PR management](../skills/git-ops/references/pr-management.md#pr-comments)
for opaque IDs, platform capabilities and recovery. Review Verdicts and fix authorization remain
in devloop's review workflow; its SDK-backed execution is independent of the generic CLI entrypoints.
