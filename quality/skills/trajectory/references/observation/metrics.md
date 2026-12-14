# Measure Good, Fast, Cheap

Apply the [Agent triangle](../../SKILL.md#good-fast-cheap-for-agents) to a declared workload and scope.
Keep the dimensions visible together instead of collapsing them into an undeclared weighted score:

- **Good:** use project criteria for correctness, completeness, evidential support and delivered
  value. For knowledge-grounded answers, check faithfulness to the source and unsupported or
  fabricated claims. Record independent judgment and annotation coverage; an agent's self-assessment
  or an intermediate review is not automatically ground truth. Finding count and successful tool status
  alone do not measure quality. Precision needs adjudicated outputs; recall also needs evidence
  about relevant omissions. When effect falls short, follow
  [effect diagnosis](../diagnosis/investigation.md#trace-effect-loss-to-its-cause) to locate the deviation and explain
  its cause; outcome scores alone cannot identify which decision or mechanism needs changing.
- **Fast:** measure elapsed time to the required outcome, with observed start and end boundaries.
  For interactive answers, measure from user submission to the first visible answer token and
  to the complete answer, separating these from time to first useful response. Provider-side
  time to first token does not establish user-visible latency; record the observation boundary.
  Use waits, retries and recorded dependencies to explain the critical path; concurrent call
  durations cannot simply be summed. If task completion is unobserved, report the observed interval rather than a completed
  task latency; an open Session alone does not imply an unfinished Job. Report completion coverage
  beside latency so early failures do not appear as speed improvements.
- **Cheap:** report model-call counts, tool-call counts and tool rounds per request or task,
  input/output/cache token usage and other metered resources. Define a tool round when reported;
  one round may contain multiple parallel calls.
  Preserve provider semantics for overlapping token fields and price/version provenance for money.
  Fewer tokens need not mean lower spend across models or cache policies. Keep missing usage and
  unknown charges visible; use the attribution rules below for shared work and aggregate cost.

Efficiency asks whether time and resources were justified by their contribution. High consumption
identifies an investigation target, not waste. For example, verification may improve Good at a
Fast/Cheap cost; concurrent verification may improve Fast while increasing cost; fixing repeated
failed tool calls may improve all three. These are hypotheses until compared on equivalent work.
Saving resources is itself a valid objective, with explicit effect and completion guardrails.

For a Session, examine context use, decisions, errors, repeated work and progress for the inputs it
serves. For a Job, examine the goal, admitted work, division of labor, handoffs, aggregation and
result delivery. An open Session alone cannot establish Job failure. A completed Job cannot establish that its
result is correct. Deliberate silence, recorded understanding or delegation can be valid outcomes
under the project's criterion. An absent output alone cannot establish that criterion was met.

Follow result problems into relevant Session calls and Prompt Views. Follow suspicious prompt
organization or Session behavior back to Job goals and consequences where explicit links exist.
Evidence acquired, present in an actual request, cited in an answer and verified to support a claim
are distinct observations. A cumulative acquisition receipt does not establish current visibility
or support; visible evidence does not establish that the model used it correctly. Missing links
constrain attribution; useful analysis of the available view can still proceed.

Add [domain measures](../../SKILL.md#domain-specific-analysis) for milestones specific to the task.

## Monitoring and sampling

Choose a consistent unit such as one Job, one trajectory or one Session window. For comparisons,
record the cohort, time range, generating configuration, eligibility, missing data and completion.
Inspect distributions and tails alongside totals. Use stable input identities to compare like work.

| Signal | Measurement and denominator | What to inspect next |
|---|---|---|
| Length | Recorded steps and input/output tokens per unit, grouped by task type. | Compare long successes with timeouts. Check whether added work changes a decision or verifies a result. |
| Errors | Failed attempts among calls with known status, plus affected units among covered units. | Separate rejected calls, tool failures, timeout and budget exhaustion. Keep recovered failures visible. |
| Retries | Attempts per logical operation and recovered sequences among sequences with known outcomes. | Check argument changes, explicit retry links and intervening state. Adjacent calls may be independent. |
| Context | Input growth across requests, retained and new content, size before and after compact, subsequent refetches. | Distinguish repeated input consumption from newly acquired information. Keep bytes, tokens and cache accounting separate. |
| Repetition | Occurrences per eligible unit, share of affected units and duration or usage of the repeated segments. | State the matching rule. Compare exact signatures with similar intent and inspect [counterexamples](smells.md#repetition). |
| Outcome | Pass or success share under a fixed criterion, paired with completion and judgment coverage. | Inspect unchanged scores with growing effort, improvements and regressions on aligned inputs. |

Use source-reported reasoning token counts only with known semantics and denominator. Preserve gaps
when models expose different fields. A token count cannot identify the content or value of reasoning.
These measures are candidates. Check which ones the source and selected Measurers actually provide.

## Cost attribution

A model call may serve multiple Jobs. Several JobViews can include the same observed call with its
full original request and usage. Distinguish the cost of calls associated with a Job from the cost
exclusively attributable to it.

- Within a selected scope, count each physical observed call once by its source-scoped identity.
  Parent Operations and child calls are not separate copies of the same cost.
- Across Jobs and Sessions, deduplicate shared calls before claiming a cohort total. Different
  adapters may assign different observation IDs to the same execution; use explicit source
  correlation or state that cross-source deduplication is unresolved.
- Per-Job allocation requires a declared policy and its denominator. Allocated or estimated cost
  remains distinct from measured call usage; do not silently divide a shared call among Jobs.
- Supporting Session context outside the measured scope explains behavior without being charged
  again. Do not split a recorded prompt or usage value to manufacture Job-exclusive calls.
- Report missing usage coverage, input/output/cache usage and price provenance. Character counts
  are not billed tokens. Do not add nested or parallel durations to claim elapsed Job time;
  report summed call time and source-observed wall time separately.

Confirmed redundancy requires evidence that work repeated an established result without a needed
new check. Independent verification, changed sources or another question can justify repetition.
Count only the supported avoidable part, not all costs of the containing Job or Session. Keep
suspected low-value work and unresolved attribution visible instead of presenting them as savings.
