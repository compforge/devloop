import { isAbsolute } from "node:path";
import { BoardRuntime } from "../../domain/board/runtime.js";
import { deniedReason } from "../../hooks/core/policy.js";
import { afterTool, initializeBoard, recordToolCall, releaseSessionOwners } from "../process-hooks.js";
import type { HookPayload } from "../hook-payload.js";

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

function absolutePath(value: unknown): value is string {
  return typeof value === "string" && isAbsolute(value);
}

function projectCall(input: HookPayload, call: Record<string, unknown>): HookPayload {
  const args = object(call.args);
  const tool = call.name;
  const command = tool === "run_command";
  const toolName = command ? "shell" : tool === "write_file" ? "write" : tool === "edit_file" ? "edit" : "";
  return {
    ...input,
    tool_use_id: call.id,
    tool_name: toolName,
    tool_input: command ? { command: args.CommandLine } : { path: args.Path },
  };
}

function recordActivity(payload: HookPayload): void {
  try { recordToolCall(payload, "antigravity"); }
  catch { console.warn("devloop Antigravity tool activity could not be recorded"); }
}

// +spec=The plugin hook process starts in the bundle; only the host payload selects a checkout.
// +link=component://devloop/docs/harness-adapters.md#antigravity
export async function runAntigravityHook(input: HookPayload): Promise<Record<string, unknown>> {
  const event = input.hookEventName;
  const id = input.conversationId;
  const directory = input.cwd;
  const fallback = event === "PreToolUse" ? { decision: "allow" } : {};
  if (typeof id !== "string" || !id.trim() || !absolutePath(directory)) return fallback;
  const payload: HookPayload = { cwd: directory, session_id: id, hook_event_name: event };
  if (event === "SessionStart" || event === "PreInvocation") {
    const board = event === "SessionStart"
      ? (await initializeBoard(payload, "antigravity")).runtime
      : await BoardRuntime.resolve(directory, id, "antigravity");
    const text = await board?.deliverPrompt(event === "SessionStart" ? "session_start" : "user_prompt");
    return text ? { injectSteps: [{ systemMessage: { systemMessage: text } }] } : {};
  }
  if (event === "Stop") {
    // Stop can occur repeatedly within a conversation. Keep the Board delta state for resume.
    if (input.fullyIdle === true) {
      const workspaces = Array.isArray(input.workspacePaths) ? input.workspacePaths.filter(absolutePath) : [];
      releaseSessionOwners(payload, "antigravity", { locations: workspaces });
    }
    return {};
  }
  if (event !== "PreToolUse" && event !== "PostToolUse") return {};
  const call = object(input.toolCall);
  const projected = projectCall(payload, call);
  const toolName = projected.tool_name;
  if (typeof toolName !== "string" || !toolName) return fallback;
  if (event === "PreToolUse") {
    recordActivity(projected);
    const reason = await deniedReason({
      harness: "antigravity", cwd: directory, toolName,
      toolInput: { ...object(projected.tool_input), session_id: id },
    });
    return reason ? { decision: "deny", reason } : fallback;
  }
  if (typeof input.error === "string" && input.error) {
    recordActivity({ ...projected, hook_event_name: "PostToolUseFailure" });
  } else if (object(call.args).IsDaemon !== true) {
    recordActivity(projected);
    afterTool(projected, "antigravity");
  }
  return {};
}
