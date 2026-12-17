import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { resolveProcessHarness } from "../adapters/hook-payload.js";

const plugin = fileURLToPath(new URL("../", import.meta.url));
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

describe("TRAE process-hook harness resolution", () => {
  it("selects trae only when the shared Codex manifest got an absolute __PLUGIN_DIR__", () => {
    expect(resolveProcessHarness({
      DEVLOOP_HARNESS: "codex",
      DEVLOOP_HOOKS_DIR: "/Users/demo/.trae/plugins/cache/devloop/0.6.22/hooks",
    })).toBe("trae");
    // TRAE on macOS resolves the token through /private as well.
    expect(resolveProcessHarness({
      DEVLOOP_HARNESS: "codex",
      DEVLOOP_HOOKS_DIR: "/private/tmp/plugin/hooks",
    })).toBe("trae");
    // Codex leaves the literal token; the codex dialect must remain unchanged.
    expect(resolveProcessHarness({
      DEVLOOP_HARNESS: "codex",
      DEVLOOP_HOOKS_DIR: "__PLUGIN_DIR__",
    })).toBe("codex");
    expect(resolveProcessHarness({ DEVLOOP_HARNESS: "codex" })).toBe("codex");
  });

  it("lets explicit per-Harness manifests win", () => {
    expect(resolveProcessHarness({ DEVLOOP_HARNESS: "trae" })).toBe("trae");
    expect(resolveProcessHarness({ DEVLOOP_HARNESS: "claude", DEVLOOP_HOOKS_DIR: "/x/hooks" })).toBe("claude");
    expect(resolveProcessHarness({ DEVLOOP_HARNESS: "antigravity" })).toBe("antigravity");
    expect(resolveProcessHarness({})).toBe("claude");
  });

  it("ships the TRAE marker on every shared codex-manifest command", () => {
    const manifest = JSON.parse(readFileSync(join(plugin, "hooks", "hooks.codex.json"), "utf8"));
    const commands = Object.values(manifest.hooks).flatMap((groups: any) =>
      groups.flatMap((group: any) => group.hooks.map((hook: any) => hook.command as string)));
    expect(commands.length).toBeGreaterThan(0);
    for (const command of commands) {
      expect(command).toContain('DEVLOOP_HOOKS_DIR="__PLUGIN_DIR__"');
      expect(command).toContain("dist/hooks/runtime.js");
    }
  });
});

describe("shared marketplace hook bundle", () => {
  const manifest = JSON.parse(readFileSync(join(plugin, "hooks", "hooks.codex.json"), "utf8"));
  it.each(["trae", "codex"])("records %s failures through the registered commands", (harness) => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "devloop-hook-events-")));
    roots.push(root);
    execFileSync("git", ["init", "-q", "-b", "main", root]);
    const run = (event: string, command: string, response?: string) => {
      const registered: string = manifest.hooks[event][0].hooks[0].command;
      const hook = harness === "trae" ? registered.replaceAll("__PLUGIN_DIR__", join(plugin, "hooks")) : registered;
      const result = spawnSync(hook, {
        shell: true, cwd: root, encoding: "utf8", timeout: 10_000,
        env: { ...process.env, CLAUDE_PLUGIN_ROOT: plugin, TRAECLI_THREAD_ID: "outer-session" },
        input: JSON.stringify({
          hook_event_name: event, tool_name: "Bash", cwd: root, session_id: "inner-session",
          tool_input: { command, workdir: root }, tool_use_id: command, tool_response: response,
        }),
      });
      expect(result.status, result.stderr).toBe(0);
      return JSON.parse(result.stdout);
    };
    run("PreToolUse", "false");
    if (harness === "trae") run("PostToolUseFailure", "false");
    else run("PostToolUse", "false", "Exit code: 1\nOutput:\n");
    const ledger = readFileSync(join(root, ".devloop", "tool-calls.jsonl"), "utf8");
    expect(ledger.trim().split("\n").map(line => JSON.parse(line))).toMatchObject([
      { harness, session_id: "inner-session", phase: "started" },
      { harness, session_id: "inner-session", phase: "finished", outcome: "failed" },
    ]);
    expect(run("PreToolUse", "git commit -m test")).toMatchObject({
      hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: expect.stringContaining("protected branch") },
    });
  }, 15_000);
});
