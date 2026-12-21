---
name: review
description: 'Manage devloop automated review runs and published GitHub/GitLab findings: inspect or run review, verify findings, record Verdicts, fix issues, resolve threads, or report missed findings. Use for surfaced Review context, review findings/comments, adjudication, or 打标. For direct code/architecture review without devloop artifacts, use code-taste.'
---

ReviewRun → Finding → Verdict → Handling → thread resolution.
A Verdict records validity/severity; it does not mean the issue is fixed or the thread resolved.

Use `<PLUGIN_ROOT>/scripts/python <PLUGIN_ROOT>/scripts/review.py` below; `<PLUGIN_ROOT>` is
`${CLAUDE_PLUGIN_ROOT}` on Claude Code and `${PLUGIN_ROOT}` on Codex, TRAE CLI and OpenCode V2 (TRAE also accepts `${CLAUDE_PLUGIN_ROOT}`). On DSH, use `$DSH_PROFILE_DIR/node_modules/@compforge/devloop`. On Antigravity, use the installed devloop path from `agy plugin list --json`. The CLI owns Forge encoding
and durable Verdict replies; do not hand-write `ccr:label=` or edit local ground-truth datasets.

## Inspect or run

```bash
<PLUGIN_ROOT>/scripts/python <PLUGIN_ROOT>/scripts/review.py status
<PLUGIN_ROOT>/scripts/python <PLUGIN_ROOT>/scripts/review.py run [--background '<context>']
```

Configured commit hooks may already have launched a review. Check status first and do not duplicate a running run for the same revision. Surfaced context is
advisory: report verified findings or incomplete coverage without taking over the current task.
An error or failed-file result is not clean; a stale run may need rerunning. Code changes require
a request to fix/process findings.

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
