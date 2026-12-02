# Branch

```bash
<PLUGIN_ROOT>/scripts/python <PLUGIN_ROOT>/scripts/branch.py create <name> [--repo <name|path>] [--target <branch>]
```

Use the printed `checkout=<absolute path>` for every subsequent edit, check and commit.
New work uses the primary checkout when available. Concurrent writers and unrelated local edits get a named linked worktree with Depot preparation. A requested branch already checked out resumes in place when available.

Creation starts from freshly fetched `origin/<target>` and claims the checkout for this session.
Use `--base <ref>` for intentional stacking; the current checkout is not the default baseline.

A clean tree is required unless existing changes intentionally belong to the new branch
(`--carry-changes`). An existing branch elsewhere is not silently resumed or rewritten.
Request an explicit [managed worktree](worktree.md) when the task requires isolation.

The workflow delegates Git creation, remote-base refresh and change preservation to
`repocli git branch create` (CLI 0.74.0+). If carry fails after checkout, the new branch
and its devloop context remain selected. Inspect the exact retained stash and
`repocli git branch status <name>` before recovery; do not rerun create or stash apply blindly.
