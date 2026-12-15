---
name: trajectory
description: Show SessionView as text in chat or TUI (loop view or agent view), inspect JobView and outline Prompt View. Rank trajectories and jobs by score, observe metrics and smells, evaluate Good, Fast, Cheap, diagnose agent failures and avoidable work, and verify interventions. Includes coding agent analysis and rubrics.
---

# Trajectory Quality

## Operating model

**Observation → Evaluation → Diagnosis → Intervention → Verification**

Follow the question the user asks. A view or a metric can stand alone. When investigating a
failure, trace the outcome back to the relevant actions. When checking an intervention, return
to the same measures and criteria on new executions.

| Stage | Question | Example from a patch task |
|---|---|---|
| Observation | What happened? | Three test runs passed. All selected the same happy path. |
| Evaluation | Did the result and process meet the criteria? | The required edge case went unchecked. Repair correctness remains unknown. |
| Diagnosis | Where did the deviation arise, and why did it persist? | The selection filter excluded the edge case and the completion check accepted any green run. |
| Intervention | What change could address that cause? | Link the reported trigger to a check on the final revision. Report any check that could not run. |
| Verification | Did the change help on comparable work? | Compare trigger coverage, unsupported completion claims and independent repair results on matched bugs. |

The execution framework produces records. Trajectory Harness supplies analysis and reporting
mechanisms. This skill guides investigation using the consuming project's entrypoints, recordings
and criteria. Consult project instructions and [Quality concepts](../../CONCEPTS.md) for ownership,
capability states and evidence boundaries. Confirm available inputs and clarify material ambiguity.

Respect the requested scope. Inspecting a saved result does not authorize recollection,
reevaluation, rerunning the agent or changing behavior or evaluation assets.

### Domain-specific analysis

Choose the domain by the goal of the recorded work. For the current stage, use its general
guidance and any relevant supplement in `references/domain/<domain>/<stage>.md`. Each supplement
covers only the judgments or evidence specific to that work. When a stage has no supplement,
use the general guidance and project criteria directly. Keep thresholds, tool names and release
decisions with the project.

## Observation

Establish [evidence](references/observation/evidence.md) for the selected subject, snapshot,
recording scope and provenance. Use sufficient native records directly. Preserve the original
facts, including ATIF trajectories where applicable. Keep derived measurements, findings and
judgments separately linked to those facts.

| Request | Guide |
|---|---|
| Show a Job or explain its progress | [Job View](references/observation/job-view.md) follows goals, handoffs and delivery. |
| Show a SessionView, loop view or agent view | [SessionView text rendering](references/observation/session-view.md#sessionview-text-rendering) presents requests, responses and tool calls in chat or TUI. Use HTML when requested. |
| Show a prompt or compare prompt composition | [Prompt View](references/observation/prompt-view.md) outlines messages by role, sections, tools and changes across calls. |
| Quantify behavior | [Metrics](references/observation/metrics.md) specify what to count, the unit, denominator and missing coverage. |
| Find suspicious behavior | [Smells](references/observation/smells.md) describe patterns, impact to investigate and legitimate exceptions. |

Metrics and smells both belong to observation. A metric quantifies behavior. A smell draws attention
to a pattern in context. Neither alone establishes a defect or a cause. Distinguish analyst
observations from persisted Detector Findings. An open-ended audit can begin without a catalog.

For view requests, lead with the requested view. Use [identities and projections](references/observation/views.md)
when crossing perspectives. A Session can serve multiple Jobs and contain several loops. A Job
can select fragments of several Sessions. Follow explicit links, report gaps and avoid charging
shared calls twice.

For coding tasks, [observe the patch](references/domain/coding/observation.md) through localization,
planning, execution and testing. Use the domain metrics and smells to examine progress.

## Evaluation

Use [evaluation](references/evaluation/criteria.md) to apply project criteria, rubrics and independent
checks. Record the judgment, evidence, applicable scope and unknowns for each criterion.
An expensive success may satisfy the task and still merit investigation. A run-level verdict
requires a declared policy.

For score design, ranking or comparing high and low scoring examples, use
[trajectory and Job scoring](references/evaluation/scoring.md). The project chooses the policy,
Quality Harness computes it, and the report shows contributions and links to evidence.

For bug fixes, [evaluate the patch and its verification separately](references/domain/coding/evaluation.md).
A missing check can leave correctness unknown even when the verification process clearly fell short.

### Good, Fast, Cheap for agents

Assess the same work across the Agent 效果—速度—成本铁三角.

| Dimension | Question |
|---|---|
| Good | Did the delivered result meet the goal correctly, sufficiently and usefully? |
| Fast | How long until the required result reached its recipient? |
| Cheap | Which model, tool and other resources did that outcome consume? |

Report completion and evidence coverage alongside all three. A quick abort can save tokens while
losing the result. Independent verification may justify extra calls. Removing avoidable work can
improve all three. Use project priorities for trade-offs.

## Diagnosis

Use [diagnosis](references/diagnosis/investigation.md) to select examples and counterexamples, investigate an
unexpected pattern or test a hypothesis. Trace the affected result back to the earliest supported
deviation and forward through missed corrections to delivery. Inspect what reached the model,
what each action returned and what changed in the next decision. Include recovered failures.
Separate supported causes from competing explanations and state what could disprove them.

For coding tasks, [trace the failure](references/domain/coding/diagnosis.md) through the diff,
selected tests and assertions to separate a broken patch from a weak check.

## Intervention

When asked to optimize, [choose one problem](references/diagnosis/investigation.md#choose-one-next-problem)
without dropping other material findings. Match the change to the supported mechanism and predict
how behavior should change. Check project-owned criteria or infrastructure when the evidence
points there.

| Evidence to investigate | Guide |
|---|---|
| Conflicting objectives, policy or decision rules | [Instructions](references/intervention/instructions.md) |
| Request growth, missing evidence, compact or retention | [Context](references/intervention/context.md) |
| Argument errors, overlapping capabilities, granularity or feedback | [Tools](references/intervention/tools.md) |
| Budgets, retries, convergence, recovery, concurrency or handoffs | [Agent loops](references/intervention/loop.md) |

## Verification

Use [controlled comparisons](references/verification/experiments.md) to test one principal change. Re-scoring
fixed evidence tests changes to an evaluator. To verify an agent change, compare new executions
on aligned inputs with stable criteria. Check the predicted behavior, Good, Fast, Cheap, completion
and evidence coverage. Report trade-offs and remaining uncertainty.

## Reporting

For diagnosis, lead with the conclusion and supported Good, Fast, Cheap assessment. Cover failures,
redundant work and execution evidence. Show expected behavior, actual inputs and outputs, downstream
decisions, impact, supported cause and uncertainty. Distinguish confirmed redundancy, suspected
low-value work and unresolved attribution. Estimated avoidable cost remains a hypothesis until measured.

Tie claims to scoped Node or step references, native records and artifact paths. Include relevant
revision, snapshot, time or input scope, selected components, denominators and coverage. Distinguish
no issue found within scope from insufficient evidence. Separate proposed changes from measured
results. Keep project evidence private and retain authorized artifacts beside project evaluation
assets. Promote only demonstrated reusable patterns to this skill.
