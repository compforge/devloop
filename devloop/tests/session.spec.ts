import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runProcessHook } from "../adapters/process-hooks.js";
import { claudeProcessAdapter } from "../adapters/claude/index.js";
import { codexProcessAdapter } from "../adapters/codex/index.js";
import { traeProcessAdapter } from "../adapters/trae/index.js";
import { BoardRuntime as LegacyBoard } from "../index.js";
import { BoardRuntime } from "../core.js";
import { identityFromEnvironment } from "../adapters/npm.js";
import { acquireOwner, foreignOwner, readOwner, releaseOwner } from "../domain/context/session.js";

const roots: string[] = [];
function temporaryRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("shared session state", () => {
  it("uses only the supplied session in core and keeps environment defaults at the npm entrypoint", async () => {
    const cwd = temporaryRoot("devloop-board-identity-");
    execFileSync("git", ["init", "-q", cwd]);
    vi.stubEnv("DEVLOOP_HARNESS", "opencode");
    vi.stubEnv("DEVLOOP_SESSION_ID", "outer");
    try {
      const board = await BoardRuntime.forSession({ cwd, harness: "sample", sessionId: "" });
      expect(board?.session).toEqual({ harness: "sample", sessionId: "anon" });
      const legacy = await LegacyBoard.resolve(cwd);
      expect(legacy).toBeInstanceOf(LegacyBoard);
      expect(legacy?.session).toEqual({ harness: "claude", sessionId: "outer" });
    } finally { vi.unstubAllEnvs(); }
  });

  it("enforces one checkout owner across different harnesses", () => {
    const root = temporaryRoot("devloop-owner-");
    execFileSync("git", ["init", "-q", root]);
    const claude = { harness: "claude", sessionId: "claude-session" } as const;
    const codex = { harness: "codex", sessionId: "codex-session" } as const;
    expect(acquireOwner(root, claude, "feature", 100, process.pid)).toBe(true);
    expect(readOwner(root)).toMatchObject({ harness: "claude", session_id: "claude-session" });
    expect(foreignOwner(root, codex.sessionId, codex.harness, 101)).toMatchObject({ harness: "claude" });
    expect(acquireOwner(root, codex, "feature", 101, process.pid)).toBe(false);
    expect(releaseOwner(root, codex)).toBe(false);
    expect(releaseOwner(root, claude)).toBe(true);
  });

  it("records tool timing from the TypeScript hook runtime", async () => {
    const root = temporaryRoot("devloop-tools-");
    execFileSync("git", ["init", "-q", root]);
    const base = {
      tool_name: "Bash", tool_input: { command: "git status" }, cwd: root,
      session_id: "session", tool_use_id: "call-1",
    };
    await runProcessHook({ ...base, hook_event_name: "PreToolUse" }, codexProcessAdapter);
    await runProcessHook({ ...base, hook_event_name: "PostToolUse" }, codexProcessAdapter);
    const rows = readFileSync(join(root, ".devloop", "tool-calls.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(rows).toMatchObject([
      { phase: "started", harness: "codex", call_id: "call-1" },
      { phase: "finished", harness: "codex", call_id: "call-1", outcome: "succeeded" },
    ]);
  });

  it("retains valid tool-call anchors when another observed path is unavailable", async () => {
    const root = temporaryRoot("devloop-tool-anchors-");
    execFileSync("git", ["init", "-q", root]);
    await runProcessHook({
      hook_event_name: "PreToolUse", tool_name: "Bash", cwd: root,
      tool_input: { command: "git status", path: join(root, "missing", "file.ts") },
      tool_use_id: "mixed-anchors",
    }, claudeProcessAdapter);
    const rows = readFileSync(join(root, ".devloop", "tool-calls.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(rows).toMatchObject([{ phase: "started", call_id: "mixed-anchors" }]);
  });

  // Codex shell/unified-exec headers and MCP CallToolResult use different wire formats.
  it.each([
    { name: "failed shell", tool: "Bash", response: "Exit code: 2\nWall time: 0.1 seconds\nOutput:\nfailed", outcome: "failed" },
    { name: "failed unified exec", tool: "Bash", response: "Chunk ID: abc\nWall time: 0.1 seconds\nProcess exited with code 1\nOutput:\nfailed", outcome: "failed" },
    { name: "failed patch", tool: "apply_patch", response: "Exit code: 1\nWall time: 0.1 seconds\nOutput:\npatch failed", outcome: "failed" },
    { name: "successful shell with failure text", tool: "Bash", response: "Exit code: 0\nWall time: 0.1 seconds\nOutput:\nExit code: 1\nProcess exited with code 2", outcome: "succeeded" },
    { name: "successful unified exec", tool: "Bash", response: "Wall time: 0.1 seconds\nProcess exited with code 0\nOutput:\nProcess exited with code 1", outcome: "succeeded" },
    { name: "successful direct patch", tool: "apply_patch", response: "Success. Updated the following files:\nM file.txt", outcome: "succeeded" },
    { name: "MCP error", tool: "mcp__example__check", response: { content: [], isError: true }, outcome: "failed" },
    { name: "MCP success", tool: "mcp__example__check", response: { content: [], isError: false }, outcome: "succeeded" },
    { name: "MCP success with omitted error flag", tool: "mcp__example__check", response: { content: [{ type: "text", text: "Exit code: 1" }] }, outcome: "succeeded" },
    { name: "unrelated function output", tool: "example", response: "Exit code: 1\nOutput:\nexample", outcome: "succeeded" },
  ])("records Codex $name without storing tool output", async ({ tool, response, outcome }) => {
    const root = temporaryRoot("devloop-codex-outcome-");
    execFileSync("git", ["init", "-q", root]);
    const base = {
      tool_name: tool, tool_input: { command: "true" }, cwd: root,
      session_id: "session", tool_use_id: "call-result",
    };
    await runProcessHook({ ...base, hook_event_name: "PreToolUse" }, codexProcessAdapter);
    await runProcessHook({ ...base, hook_event_name: "PostToolUse", tool_response: response }, codexProcessAdapter);
    const rows = readFileSync(join(root, ".devloop", "tool-calls.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ phase: "finished", outcome, call_id: "call-result", duration_ms: expect.any(Number) });
    expect(rows[1]).not.toHaveProperty("tool_response");
  });

  it.each([claudeProcessAdapter, traeProcessAdapter])("keeps $harness outcomes based on its native event", async (adapter) => {
    const root = temporaryRoot("devloop-native-outcome-");
    execFileSync("git", ["init", "-q", root]);
    const base = { tool_name: "Bash", tool_input: { command: "true" }, cwd: root };
    await runProcessHook({ ...base, hook_event_name: "PostToolUse", tool_response: "Exit code: 1\nOutput:\nexample" }, adapter);
    await runProcessHook({ ...base, hook_event_name: "PostToolUseFailure" }, adapter);
    const rows = readFileSync(join(root, ".devloop", "tool-calls.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(rows.map((row) => row.outcome)).toEqual(["succeeded", "failed"]);
  });
});

describe("TRAE session identity", () => {
  it("uses TRAECLI_THREAD_ID before inherited Codex variables", () => {
    const env = { TRAECLI_THREAD_ID: "01a27eec-thread", CODEX_THREAD_ID: "inherited-codex" };
    expect(identityFromEnvironment(env)).toEqual({ harness: "trae", sessionId: "01a27eec-thread" });
  });

  it("falls back to TRAECLI_SESSION_ID when thread id is empty", () => {
    const env = { TRAECLI_THREAD_ID: "", TRAECLI_SESSION_ID: "trae-session" };
    expect(identityFromEnvironment(env)).toEqual({ harness: "trae", sessionId: "trae-session" });
  });
});
