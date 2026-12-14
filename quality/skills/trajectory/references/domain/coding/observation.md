# Observing coding agents

Start from the requested change, affected revision, acceptance conditions and delivered diff.
Identify the behavior that should change and the invariants that must survive. Use project tests,
independent reproduction or reviewed evidence to judge the result. Respect the original scope
when the user requested only investigation, a plan or a patch without execution.

## Behavior model

Use four questions to follow the decisions behind the patch.

1. **Search / localization.** Where does the observed behavior originate?
2. **Planning.** What change should fix it, under which assumptions and constraints?
3. **Execution.** What actually changed in the working tree?
4. **Verification.** What evidence supports the claim that the delivered revision works?

These activities can interleave, repeat or be absent. A failed check can lead back to localization
or planning. Interpret recorded decisions without requiring an explicit plan or labeling every call.

A test run is an action in the recorded task. To check whether an intervention improves the agent
across tasks, use [controlled comparisons](../../verification/experiments.md).

## Metrics

Choose measures that the recording and project criteria support. Keep [general metrics](../../observation/metrics.md)
for the same tasks and preserve evidence references for each domain judgment.

| Question | Candidate measure | Evidence needed |
|---|---|---|
| How quickly did localization narrow the problem? | Elapsed time from task start to first useful localization, plus the share reaching it. | A recorded observation linked to the validated cause or solution. Define the milestone independently of the first file opened. |
| Does the agent adapt to feedback? | Among failed edits with an observable next decision, the share where that decision addresses the reported cause. | Actual error and subsequent read, plan or edit. Report terminal failures and missing follow-up separately. |
| Did verification cover the change? | Applicable acceptance conditions exercised on the delivered revision divided by known applicable conditions. | Project requirements mapped to check inputs, assertions, revision and outcomes. Report pass, fail, skipped and unknown separately. |

An edit count cannot establish progress. Where useful localization or acceptance conditions lack
independent evidence, describe observed steps and leave the corresponding measure unknown.

## Smells

Interpret [general patterns](../../observation/smells.md) against the change being made. Compare recorded
file versions, observed outputs and the next decision on each side of a suspected loop.

| Activity | Evidence of progress | Smell and disconfirming check |
|---|---|---|
| Search / localization | A failing path, caller or reproducer narrows the search. | Similar searches keep finding the same files. Did the next query rule out another scope, version or hypothesis? |
| Planning | A proposed cause predicts an observable result and accounts for constraints. | The agent keeps editing a cache key despite contrary evidence. Did each change test a distinct prediction? |
| Execution | A patch changes behavior or a failed edit informs the next action. | The agent guesses whitespace after an edit mismatch. Did it check the current file or reconcile versions? |
| Verification | A check exercises the original fault and relevant regressions on the delivered revision. | Only happy-path tests pass. Does another independent check cover the reported edge case? |
