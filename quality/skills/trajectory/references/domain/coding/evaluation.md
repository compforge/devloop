# Evaluating a bug fix

Adapt this example [rubric](../../evaluation/criteria.md#evaluation-roles-and-evidence) to a bug fix.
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
