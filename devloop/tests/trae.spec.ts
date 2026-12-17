import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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

// TRAE installs the same committed bundle as every Git marketplace host; exercise
// the exact environment its substituted command produces.
describe("TRAE standalone hook bundle", () => {
  it("routes Claude-shaped TRAE payloads through the shared guard", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "devloop-trae-bundle-")));
    roots.push(root);
    const entry = join(root, "runtime.mjs");
    writeFileSync(entry, readFileSync(join(plugin, "dist", "hooks", "runtime.js")));
    execFileSync("git", ["init", "-q", "-b", "main", root]);
    writeFileSync(join(root, "go.mod"), "module example.com/service\n");

    const run = (command: string) => {
      const result = spawnSync(process.execPath, [entry], {
        cwd: root,
        encoding: "utf8",
        timeout: 10_000,
        env: {
          ...process.env,
          NODE_PATH: "",
          // This is what hooks.codex.json looks like after TRAE substitution.
          DEVLOOP_HARNESS: "codex",
          DEVLOOP_HOOKS_DIR: join(plugin, "hooks"),
          DEVLOOP_REPOCLI: join(root, "missing-repocli"),
          PLUGIN_ROOT: plugin,
        },
        input: JSON.stringify({
          hook_event_name: "PreToolUse",
          tool_name: "Bash",
          cwd: root,
          session_id: "trae-bundle-session",
          tool_input: { command },
        }),
      });
      expect(result.status, result.stderr).toBe(0);
      return JSON.parse(result.stdout);
    };

    expect(run("git commit -m test")).toMatchObject({
      hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: expect.stringContaining("protected branch") },
    });
  });
});
