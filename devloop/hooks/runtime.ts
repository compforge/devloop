#!/usr/bin/env node
/*! unbash — ISC License

Copyright (c) Lars Kappert

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY
AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.
 */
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
