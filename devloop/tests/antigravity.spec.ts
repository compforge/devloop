import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { identityFromEnvironment, readOwner } from "../domain/context/session.js";

const plugin = fileURLToPath(new URL("../", import.meta.url));
const hooks = JSON.parse(readFileSync(join(plugin, "hooks.json"), "utf8")).devloop;
const conversationId = "537d13e1-cb45-4211-8a8f-b1e204cbafa9";

describe("Antigravity command hook", () => {
  let checkout: string;
  beforeEach(() => {
    checkout = realpathSync(mkdtempSync(join(tmpdir(), "devloop-antigravity-")));
    execFileSync("git", ["init", "-q", "-b", "topic", checkout]);
    writeFileSync(join(checkout, "AGENTS.md"), "# Sample project\n\n## References\n\n- [Design](design.md) — design notes\n");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(checkout, { recursive: true, force: true });
  });

  function run(event: string, fields: Record<string, unknown> = {}) {
    const group = hooks[event][0];
    const command = (group.hooks?.[0] ?? group).command;
    const result = spawnSync(command, {
      shell: true, cwd: plugin, encoding: "utf8", timeout: 10_000,
      input: JSON.stringify({ hookEventName: event, cwd: checkout, conversationId, ...fields }),
    });
    expect(result.status, result.stderr).toBe(0);
    return JSON.parse(result.stdout);
  }

  it("uses the payload checkout and speaks the native decision protocol", () => {
    const shell = (CommandLine: string) => ({ id: "shell", name: "run_command", args: { CommandLine } });
    expect(run("PreToolUse", { toolCall: shell("git status") })).toEqual({ decision: "allow" });
    expect(run("PreToolUse", { toolCall: shell("git add -A") })).toMatchObject({
      decision: "deny", reason: expect.stringContaining("broad `git add`"),
    });
    expect(run("PreToolUse", { cwd: "", toolCall: shell("git add -A") })).toEqual({ decision: "allow" });
  });

  it("retains failures without copying tool diagnostics into the ledger", () => {
    const toolCall = { id: "tool-1", name: "run_command", args: { CommandLine: "false" } };
    expect(run("PreToolUse", { toolCall })).toEqual({ decision: "allow" });
    expect(run("PostToolUse", { toolCall, error: "private output" })).toEqual({});
    const rows = readFileSync(join(checkout, ".devloop", "tool-calls.jsonl"), "utf8");
    expect(rows).not.toContain("private output");
    expect(rows.trim().split("\n").map(line => JSON.parse(line))).toMatchObject([
      { phase: "started", harness: "antigravity", call_id: "tool-1", session_id: conversationId },
      { phase: "finished", outcome: "failed", call_id: "tool-1" },
    ]);
  });

  it("injects Board changes and releases the writer when the conversation becomes idle", () => {
    const reply = run("SessionStart");
    expect(reply).toMatchObject({ injectSteps: [{ systemMessage: { systemMessage: expect.stringContaining("Design") } }] });
    run("PreInvocation");
    expect(run("PreInvocation")).toEqual({});
    const toolCall = { id: "edit", name: "edit_file", args: { Path: join(checkout, "AGENTS.md") } };
    expect(run("PreToolUse", { toolCall })).toEqual({ decision: "allow" });
    expect(readOwner(checkout)).toMatchObject({ harness: "antigravity", session_id: conversationId, pid: 0 });
    expect(run("PreToolUse", { toolCall, conversationId: "another" })).toMatchObject({ decision: "deny" });
    run("Stop", { fullyIdle: false });
    expect(readOwner(checkout)?.session_id).toBe(conversationId);
    run("Stop", { fullyIdle: true });
    expect(readOwner(checkout)).toBeUndefined();
    expect(run("PreInvocation")).toEqual({});
  }, 20_000);

  it("preferentially identifies Antigravity shell commands by their conversation", () => {
    vi.stubEnv("CODEX_THREAD_ID", "inherited");
    vi.stubEnv("ANTIGRAVITY_CONVERSATION_ID", conversationId);
    expect(identityFromEnvironment()).toEqual({ harness: "antigravity", sessionId: conversationId });
  });
});
