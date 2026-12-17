export type HookHarness = "claude" | "codex" | "trae";
/** Process-hook entrypoints additionally serve the Antigravity dialect runner. */
export type ProcessHarness = HookHarness | "antigravity";
export interface ProcessHookAdapter {
    readonly harness: HookHarness;
    preTool(payload: HookPayload): Promise<Record<string, unknown>>;
}
/**
 * Resolve which process-hook dialect serves this invocation.
 *
 * TRAE CLI (verified on 0.222) loads the Codex-standard
 * `.codex-plugin/plugin.json` in preference to `.claude-plugin/` and its own
 * `.trae-plugin/`, so Codex and TRAE share `hooks/hooks.codex.json`. TRAE's
 * command rewriter substitutes the TRAE-only `__PLUGIN_DIR__` token with an
 * absolute hooks directory, whereas Codex leaves the literal token; the shared
 * manifest passes the result as `DEVLOOP_HOOKS_DIR`. An absolute path together
 * with the codex manifest label therefore identifies TRAE. Explicit
 * `DEVLOOP_HARNESS` values from the other per-Harness manifests always win.
 */
export declare function resolveProcessHarness(env?: {
    DEVLOOP_HARNESS?: string;
    DEVLOOP_HOOKS_DIR?: string;
}): ProcessHarness;
export interface HookPayload {
    readonly hook_event_name?: unknown;
    readonly tool_name?: unknown;
    readonly tool_input?: unknown;
    readonly cwd?: unknown;
    readonly session_id?: unknown;
    readonly model?: unknown;
    readonly [key: string]: unknown;
}
export declare function preToolDecision(payload: HookPayload, configured?: HookHarness): Promise<Record<string, unknown>>;
//# sourceMappingURL=hook-payload.d.ts.map