# Trajectory smells

A smell is an observable pattern worth investigating. Describe the sequence and its impact
before suggesting a cause. Use [diagnosis](../diagnosis/investigation.md#inspect-progress) to check contribution,
counterexamples and propagation. A Detector may report a Finding with evidence and hypotheses.
Keep execution failures, analyst observations and [criterion judgments](../evaluation/criteria.md) distinct.

Check [domain patterns](../../SKILL.md#domain-specific-analysis) when interpreting the purpose of an action.

## Execution failures

Inspect malformed model outputs, rejected arguments, tool errors, timeouts, cancellation and
incomplete delivery first. Preserve the earliest observed failure and the outcome of each recovery.
Compare the requested operation, what actually ran and what reached the recipient. A canceled
speculative call after another branch succeeded differs from cancellation of the only delivery path.
Check deadlines and runtime logs before attributing simultaneous timeouts to agent decisions.

## Repetition

| Pattern | Observable signal and possible impact | Check before attributing waste |
|---|---|---|
| Token-level loop | Recorded text repeatedly emits a phrase or fragment, consuming the response budget. | Exclude quoted source, required structure and repeated inputs. Text alone cannot establish entropy collapse or reveal hidden reasoning. |
| Tool-level loop | Exact or slightly varied calls return overlapping evidence while the same question stays open. | Compare intent, arguments, returned content, source version and subsequent decisions. A new scope may exclude a plausible alternative. |
| Retry loop | Failures recur with unchanged inputs or superficial corrections, delaying recovery. | Inspect the feedback visible to the next attempt. A bounded retry after transient failure can be useful. Record eventual recovery. |
| Repeated investigation | Another turn or agent reconstructs an established result. | Trace what crossed the handoff. Independent verification, changed sources and distinct questions may require another read. |

Inspect the whole sequence. Exact argument matching can miss equivalent searches and flag a valid
recheck after a state change. Compare frequency, duration, budget share and outcome by cohort.

## Ineffective work

- **Stalled progress.** Several decisions consume the same facts without narrowing uncertainty,
  choosing an action or delivering work. Look for a newly eliminated hypothesis or completed check.
- **Unnecessary calls.** Repeated model transformations of known data, fragmented calls for a
  single known intent or predictable lookup chains may add rounds. Check whether judgment,
  pagination, authorization or an intermediate result actually determines the next operation.
- **Avoidable serialization.** Independent calls wait on each other along the critical path.
  Confirm when inputs became available and whether ordering, rate limits or capacity required it.

## Context

| Pattern | What to inspect | Plausible alternative |
|---|---|---|
| Context growth | Duplicate sections and stale results retained across actual requests, including cache usage. | Stable instructions or evidence may still inform later choices. |
| Oversized observation | Large tool output followed by truncation, repeated scanning or little visible use. | Broad inspection may be necessary to establish absence or completeness. |
| Post-compact refetch | The same evidence is retrieved on both sides of compaction. Compare the summary and next request. | The source may have changed or the task may require fresh verification. |
| Context loss | A previously acquired constraint disappears before a consequential decision. | The recording may omit request fields. If the constraint was visible, inspect its interpretation. |

## Effect loss

- **Unsupported conclusion.** A claim exceeds its cited evidence or turns uncertainty into certainty.
  Check other available sources and whether the delivered result clearly labels assumptions.
- **Ignored evidence.** A decision conflicts with a relevant fact in the actual request. Check
  freshness, conflicting instructions and whether later work corrected it.
- **False completion.** The agent reports success after a partial check, intermediate approval or
  undelivered result. Compare the claim with the requested scope and independent outcome evidence.
  A missing receipt alone leaves delivery unresolved.

For each supported pattern, quantify affected trajectories and eligible population, occurrences,
attributable calls, time or tokens and observed outcome differences where available. Keep overlap
visible to avoid charging the same call twice. Select an intervention only after testing competing
explanations.
