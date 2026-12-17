import { deniedReason } from "../hooks/core/policy.js";

export type HookHarness = "claude" | "codex" | "trae";

/** Process-hook entrypoints additionally serve the Antigravity dialect runner. */
export type ProcessHarness = HookHarness | "antigravity";

export interface ProcessHookAdapter {
  readonly harness: HookHarness;
  preTool(payload: HookPayload): Promise<Record<string, unknown>>;
}

// +spec=Codex 与 TRAE 共用 codex hook manifest；仅当 __PLUGIN_DIR__ 被宿主替换为绝对路径时判定为 trae，字面 token 保持 codex
// +case:id=trae_plugin_dir_substitution,desc=`TRAE 替换 __PLUGIN_DIR__`,expect=`trae`,forbid=`误判 codex 导致 owner 身份分裂`
// +link=component://devloop/docs/harness-adapters.md#trae-cli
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
export function resolveProcessHarness(
  env: { DEVLOOP_HARNESS?: string; DEVLOOP_HOOKS_DIR?: string } = process.env,
): ProcessHarness {
  const explicit = env.DEVLOOP_HARNESS;
  const hooksDir = env.DEVLOOP_HOOKS_DIR;
  // TRAE substitutes the token to an absolute hooks path; Codex leaves the
  // literal `__PLUGIN_DIR__` word, which is not absolute on any platform.
  const absoluteHooksDir = typeof hooksDir === "string" && /^(?:\/|[A-Za-z]:[\\/])/.test(hooksDir);
  if (explicit === "codex" && absoluteHooksDir) {
    return "trae";
  }
  if (explicit === "antigravity" || explicit === "codex" || explicit === "trae" || explicit === "claude") {
    return explicit;
  }
  return "claude";
}

export interface HookPayload {
  readonly hook_event_name?: unknown;
  readonly tool_name?: unknown;
  readonly tool_input?: unknown;
  readonly cwd?: unknown;
  readonly session_id?: unknown;
  readonly model?: unknown;
  readonly [key: string]: unknown;
}

export async function preToolDecision(payload: HookPayload, configured?: HookHarness): Promise<Record<string, unknown>> {
  const harness = configured ?? "claude";
  const rawInput = payload.tool_input;
  const toolInput: Record<string, unknown> = rawInput !== null && typeof rawInput === "object" && !Array.isArray(rawInput)
    ? { ...rawInput as Record<string, unknown> }
    : { input: String(rawInput ?? "") };
  if (typeof payload.session_id === "string") toolInput.session_id = payload.session_id;
  const reason = await deniedReason({
    harness,
    toolName: typeof payload.tool_name === "string" ? payload.tool_name : "",
    toolInput,
    cwd: typeof payload.cwd === "string" ? payload.cwd : process.cwd(),
  });
  if (!reason) return {};
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: reason,
    },
    systemMessage: reason,
  };
}
