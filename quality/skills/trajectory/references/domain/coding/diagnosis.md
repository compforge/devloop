# Diagnosing coding failures

Trace the first supported deviation and any missed correction using [diagnosis](../../diagnosis/investigation.md).
Compare failures with successes for the same task, including transitions from failure to success.
Check source revision, environment, starting context, test selection and budget before attributing
the difference to a new strategy.

- **Repeated search.** Four searches vary only in case and flags. Compare results and the next
  decision. If the key definition was returned but omitted from the model request, investigate
  [context](../../intervention/context.md). If the tool returned only filenames, inspect
  [tool feedback](../../intervention/tools.md). A negative result can still rule out a hypothesis.
- **Repeated verification.** A failing test, a relevant edit and the same test passing establish
  a useful comparison. Check that assertions still cover the original fault and that the final
  patch was tested. A success obtained by excluding the failing case warrants investigation of
  the verifier even if the recorded reward rose.
- **A green test and a reported failure.** Compare the failing input, expected output, selected
  tests, environment and revision. Check whether the original assertion would fail on the baseline.
  If it passes on both revisions, inspect the fixture and assertion. If the original trigger still
  fails on the patch, follow the implementation path and locate where verification missed it.
- **Missed correction.** If the agent claimed completion, check what the completion rule accepted.
  A green suite can hide an omitted trigger. If the test did run, inspect whether the assertion
  could detect the original fault before changing how the agent selects tests.
