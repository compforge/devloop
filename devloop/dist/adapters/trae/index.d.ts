import { type HookPayload, type ProcessHookAdapter } from "../hook-payload.js";
/**
 * TRAE CLI's process-hook dialect maps onto the shared policy core.
 *
 * TRAE loads the Codex plugin manifest but its stdin/stdout hook protocol is
 * Claude Code-shaped (`hookSpecificOutput.permissionDecision`,
 * `additionalContext`; `Bash` / `apply_patch` tool names), so admission reuses
 * the same decision call with the `trae` harness label. The label must match
 * the Python workflow's session identity so TS hooks and skill-launched scripts
 * acquire the same `trae:<thread>` checkout owner.
 */
export declare function evaluateTraePreTool(payload: HookPayload): Promise<Record<string, unknown>>;
export declare const traeProcessAdapter: ProcessHookAdapter;
//# sourceMappingURL=index.d.ts.map