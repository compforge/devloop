# Worktree

For new tasks use the [branch command](branch.md). When explicitly requesting isolation, run the managed helper:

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
