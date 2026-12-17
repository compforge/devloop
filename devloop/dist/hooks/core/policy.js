import { evaluate } from "./engine.js";
import { PolicyContext } from "./context.js";
import { RULES } from "../rules/index.js";
import { recordDeniedDecision } from "../friction.js";
/** Evaluate normalized changes independently of host event and tool schemas. */
export async function evaluateChange(change, identity) {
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
//# sourceMappingURL=policy.js.map