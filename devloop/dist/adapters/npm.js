import { BoardRuntime as CoreBoardRuntime } from "../core.js";
/** Ambient shell defaults for callers without a hook payload. */
export function identityFromEnvironment(env = process.env) {
    if (env.DEVLOOP_HARNESS === "opencode" && env.DEVLOOP_SESSION_ID)
        return { harness: "opencode", sessionId: env.DEVLOOP_SESSION_ID };
    if (env.DSH_SHELL === "1" && env.DSH_SESSION_ID)
        return { harness: "dsh", sessionId: env.DSH_SESSION_ID };
    const antigravity = env.ANTIGRAVITY_CONVERSATION_ID;
    if (antigravity)
        return { harness: "antigravity", sessionId: antigravity };
    // TRAE CLI exports the stable thread id to model-run shells; hook processes
    // receive the same id as payload.session_id in a normal (non-nested) session.
    // `||` (not `??`) so an explicitly empty env value falls through.
    const trae = env.TRAECLI_THREAD_ID || env.TRAECLI_SESSION_ID;
    if (trae)
        return { harness: "trae", sessionId: trae };
    const codex = env.CODEX_THREAD_ID || env.CODEX_SESSION_ID;
    if (codex)
        return { harness: "codex", sessionId: codex };
    if (env.CLAUDE_CODE_SESSION_ID)
        return { harness: "claude", sessionId: env.CLAUDE_CODE_SESSION_ID };
    return { harness: "unknown", sessionId: "" };
}
/** Preserve the original npm defaults without exposing ambient shell identity to core. */
export class BoardRuntime extends CoreBoardRuntime {
    static resolve(cwd, sessionId, harness = "claude") {
        return this.forSession({ cwd, harness, sessionId: sessionId || identityFromEnvironment().sessionId || "anon" });
    }
}
//# sourceMappingURL=npm.js.map