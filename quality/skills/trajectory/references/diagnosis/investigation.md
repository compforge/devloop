# Diagnosing trajectory problems

Use this method to diagnose failures, investigate redundant overhead, and connect conclusions
to execution evidence. Cover the material issues within the requested analysis scope.

When the user asks what to optimize next, additionally use "Choose one next problem" to select
one bounded issue with a measurable signal and enough evidence to justify an experiment.
That selection does not replace the diagnostic summary.

## Select an audit approach

- **Open-ended audit.** Start with the goal, outcomes and decisions before consulting a list of
  known patterns. Compare representative and unusual executions. Ask where the paths diverge,
  what evidence changed and what the existing metrics miss. Record unexpected patterns separately.
- **Hypothesis-driven audit.** State the suspected mechanism, its prediction and a counterexample
  that would weaken it. Compare affected and unaffected runs under comparable conditions. Consult
  [trajectory smells](../observation/smells.md) for alternatives and check the actual next action.

Use either approach on one execution within its evidence limits. Across versions, pair stable inputs
and include improvements as well as regressions. For a failure that became a success, locate the
first useful change in strategy and check whether the task, verifier or available budget changed.
For two successes, compare unnecessary effort and coverage. Targeted sampling reveals mechanisms
but cannot establish prevalence in the full population without a suitable denominator.

