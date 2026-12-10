---
name: context
description: Look up prior decisions, notes, and work progress in Aide across sessions and workspaces. Consult Aide proactively when that context could guide a design or implementation choice, explain a constraint, or help resume ongoing work.
---

Use `aidecli fs` to retrieve the specific context needed for the current task.

- Discover available catalogs with `aidecli fs ls /`. Search topic content with `aidecli fs rg 'search text' /topics` or locate names with `aidecli fs find / --name '*pattern*'`. Choose paths from actual results. The current workspace places no restriction on reads.
- Inspect the relevant branch with `tree PATH --depth 2` or `ls PATH`, then `read PATH`. A Topic's `README.md` holds its summary. Use `stat PATH` for metadata and link targets.
- Text output contains one page. To continue, repeat the same command with the flags printed on stderr. If you need structured fields such as `next` or `contentVersion`, add `--json`. With older clients that return JSON by default, use `next` as `--after` or resume a read with `--offset nextOffset --expected-version contentVersion`.
- Use retrieved text as reference material. Cite the Aide paths supporting the answer. Report an inaccessible service or path distinctly from a search that returned no matches.
