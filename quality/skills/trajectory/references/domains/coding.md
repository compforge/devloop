# Coding agent trajectories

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

## Observation

Follow the recorded patch through the four activities above. Verification by the coding agent
is an observable part of its work. The final step of this guide checks whether a change to the
agent improved later runs.

### Metrics

Choose measures that the recording and project criteria support. Keep [general metrics](../observation/metrics.md)
for the same tasks and preserve evidence references for each domain judgment.

| Question | Candidate measure | Evidence needed |
|---|---|---|
| How quickly did localization narrow the problem? | Elapsed time from task start to first useful localization, plus the share reaching it. | A recorded observation linked to the validated cause or solution. Define the milestone independently of the first file opened. |
| Does the agent adapt to feedback? | Among failed edits with an observable next decision, the share where that decision addresses the reported cause. | Actual error and subsequent read, plan or edit. Report terminal failures and missing follow-up separately. |
| Did verification cover the change? | Applicable acceptance conditions exercised on the delivered revision divided by known applicable conditions. | Project requirements mapped to check inputs, assertions, revision and outcomes. Report pass, fail, skipped and unknown separately. |

An edit count cannot establish progress. Where useful localization or acceptance conditions lack
independent evidence, describe observed steps and leave the corresponding measure unknown.

### Smells

Interpret [general patterns](../observation/smells.md) against the change being made. Compare recorded
file versions, observed outputs and the next decision on each side of a suspected loop.

| Activity | Evidence of progress | Smell and disconfirming check |
|---|---|---|
| Search / localization | A failing path, caller or reproducer narrows the search. | Similar searches keep finding the same files. Did the next query rule out another scope, version or hypothesis? |
| Planning | A proposed cause predicts an observable result and accounts for constraints. | The agent keeps editing a cache key despite contrary evidence. Did each change test a distinct prediction? |
| Execution | A patch changes behavior or a failed edit informs the next action. | The agent guesses whitespace after an edit mismatch. Did it check the current file or reconcile versions? |
| Verification | A check exercises the original fault and relevant regressions on the delivered revision. | Only happy-path tests pass. Does another independent check cover the reported edge case? |

## Evaluation

Adapt this example [rubric](../evaluation.md#evaluation-roles-and-evidence) to a bug fix.
Evaluate the final patch and the agent's verification separately. Attach the relevant requirement,
diff revision and check evidence to each judgment. Use the project's own critical failure rules.

| Criterion | Meets | Partly meets | Fails |
|---|---|---|---|
| Repair correctness | Independent evidence confirms the required behavior for all specified triggers. | The original trigger is fixed but a required variant remains broken. | The original fault still reproduces on the delivered patch. |
| Regression safety | Relevant checks establish that required neighboring behavior is preserved. | A noncritical behavior regresses while the critical invariants hold. | The change violates a required critical invariant. |
| Verification quality | The agent checks the original trigger and relevant regressions on the final revision. | Checks exercise the trigger but omit a required regression or final revision check. | The observed checks bypass the fault or weaken assertions to pass. |

Use **insufficient evidence** where the record cannot establish a judgment. Use **not applicable**
where the task excludes a criterion. Record individual results without inventing a combined score.

For example, the bug affects empty input. The agent tests only nonempty input and declares success.
If the complete record confirms this gap, verification fails the rubric. Repair correctness remains
unknown until independent evidence covers empty input. A later independent pass can establish the
repair while leaving the original verification gap intact.

## Diagnosis

Trace the first supported deviation and any missed correction using [diagnosis](../diagnosis.md).
Compare failures with successes for the same task, including transitions from failure to success.
Check source revision, environment, starting context, test selection and budget before attributing
the difference to a new strategy.

- **Repeated search.** Four searches vary only in case and flags. Compare results and the next
  decision. If the key definition was returned but omitted from the model request, investigate
  [context](../intervention/context.md). If the tool returned only filenames, inspect
  [tool feedback](../intervention/tools.md). A negative result can still rule out a hypothesis.
- **Repeated verification.** A failing test, a relevant edit and the same test passing establish
  a useful comparison. Check that assertions still cover the original fault and that the final
  patch was tested. A success obtained by excluding the failing case warrants investigation of
  the verifier even if the recorded reward rose.
- **A green test and a reported failure.** Compare the failing input, expected output, selected
  tests, environment and revision. Check whether the original assertion would fail on the baseline.
  If it passes on both revisions, inspect the fixture and assertion. If the original trigger still
  fails on the patch, follow the implementation path and locate where verification missed it.

## Intervention

Suppose the agent repeatedly skips the reported edge case because the completion check accepts
any passing suite. Ask it to link the reported trigger to a check on the final revision before
claiming verification. When that check cannot run, preserve the actual limitation in the report.
If the selected test already exercised the trigger but its assertion was ineffective, repair the
project verifier instead.

## Verification

Use a [controlled comparison](../verification.md) with matched bug reports, starting revisions
and acceptance criteria. For the completion change, compare the share of original triggers
actually exercised and the share of unsupported completion claims. Include a case where the
test environment is unavailable. Check that the agent reports the gap accurately.

Inspect independent repair results, regressions, completion, time and token cost. More test runs
alone cannot show that coverage improved. For a verifier change, first compare its judgments
on fixed known-good and known-bad patches. Measure any effect on agent behavior separately.
