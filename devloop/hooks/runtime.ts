#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { runProcessHook } from "../adapters/process-hooks.js";
import { runAntigravityHook } from "../adapters/antigravity/index.js";
import { claudeProcessAdapter } from "../adapters/claude/index.js";
import { codexProcessAdapter } from "../adapters/codex/index.js";
import { traeProcessAdapter } from "../adapters/trae/index.js";
import { resolveProcessHarness, type HookPayload } from "../adapters/hook-payload.js";

function readPayload(): HookPayload {
  try {
    const parsed: unknown = JSON.parse(readFileSync(0, "utf8") || "{}");
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as HookPayload : {};
  } catch { return {}; }
}

const adapters = {
  codex: codexProcessAdapter,
  claude: claudeProcessAdapter,
  trae: traeProcessAdapter,
};

try {
  const payload = readPayload();
  const harness = resolveProcessHarness();
  const output = harness === "antigravity"
    ? await runAntigravityHook(payload)
    : await runProcessHook(payload, adapters[harness]);
  process.stdout.write(JSON.stringify(output));
} catch {
  // Process hooks are policy adapters: runtime defects must fail open.
  process.stdout.write("{}");
}
