import { evaluate } from "./engine.js";
import { PolicyContext } from "./context.js";
import type { Change, Decision } from "./domain.js";
import type { SessionIdentity } from "../../domain/context/session.js";
import { RULES } from "../rules/index.js";
import { recordDeniedDecision } from "../friction.js";

/** Evaluate normalized changes independently of host event and tool schemas. */
export async function evaluateChange(change: Change, identity: SessionIdentity): Promise<Decision> {
  const context = new PolicyContext(change.cwd, identity);
  const result = await evaluate(change, context, RULES);
  if (result.action === "deny" && context.gitRoot) {
    recordDeniedDecision(context.gitRoot, result, {
      tool: change.tool,
      cwd: change.cwd,
      sessionId: identity.sessionId,
    });
  }
  return result;
}
