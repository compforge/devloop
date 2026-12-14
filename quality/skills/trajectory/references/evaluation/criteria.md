# Evaluating Session and Job behavior

Start with fixed observations and the project's goals. Follow [Quality concepts](../../../../CONCEPTS.md)
for shared result states, [views](../observation/views.md) for subject identity and
[evidence](../observation/evidence.md) for source and snapshot boundaries.

Use [metrics](../observation/metrics.md) to quantify effect, speed and cost. Select the rubric that fits the
[domain](../../SKILL.md#domain-specific-analysis) and confirm which criteria the project actually
adopted. Keep each judgment separate from its source trajectory. Record the criterion and evaluator
versions, applicability, score or verdict and scoped evidence references. A low score selects a
candidate for investigation. Use [experiment controls](../verification/experiments.md) to compare
runs under equivalent conditions.

## From observation to judgment

A measurement such as four searches describes quantity. A repeated search with unchanged results
is a smell. To judge it, identify the question each call had to answer and the criterion in force.
A required independent check may justify the cost. An explicit search budget can be violated even
when the task succeeds. Without a relevant criterion, report the observation and uncertainty.

## Evaluation roles and evidence

Define Good from the business goal before choosing an evaluator. **Golden metrics are
business-specific:** customer support may prioritize correct issue resolution, while code review
may prioritize valid, actionable findings and coverage of relevant defects. Shared dimensions such
as correctness and completeness are prompts for defining criteria, not a universal metric set.
The consuming project owns its criteria, references, thresholds and any aggregation policy.

A **Rubric** makes those criteria judgeable: specify the evaluated outcome or process behavior,
what counts as meeting, partly meeting or failing the criterion, and the evidence needed for each
judgment. Keep insufficient evidence distinct from failure and not-applicable. Preserve individual
criteria and any critical failure rules; weighted totals are optional and require an explicit
business policy. AI can draft a rubric, but domain review and representative examples and
counterexamples should establish whether it reflects the intended behavior.

Use code for criteria that can be checked deterministically and semantic judgment where needed;
an LLM judge is not inherently more accurate. Record rubric and evaluator versions separately from
the agent generation and Dataset versions. Repeated judging can reveal variability but does not
remove systematic bias. A rubric explains which criterion fell short; use
[dependency-based diagnosis](../diagnosis/investigation.md#trace-effect-loss-to-its-cause) to investigate where and
why that deviation arose and escaped correction.

The Harness can run these components together. Their outputs play different roles in the workflow.

| Stage | Role | Output | Meaning |
|---|---|---|---|
| Observation | Measurer | Measurement | Deterministic facts such as observed calls, usage or duration. |
| Observation | Detector | Finding | An evidenced pattern worth investigating; possible causes remain hypotheses. |
| Evaluation | Verifier | Evaluation | Judgment against an explicit criterion, with verdict or score. |
| Evaluation | Policy | Run-level Verdict | A declared decision based on results and coverage. |

Detectors and Verifiers may concern effect or cost and use hard or soft rules. Code, an LLM or an
agent can implement either role. Measurements are derived inputs to their reasoning. Findings and
judgments do not change observed execution status or become supervision for the same run.

Keep source action failures, business outcomes and evaluation execution states distinct. A recovered
tool error remains an observed error even when the Job completes. An evaluator exception is an
analysis error; not-applicable and missing results are not zero scores. A Detector returning no
Findings supports only its successfully inspected scope. Findings are not release gates unless a
Policy explicitly uses them; without a Policy, report an analysis rather than a release pass.

Record available, selected and successfully executed components separately, with versions, settings
and coverage. Use scoped Node references for evidence rather than positional numbers in a flattened
sequence. Batch tables use one declared grain, such as Job snapshots or Session windows; relate
those tables by identity rather than mixing their rows or denominators.

## Interpret results

Check source/build issues, unmatched annotations, scope and measurement coverage before scores.
Then reconcile selected evaluation components with their persisted results. Check effect regression,
execution health and recovered action errors before subtler patterns, using
[Diagnosis](../diagnosis/investigation.md) for prioritization and counterexamples.

Compare totals and normalized values: volume can increase spend while cost per input improves.
Preserve target (what is evaluated), category (effect/cost) and rule type as independent dimensions.
State label denominators: wrong-label share among reviewed results is not whole-system accuracy.
Sparse labels support only the covered conclusion; missing delivery or terminal evidence remains
unknown. Check generation versions and available model, tool, feature and environment dimensions
when comparing cohorts; a Dataset or evaluator version does not identify the agent that ran. Separate observed causes, plausible explanations and disconfirming evidence in the report.
