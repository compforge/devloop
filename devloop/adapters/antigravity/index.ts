import { isAbsolute } from "node:path";
import { beginTool, BoardRuntime, decisionMessage, finishTool, initializeBoard, releaseSessionOwners } from "../../core.js";
import { toolCall } from "../tools.js";
import type { HookPayload } from "../hook-payload.js";

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

function absolutePath(value: unknown): value is string {
  return typeof value === "string" && isAbsolute(value);
}

// +spec=The plugin hook process starts in the bundle; only the host payload selects a checkout.
// +link=component://devloop/docs/harness-adapters.md#antigravity
export async function runAntigravityHook(input: HookPayload): Promise<Record<string, unknown>> {
  const event = input.hookEventName;
  const id = input.conversationId;
  const directory = input.cwd;
  const fallback = event === "PreToolUse" ? { decision: "allow" } : {};
  if (typeof id !== "string" || !id.trim() || !absolutePath(directory)) return fallback;
  const session = { cwd: directory, sessionId: id, harness: "antigravity", writerPid: 0 };
  if (event === "SessionStart" || event === "PreInvocation") {
    const board = event === "SessionStart"
      ? (await initializeBoard(session)).runtime
      : await BoardRuntime.forSession(session);
    const text = await board?.deliverPrompt(event === "SessionStart" ? "session_start" : "user_prompt");
    return text ? { injectSteps: [{ systemMessage: { systemMessage: text } }] } : {};
  }
  if (event === "Stop") {
    // Stop can occur repeatedly within a conversation. Keep the Board delta state for resume.
    if (input.fullyIdle === true) {
      const workspaces = Array.isArray(input.workspacePaths) ? input.workspacePaths.filter(absolutePath) : [];
      releaseSessionOwners(session, { locations: workspaces });
    }
    return {};
  }
  if (event !== "PreToolUse" && event !== "PostToolUse") return {};
  const native = object(input.toolCall);
  const args = object(native.args);
  const name = native.name;
  const tool = name === "run_command" ? "shell" : name === "write_file" ? "write" : name === "edit_file" ? "edit" : "";
  if (!tool) return fallback;
  const values = tool === "shell" ? { command: args.CommandLine } : { path: args.Path };
  const call = toolCall(session, tool, values, typeof native.id === "string" ? native.id : "");
  if (event === "PreToolUse") {
    const decision = await beginTool(call);
    return decision.action === "deny" ? { decision: "deny", reason: decisionMessage(decision) } : fallback;
  }
  if (typeof input.error === "string" && input.error) finishTool(call, "failed");
  else if (args.IsDaemon !== true) finishTool(call, "succeeded");
  return {};
}