Use the [domain guide](../../SKILL.md#domain-specific-analysis) to identify evidence of task progress and competing explanations.

## Inspect progress

Follow the actual sequence of context preparation, model decision, tool execution and retained
observations. A source-recorded Turn is a useful interaction boundary when present; otherwise use
observed calls and Operations without inventing turns. Tool batches, retries and compact calls need
not be separate turns. Progress can be new evidence, reduced uncertainty, a decision, verification
or delivery. Activity alone does not establish progress.

For a slow or expensive execution, build an evidence table before recommending changes. Use
source-recorded Turns where available, otherwise scoped call or Operation references. Apply the
shared [cost attribution rules](../observation/metrics.md#cost-attribution) when work spans Jobs or Sessions:

| Turn / Node reference | New information | Retained context | Input/output tokens | Model/tool time | Action and actual result | Decision advanced |
|---|---|---|---|---|---|---|

Use the request actually sent to the model. Distinguish duplicate content within
a request, useful evidence retained across turns, and obsolete exploration.
A successful tool status does not prove that the requested evidence was
obtained; inspect the returned content.

Label each proposed optimization as confirmed redundancy, suspected low-value
work, or an unresolved attribution question. State the expected saving, the
evidence that must survive, and the effect guardrail for the experiment.

Apply [trajectory smells](../observation/smells.md) to both failed and successful work. Record the observable
pattern before naming the mechanism. Keep occurrence counts, affected share, attributable cost,
outcome correlation and counterexamples where available. A recurring pattern can become a
Detector when it can be reproduced independently of its assumed cause.

## Establish the diagnostic scope

Apply [evidence requirements](../observation/evidence.md#fix-the-evidence-boundary) and
[evaluation rules](../evaluation/criteria.md#interpret-results) before ranking problems. If missing provenance,
coverage or comparable inputs materially changes the conclusion, treat evidence quality or experiment
design as the immediate problem rather than optimizing against an unreliable signal.

Effect regression is a leading diagnostic signal when comparable workloads deteriorate under the
same criterion. Investigate the decisions and actions behind the change; use the
[experiment controls](../verification/experiments.md) to distinguish a generating-version
regression from a change in workload or annotation coverage.

## Trace effect loss to its cause

Good diagnosis explains whether the result met the goal and how a deviation reached that result.
Use a graph perspective: actions consume and produce evidence, intermediate judgments and delivered
artifacts. Follow those dependencies across Job, Session and Prompt views, expanding the branches
needed to explain the outcome. Existing records and explicit references can support this reasoning;
a persisted graph or a new view is not a prerequisite.

1. **Anchor the deviation:** establish the expected behavior and affected outcome using project
   requirements or independent checks. The agent's own verdict is an output to inspect.
2. **Trace backward from the outcome:** identify the decisions and inputs that produced it, then
   follow their recorded sources. Inspect the actual request in Prompt View and the relevant
   calls in Session View. Keep the identity and version of a claim or artifact through handoffs;
   distinguish evidence available to read, actually present in a request, and cited in a decision.
   Temporal proximity alone does not establish a dependency; mark missing links explicitly.
3. **Inspect what changed at each step:** compare consumed evidence with the resulting judgment
   or artifact. Look for facts lost during selection or compression, omitted conditions,
   uncertainty promoted to certainty, stale versions, and corrections absent from the delivered
   content. Locate the earliest supported deviation on a path to the affected outcome and, where
   available, the preceding correct state.
4. **Follow propagation and correction:** trace forward to establish how the deviation affected
   delivery. Inspect relevant review, retry, recovery and handoff steps: did they correct it,
   amplify it, or allow it to pass? Identify both where the error arose and where an opportunity
   to correct it failed. An earlier error may be unrelated or already corrected; later recovery
   can limit duration while leaving an earlier loss or irreversible side effect intact.
5. **Explain the mechanism and owner:** distinguish unavailable evidence, context loss, a decision
   inconsistent with visible evidence, execution failure and delivery failure. Relate the
   supported mechanism to instructions, context policy, tool contracts, loop or orchestration.
   Preserve contrary evidence and separate recorded dependencies from inferred causal explanations.
   State missing links and an observation or bounded experiment that would distinguish competing
   causes; execute it only within the requested scope. If the origin is unobserved, report the
   earliest visible deviation and root-cause hypotheses without inventing a unique cause or hidden
   model reasoning.

For example, a review may propose "the failure is permanent", while a later assessment recognizes
that the next successful pass restores the state, approves the original claim, and delivery retains
"permanent". Inspect both the initial overstatement and the failed correction: a corrected assessment
reason does not prove that the approved or delivered claim was corrected. If the recovery evidence
was absent from the request, investigate acquisition or context construction instead. These paths
suggest different fixes; neither the dependency chain nor the diagnosis alone proves a fix will
improve Good, Fast, Cheap. Verify the chosen change through a controlled comparison.

## Search in priority order

1. **Version effect regression:** a newer generation configuration produces worse effect on the same
   Case/input workload or a controlled cohort under the same evaluation semantics.
2. **Execution health:** failed, canceled, timed-out, or incomplete trajectories. An agent that does
   not finish cannot reliably realize its quality potential.
3. **Action errors:** malformed model output, invalid tool arguments, rejected calls, tool errors,
   and repair loops, including errors that a later retry hides from the final outcome.
4. **Effect regression within a version:** wrong, unsupported, missed, repeat, low-score, or
   low-completion outcomes, using the project's own Verifiers and annotations.
5. **Pareto regression:** on comparable work and coverage, no measured Good/Fast/Cheap dimension
   improves and at least one worsens. If dimensions move in different directions, inspect the
   trade-off against project priorities rather than labeling it a Pareto regression.
6. **Cost hotspot:** effect is acceptable, but a high-volume target or cohort dominates avoidable
   normalized cost.
7. **Long tail:** average is stable while p95/p99, retries, timeouts, or a small cohort deteriorates.

Totals identify operational spend; normalized metrics identify behavior. Inspect both before
claiming a regression.

## Narrow the scope

Group comparable executions using available Worksheet or recording dimensions. Useful choices include

- evaluation target or stage;
- quality versus cost category;
- outcome, failure kind, or finding code;
- model, tool version, feature set, repository, language, or workload cohort.

Stop slicing when the cohort becomes too small to support the claim. Inspect representative
records and any counterexamples. For a single execution, limit conclusions to that instance.
Separate observations from causal hypotheses.

## Choose one next problem

Prioritize using four judgments rather than a rigid score:

- **Impact:** effect loss, wasted cost, or inability to complete;
- **Prevalence:** affected trajectories and share of the relevant cohort;
- **Confidence:** data coverage, annotation quality, and direct trajectory evidence;
- **Controllability:** whether one bounded lever can test the suspected cause.

Prefer a smaller high-confidence problem over a broad label with no actionable mechanism. When
human labels are sparse, describe the result as directional and consider annotation coverage the
next experiment prerequisite.

Record the selected problem in this shape:

```text
Smell or problem: one observable behavior, not its assumed cause
Scope: Dataset/run, generation provenance, target, cohort, and denominator
Signal: current value, baseline value, and direction
Evidence: representative trajectory/Worksheet identities
Likely causes: ordered hypotheses, each with a disconfirming check
Change surface: instructions, tools, context, loop mechanism, model, or orchestration
Next experiment: one principal lever
Primary metric: the signal expected to improve
Guardrails: acceptable bounds for the other Good/Fast/Cheap dimensions, completion and data health
```

This note is project evidence, not a new framework entity. Store it beside the project's trajectory
evaluation or experiment assets.
