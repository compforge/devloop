# Worktree

## Choose one checkout per writer

Check the assignment, current writers, local edits, branch and exact base commit.
Reuse the primary checkout when it is available and suitable. It can serve as the
integration target and avoids preparing another dependency environment. Serialize
edits there when independent work would cost more to integrate than it saves.

For a new task use the [branch command](branch.md). When the primary is occupied
or the task needs isolation, the writer can create their own linked checkout.
Agree on a common committed HEAD before parallel work. Use the branch command
with `--base <commit>` for a pinned base. For explicit isolation on the default
base, run the managed helper:

```bash
<PLUGIN_ROOT>/scripts/python <PLUGIN_ROOT>/scripts/checkout.py <repo> --worktree <tag>
```

The helper calls `repocli worktree ensure --owner <id>` for an identified session. The tag is a single directory name,
independent of the Git branch. RepoKit resolves the primary checkout and places the worktree
at `<primary-checkout>/.worktrees/<name>`, including when the repository is selected through
a symlink or linked checkout. Use `data.checkout` as the working directory.

Require a succeeded or partial envelope, `data.confirmed=true`, `data.writerClaimed=true` for the requesting session, matching name/branch and an
absolute `data.checkout`. `created` refreshes the remote base before creation; `resumed`
checks out an existing branch; `reused` verifies the registered checkout. Existing work is
preserved. An unknown result requires observation before retry.

RepoKit applies this clone's retention policy when `created` or `resumed` adds a checkout.
`reused` leaves other worktrees alone. Keep a confirmed checkout on maintenance warnings.
RepoKit ensure registers confirmed checkouts and reports registration diagnostics. RepoKit home
contains repository state; `.devloop` contains workflow and session state.

Confirm HEAD with `git rev-parse HEAD` in each checkout before editing. A newly
fetched branch can have moved. Share the absolute checkout, branch, base and
owned scope with collaborators. If bases differ, settle the baseline first.
Keep the integration target in the same clone. A contribution already in the
target stays there.

## Hand off a checkout

Check `repocli worktree writer status --repo <checkout> --json`. Before a
handoff, freeze edits, finish pending writes and record the exact selection,
tree and checks. The current writer releases its own claim and the next writer
claims the checkout with its own session identity. Devloop uses
`<harness>:<session_id>`. Confirm each result before proceeding.

```bash
repocli worktree writer release --repo <checkout> --owner <outgoing-owner> --json
repocli worktree writer claim --repo <checkout> --owner <incoming-owner> --json
```

Never borrow another session's claim or displace a busy writer. Recheck the
checkout and snapshot after the transfer. A read-only source can stay claimed
and frozen until integration is confirmed. Preserve source checkouts and avoid
maintenance that could reclaim uncommitted work.

## Integrate uncommitted contributions

Use RepoCLI 0.122.0 or newer. Both registered checkouts must be on local
branches at the same commit. The source is a linked worktree name. The target
is the checkout passed to `--repo`. Choose the primary checkout as target
when it contains a contribution. Keep both sides stable during each operation.

1. Inspect overlap early and again when contributions are ready.

   ```bash
   repocli worktree overlap --repo <checkout> --json
   repocli worktree overlap primary api --repo <checkout> --json
   ```

   Omit names for all pairs or pass two checkout names. Inspect shared files,
   overlapping base hunks, qualified symbols and directional dependencies.
   Check `data.complete`, each pair's `complete` and `data.diagnostics`.
   Incomplete coverage can hide risks. Overlap is advisory. The snapshot
   digests here cannot be used as Git tree IDs.

2. In the source, pin the agreed selection using the full `data.tree` from
   a commit plan. Repeat `--file` for each path including new files. For all
   tracked edits use `--mode tracked` without file flags, which omits untracked
   files. Use the identical selection for preview and apply.

   ```bash
   repocli git commit plan --repo <source> --mode files --file src/api.go --file src/new.go --json
   ```

3. As the target writer, preview and integrate one frozen source at a time.

   ```bash
   repocli worktree merge api --repo <target> --mode files --file src/api.go --file src/new.go --tree <source-tree> --dry-run --json
   repocli worktree merge api --repo <target> --mode files --file src/api.go --file src/new.go --tree <source-tree> --owner <target-owner> --json
   ```

   Require preview status `ready`. Check `data.source.tree`, `data.paths` and
   the proposed `data.tree`. The pin protects the source selection only.
   Recheck the target before applying. Use your own target claim and omit
   `--owner` for an unclaimed target. Confirm `applied` and `data.applied=true`.
   Only target working files change. Both HEADs, real indexes and source
   files stay intact.

   On `conflicted`, inspect `data.conflicts`. Neither checkout was updated.
   Reconcile intent on the target or request a revised contribution and pin it
   again. On `blocked` or changed inputs, resolve the cause before continuing.
   On `unknown`, inspect the target and `data.paths` for partial writes before
   deciding how to recover. Never retry blindly.

4. Inspect the full integrated diff and every new path. The target side of a
   merge uses tracked files. Earlier additions can still be untracked and
   can block later additions. Create a fresh commit plan in files mode for
   the complete intended result, including all new files. Verify that exact
   candidate before delivery. Keep commit, push and PR authorization separate.

## Dependency preparation

Use the current checkout's dependency environment. Worktrees share package-manager caches;
`node_modules`, Python virtual environments and editable installs belong to each checkout.
The plugin's `scripts/python` environment is separate from the inspected project's environment.

Creating or reusing a checkout, reading sources and editing files require no Depot setup.
Reuse a working environment. When a check or local command needs missing or outdated
dependencies, prepare only its Component. RepoKit runs the local Makefile's `depot`
target if declared and otherwise uses the detected package manager and lockfile.

```bash
repocli depot prepare --repo <checkout> --component <root> --timeout 10m --json
```

`depot inspect` provides read-only diagnostics. `validate` runs checks against the prepared
environment. RepoKit owns Bin fingerprints, installation locks, receipts, shared-Bin deduplication
and phase costs; see [Component resources](../../../docs/repository.md#component-与依赖资源).
The CLI timeout bounds the round; the Python process adapter allows another ten seconds for
termination and result serialization.

## Task naming

This helper selects the name, `worktree-<tag>` branch, and base; RepoKit
owns placement and lifecycle. Reuse a name only for the same work. Task/session ownership
belongs to devloop. Updating a branch baseline uses the [rebase workflow](rebase.md).
