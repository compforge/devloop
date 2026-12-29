import { afterCwdChanged, afterFileChanged, beginTool, BoardRuntime, decisionMessage, endSession, finishTool, initializeBoard, } from "../core.js";
import { toolCall } from "./tools.js";
function string(value) { return typeof value === "string" ? value : ""; }
export async function sessionStartOutput(session, adapter) {
    const { runtime, watchPaths } = await initializeBoard(session);
    const content = await runtime?.deliverPrompt("session_start");
    const deliveredWatches = adapter.watchPaths ? watchPaths : [];
    if (!content && deliveredWatches.length === 0)
        return {};
    return {
        hookSpecificOutput: {
            hookEventName: "SessionStart",
            ...(content ? { additionalContext: content } : {}),
            ...(deliveredWatches.length ? { watchPaths: deliveredWatches } : {}),
        },
    };
}
export async function userPromptOutput(session) {
    const content = await (await BoardRuntime.forSession(session))?.deliverPrompt("user_prompt");
    return content ? { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: content } } : {};
}
export async function afterCompact(session) {
    await (await BoardRuntime.forSession(session))?.afterCompact();
}
/** Translate the shared command-hook protocol at the process boundary. */
export async function runProcessHook(payload, adapter) {
    const session = {
        harness: adapter.harness,
        sessionId: string(payload.session_id),
        cwd: string(payload.cwd) || process.cwd(),
    };
    switch (payload.hook_event_name) {
        case "PreToolUse": {
            const call = toolCall(session, string(payload.tool_name), payload.tool_input, string(payload.tool_use_id));
            const decision = await beginTool(call);
            if (decision.action === "allow")
                return {};
            const reason = decisionMessage(decision);
            if (decision.action === "warn") {
                return { hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: reason } };
            }
            return {
                hookSpecificOutput: {
                    hookEventName: "PreToolUse",
                    permissionDecision: "deny",
                    permissionDecisionReason: reason,
                },
                systemMessage: reason,
            };
        }
        case "PostToolUse":
        case "PostToolUseFailure": {
            const failed = payload.hook_event_name === "PostToolUseFailure" || adapter.toolFailed?.(payload);
            const call = toolCall(session, string(payload.tool_name), payload.tool_input, string(payload.tool_use_id));
            finishTool(call, failed ? "failed" : "succeeded");
            break;
        }
        case "SessionStart": return sessionStartOutput(session, adapter);
        case "UserPromptSubmit": return userPromptOutput(session);
        case "PostCompact":
            await afterCompact(session);
            break;
        case "CwdChanged":
            afterCwdChanged({ ...session, cwd: string(payload.new_cwd) || session.cwd });
            break;
        case "FileChanged":
            afterFileChanged(string(payload.file_path));
            break;
        case "SessionEnd":
            await endSession(session);
            break;
    }
    return {};
}
//# sourceMappingURL=process-hooks.js.map