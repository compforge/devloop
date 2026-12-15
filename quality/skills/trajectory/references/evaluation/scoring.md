# Ranking trajectories and Jobs

Use a score to select examples for [diagnosis](../diagnosis/investigation.md).
Keep the [criteria](criteria.md), execution outcome and release verdict separately visible.
A low score is a lead. Report the first supported deviation before proposing a fix.

## Choose the population

1. Fix the dataset, time window, task type, policy version and comparable constraints.
   Report counts before filtering. Group explicit terminal failures by recorded error code,
   including an unknown-code group. Keep cancellations, pending actions and unknown states
   separate. A recovered tool error can occur on a successful path.
2. Rank successful paths with sufficient evidence. Preserve unscored successes and explain
   why they have no score. Compare coverage alongside scores in both directions.
3. For a Job, use [explicit attribution](../observation/views.md). One session may contain
   several goals. Deduplicate members within each Job, retain their roles, and report
   unassigned, partial and cross-window work. Do not infer ownership from timing alone.

## Decide how errors affect each result

Record three decisions independently. Which error occurred? Is a particular score still
valid? Which attempts enter the reliability denominator? For example, a timeout after
producing a verifiable artifact can leave valid outcome evidence. A timeout inside the
verifier leaves that criterion unknown. Neither case supplies a numeric zero on its own.
Keep valid outcome evidence beside the error even when the successful-path ranking
excludes that attempt.

Report the success numerator, denominator and exclusions next to the ranking. Include
eligible failures when reporting end-to-end reliability. If infrastructure incidents are
excluded from an agent-only comparison, show their count and the unfiltered rate too.
For a recovered tool error inspect whether the agent used new information before retrying.
Keep penalties for wasted work distinct from the eventual outcome.

## Define a project policy

Ask what a better outcome looks like for each Good, Fast or Cheap dimension. Use the
project's existing decision criteria. When none exist, propose a versioned exploratory
policy and state which assumptions need validation. Keep thresholds, applicability, weights
and Job membership with the consuming project. Use the trajectory SDK to calculate scores.
The viewer sorts prepared results and displays their evidence.

| Signal | Decision for the project |
| --- | --- |
| Measurement | Specify unit, direction and anchors for full and zero credit. Compare latency or cost at similar task difficulty. Keep dataset-level Metrics separate. |
| Finding | Identify a harmful pattern and counterexamples. Choose a penalty, scope and cap. Collapse overlapping detections of the same behavior. Preserve step references. |
| Evaluation | Define partial credit and any critical failure that limits the score or independently blocks acceptance. A successful run alone cannot establish delivery. |

Use a common scale. Aggregate related signals within each dimension before weighting
dimensions so adding another detector need not increase the importance of speed or cost.
Document missing evidence and inapplicable criteria separately. Exclude unavailable
contributions from the weight denominator, retain observed zeroes and abstain when
required evidence is missing. Never infer perfect quality from an empty set of checks.

For Jobs, weight attributable trajectories by their role in the goal. Declare whether
retries replace earlier attempts or contribute execution cost. Check cross-trajectory
signals directly at Job level, such as duplicate delivery, total waiting time or final
acceptance. Shared work counts once. A Job with failed members should expose that fact even
when the remaining paths score well. Summarize member coverage and avoid charging the
same symptom both locally and globally.

## Calibrate and use

- Hand-check low, middle, high and unscored samples within each comparable cohort.
  Inspect ties, expensive successes, recovered failures and apparently efficient shortcuts.
- Compare the ordering with domain reviewers' pairwise preferences on held-out examples.
  Vary one weight or threshold at a time and check changes in the top and bottom selections.
  Review reversals and disproportionate effects on short or sparsely recorded tasks.
- Record dataset, policy and evidence versions, component values, effective weights and
  exclusions. Re-score a fixed snapshot when changing policy. Use
  [matched new executions](../verification/experiments.md) to assess an agent change.
