---
name: review
description: 'Manage on-demand devloop review runs and published GitHub/GitLab findings: inspect or run review, verify findings, record Verdicts, fix issues, resolve threads, or report missed findings. Use for surfaced Review context, review findings/comments, adjudication, or 打标. For direct code/architecture review without devloop artifacts, use code-taste.'
---

ReviewRun → Finding → Verdict → Handling → thread resolution.
A Verdict records validity/severity; it does not mean the issue is fixed or the thread resolved.

Use `<PLUGIN_ROOT>/scripts/python <PLUGIN_ROOT>/scripts/review.py` below; `<PLUGIN_ROOT>` is
`${CLAUDE_PLUGIN_ROOT}` on Claude Code and `${PLUGIN_ROOT}` on Codex, TRAE CLI and OpenCode V2 (TRAE also accepts `${CLAUDE_PLUGIN_ROOT}`). On DSH, use `$DSH_PROFILE_DIR/node_modules/@compforge/devloop`. On Antigravity, use the installed devloop path from `agy plugin list --json`. The CLI owns Forge encoding
and durable Verdict replies; do not hand-write `ccr:label=` or edit local ground-truth datasets.

## Inspect or run

Use the review engine when the user or project requires it, or when the change risk warrants it
(e.g. a permission boundary or a data migration). A commit, push or PR/MR operation alone does
not require a run. `run` reviews the entire branch diff and can **publish comments to an open
PR/MR** as findings arrive, including a summary for incomplete coverage. Confirm publication is
authorized before running. `--background` supplies requirement context. The command runs synchronously.

Check the intended checkout and full HEAD against the requested revision or PR/MR head first.
Read `status` for the same checkout. Reuse an active run or a complete result for that exact SHA
unless a fresh run is required. Never start a duplicate while review is in progress.

```bash
<PLUGIN_ROOT>/scripts/python <PLUGIN_ROOT>/scripts/review.py status --repo <path>
<PLUGIN_ROOT>/scripts/python <PLUGIN_ROOT>/scripts/review.py run --repo <path> [--background '<context>']
```

Inspect the final status even when the command succeeds. Report skipped, failed, stale or incomplete
coverage accurately. A result for a different SHA does not cover the target. Surfaced results are
advisory. Verify findings against the diff and only change code when asked to fix or process them.

## Adjudicate and handle

```bash
<PLUGIN_ROOT>/scripts/python <PLUGIN_ROOT>/scripts/review.py findings <n|url> [--pending]
repocli pr comment show <n> <comment-id> --repo <path> --json
<PLUGIN_ROOT>/scripts/python <PLUGIN_ROOT>/scripts/review.py label <n> <comment-id> [--fp <fingerprint>] <verdict> --reason '<evidence>'
<PLUGIN_ROOT>/scripts/python <PLUGIN_ROOT>/scripts/review.py resolve <n> <comment-id> [--fixed]
```

Read the full finding and replies, then verify against the actual diff and execution path.
`review findings` prints the public Comment ID. For a summary entry, copy the ID and the accompanying `--fp` selector into `review label`. Repocli reads the containing comment by ID.
Use `repocli pr comment list <n> --repo <path> --json` for the flat comment inventory and
follow `reply_to_id` for structural replies. Pass the same explicit `--target-repository`
to repocli when reviewing a fork destination. See the
[comment contract](../git-ops/references/pr-management.md#pr-comments) for capabilities and recovery.
Each fingerprinted summary entry receives its own Verdict. Shared summary comments stay open;
thread resolution applies only to standalone findings. The label command records its exact target in Forge comment
metadata, using a standalone comment when native replies are unsupported. This relationship
survives Home cleanup and does not rely on a platform preserving an exact reply parent.

| Verdict | Meaning |
|---|---|
| `important` | Valid, substantive defect |
| `minor` | Valid, small defect |
| `debatable` | Uncertain judgment or defensive suggestion |
| `wrong` | False positive, supported by counter-evidence |
| `repeat` | Same issue already delivered in an earlier comment on this PR/MR; cite it |

A behavior predating the diff is `wrong` with `#out-of-diff` attribution evidence.
An already fixed valid defect remains `important`/`minor`.

For standalone `wrong`/`repeat`/`debatable` findings, record the reason and resolve without a code fix.
For `important`/`minor`, leave the thread open until an authorized fix is validated and published
through [git-ops](../git-ops/SKILL.md), then resolve with `--fixed`.

`--pending` means no Verdict. Empty pending output completes adjudication only. For a fix request,
also check all relevant findings and thread states: report published fixes, resolved threads,
and any valid issues still outstanding. Review never merges the proposal.

## Report a missed finding

```bash
<PLUGIN_ROOT>/scripts/python <PLUGIN_ROOT>/scripts/review.py missed <n> --path <file> --line <line> --reason '<evidence>'
```
