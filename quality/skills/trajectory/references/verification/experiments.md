# Verification through controlled experiments

Use [evidence](../observation/evidence.md#reuse-the-right-artifact) to select what stays fixed.
Define the primary [metric](../observation/metrics.md), the expected behavior change and acceptable
trade-offs before interpreting results. Use [evaluation](../evaluation/criteria.md) to check
criterion versions and coverage.

## Choose the comparison

Optimizing the agent fixes the Case/input workload and evaluation semantics, then generates separate
observations for each configuration. Align cohorts by stable business input identity. Fixing the
same Dataset instead is appropriate for comparing evaluators, measurement rules or rendering.
Source facts, annotations and evaluation versions must remain distinguishable in both cases.

For continuous agents, control or disclose preceding context, memory, resume state, input order and
concurrency as well as model, prompt/skill, tools, compact and orchestration configuration. The same
new input alone does not establish equivalent starting conditions. Record repeats and variability
when stochastic outcomes affect the conclusion. Evaluation-model cost is separate from agent cost.

For a deterministic adapter, result filter, output compressor or partitioner, first replay identical
captured inputs through both versions. This measures the transform. If it changes what agents
observe, follow with aligned agent executions to check effect, elapsed time, completion and total cost.

When changing completion criteria, include cases where a prerequisite is unavailable. Check
whether the agent reports the limitation and whether unsupported success claims decrease. When
changing a verifier, compare judgments on fixed known-good and known-bad outputs first.

## Compare outcomes

Change one principal lever and predict the observable behavior change. Choose a primary Good,
Fast or Cheap metric and state acceptable bounds for the other dimensions, completion and data
health. Report all three changes, including unmeasured dimensions. An improvement without measured
regressions can dominate the baseline on the measured dimensions; a trade-off needs the project's
priorities or budgets to justify it. Compare whole-workload coverage even when the number of Jobs,
Sessions or turns changes; per-Session averages then describe different work. A smaller prompt,
fewer Jobs or fewer calls can also reflect unfinished or omitted work. For uncontrolled production
cohorts, disclose workload and annotation differences and avoid claiming causal version improvement
from a time trend alone.
