#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { afterCompact, afterCwdChanged, afterFileChanged, afterTool, endSession, recordToolCall, sessionStartOutput, userPromptOutput } from "../adapters/process-hooks.js";
import { runAntigravityHook } from "../adapters/antigravity/index.js";
import { claudeProcessAdapter } from "../adapters/claude/index.js";
import { codexProcessAdapter } from "../adapters/codex/index.js";
import { traeProcessAdapter } from "../adapters/trae/index.js";
import { resolveProcessHarness, type HookPayload, type ProcessHookAdapter } from "../adapters/hook-payload.js";

function readPayload(): HookPayload {
  try {
    const parsed: unknown = JSON.parse(readFileSync(0, "utf8") || "{}");
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as HookPayload : {};
  } catch { return {}; }
}

async function run(payload: HookPayload, adapter: ProcessHookAdapter): Promise<Record<string, unknown>> {
  const event = typeof payload.hook_event_name === "string" ? payload.hook_event_name : "";
  recordToolCall(payload, adapter.harness);
  if (event === "PreToolUse") return adapter.preTool(payload);
  if (event === "SessionStart") return sessionStartOutput(payload, adapter.harness);
  if (event === "UserPromptSubmit") return userPromptOutput(payload, adapter.harness);
  if (event === "PostCompact") await afterCompact(payload, adapter.harness);
  else if (event === "PostToolUse") afterTool(payload, adapter.harness);
  else if (event === "CwdChanged") afterCwdChanged(payload);
  else if (event === "FileChanged") afterFileChanged(payload);
  else if (event === "SessionEnd") await endSession(payload, adapter.harness);
  return {};
}

try {
  const payload = readPayload();
  const harness = resolveProcessHarness();
  const adapter: ProcessHookAdapter = harness === "codex"
    ? codexProcessAdapter
    : harness === "trae"
      ? traeProcessAdapter
      : claudeProcessAdapter;
  const output = harness === "antigravity"
    ? await runAntigravityHook(payload)
    : await run(payload, adapter);
  process.stdout.write(JSON.stringify(output));
} catch {
  // Process hooks are policy adapters: runtime defects must fail open.
  process.stdout.write("{}");
}
