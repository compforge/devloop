import { Context } from "@deepseek-ai/cordis";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PreToolDecision } from "@deepseek-ai/dsh-tools";
import { describe, expect, it } from "vitest";
import * as dshPlugin from "../adapters/dsh/index.js";
import { claudeProcessAdapter } from "../adapters/claude/index.js";
import { codexProcessAdapter } from "../adapters/codex/index.js";
import { beginTool, commandTargets, finishTool, type ToolCall } from "../core.js";
import { runProcessHook } from "../adapters/process-hooks.js";


describe("harness adapters", () => {
  it("admits a new host through core operations without process-hook fields", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "devloop-core-"));
    try {
      execFileSync("git", ["init", "-q", "-b", "main", cwd]);
      const command = "git commit -m test";
      const call: ToolCall = {
        session: { harness: "sample", sessionId: "demo" },
        callId: "operation",
        change: {
          tool: "terminal", cwd, command,
          targets: commandTargets(command, { path: cwd, source: "session" }),
        },
      };
      expect(await beginTool(call)).toMatchObject({ action: "deny" });
      finishTool(call, "failed");
      const rows = readFileSync(join(cwd, ".devloop", "tool-calls.jsonl"), "utf8");
      expect(rows.trim().split("\n").map(line => JSON.parse(line))).toMatchObject([
        { harness: "sample", phase: "started" },
        { harness: "sample", phase: "finished", outcome: "failed" },
      ]);
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });

  it("maps Claude Code payloads into the shared guard", async () => {
    const output = await runProcessHook({
      hook_event_name: "PreToolUse", tool_name: "Bash", cwd: process.cwd(), session_id: "s1",
      tool_input: { command: "git add -A" },
    }, claudeProcessAdapter);
    expect(output).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
  });

  it("does not emit Claude-only watchPaths to Codex", async () => {
    // Adapter shape must not depend on the developer checkout's live PR/history or workspace size.
    const root = mkdtempSync(join(tmpdir(), "devloop-codex-shape-"));
    try {
      execFileSync("git", ["init", "-q", "-b", "feature", root]);
      writeFileSync(join(root, "AGENTS.md"), "# Project\n");
      const output = await runProcessHook({ hook_event_name: "SessionStart", cwd: root, session_id: "s1" }, codexProcessAdapter);
      expect(JSON.stringify(output)).not.toContain("watchPaths");
      const claude = await runProcessHook({ hook_event_name: "SessionStart", cwd: root, session_id: "s1" }, claudeProcessAdapter);
      expect(JSON.stringify(claude)).toContain("watchPaths");
    } finally { rmSync(root, {recursive:true, force:true}); }
  });

  it("keeps harness identity in the selected adapter instead of guessing from payload shape", async () => {
    expect(claudeProcessAdapter.harness).toBe("claude");
    expect(codexProcessAdapter.harness).toBe("codex");
    expect(await runProcessHook({ hook_event_name: "PreToolUse", model: "claude-opus-4-1" }, claudeProcessAdapter)).toEqual({});
  });

  it("registers the same guard natively in Cordis", async () => {
    const listeners = new Map<string, (...args: never[]) => unknown>();
    const ctx = {
      on: (event: string, value: (...args: never[]) => unknown) => { listeners.set(event, value); },
      logger: () => ({ warn: () => undefined }),
    } as unknown as Context;
    dshPlugin.apply(ctx, { cwd: process.cwd() });
    expect([...listeners.keys()]).toEqual([
      "agent/created",
      "agent/pre-step",
      "tools/pre-execute",
      "tools/post-execute",
      "agent/disposed",
    ]);
    const listener = listeners.get("tools/pre-execute") as unknown as
      ((exec: Record<string, unknown>, next: () => Promise<PreToolDecision>) => Promise<PreToolDecision>);
    expect(listener).toBeDefined();
    const result = await listener!({ name: "Bash", arguments: { command: "git add --all" } }, async () => ({ kind: "allow" }));
    expect(result).toMatchObject({ kind: "deny", reason: expect.stringContaining("broad `git add`") });
    const post = listeners.get("tools/post-execute") as unknown as
      (exec: object, result: object, next: () => Promise<object>) => Promise<object>;
    const args = Object.freeze({ command: "true" });
    await post({ name: "bash", arguments: args }, { isError: false }, async () => ({}));
    expect(args).toEqual({ command: "true" });
  });

  it("waits for the DSH agent and tool runtimes before mounting", async () => {
    const ctx = new Context();
    const fiber = ctx.plugin(dshPlugin, { cwd: process.cwd() });

    await fiber.await();
    expect(fiber.state).toBe(0);

    ctx.provide("agents", {});
    await fiber.await();
    expect(fiber.state).toBe(0);

    ctx.provide("tools", {});
    await fiber.await();
    expect(fiber.state).toBe(2);

    await ctx.fiber.dispose();
  });

  it("validates DSH bundle configuration while mounting", async () => {
    const ctx = new Context();
    ctx.provide("agents", {});
    ctx.provide("tools", {});
    const fiber = ctx.plugin(dshPlugin, { cwd: 42 } as never);
    await expect(fiber.await()).rejects.toThrow();
    await ctx.fiber.dispose();
  });
});
