import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

// Exercise the artifact used by Git marketplace installations, which have no node_modules.
describe("standalone process hook", () => {
  it.each(["claude", "codex"])("preserves %s protection decisions without validation gates or npm dependencies", (harness) => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "devloop-hook-bundle-"))); roots.push(root);
    const entry = join(root, "runtime.mjs");
    copyFileSync(new URL("../dist/hooks/runtime.js", import.meta.url), entry);
    execFileSync("git", ["init", "-q", "-b", "feature", root]);
    mkdirSync(join(root, ".devloop"));
    writeFileSync(join(root, ".devloop/config.json"), JSON.stringify({ lifecycle: { default: { pre_commit: ["review"], post_commit: ["review"] } } }));
    writeFileSync(join(root, "go.mod"), "module example.com/service\n");
    writeFileSync(join(root, "Makefile"), "lint:\n\t@true\n");
    const run = (command = "git commit -m test", extraInput: Record<string, string> = {}) => {
      const result = spawnSync(process.execPath, [entry], {
        cwd: root, encoding: "utf8", timeout: 10_000,
        env: { ...process.env, NODE_PATH: "", DEVLOOP_HARNESS: harness, DEVLOOP_CONFIG_DIR: join(root, "config"), DEVLOOP_REPOCLI: join(root, "missing-repocli"), PLUGIN_ROOT: root },
        input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: harness === "codex" ? "exec_command" : "Bash", cwd: root, session_id: "bundle", tool_input: harness === "codex" ? { cmd: command, workdir: root, ...extraInput } : { command, ...extraInput } }),
      });
      expect(result.status, result.stderr).toBe(0);
      return JSON.parse(result.stdout);
    };
    expect(run().hookSpecificOutput?.permissionDecision).not.toBe("deny");
    // +case=Runtime-only redirects give context without overriding the harness's own admission decision.
    const warning = run('T=$(mktemp -d); printf ok > "$T/count.log" 2>&1');
    expect(warning.hookSpecificOutput).toEqual({
      hookEventName: "PreToolUse", additionalContext: expect.stringContaining("checkout owner"),
    });
    expect(run('git add -A > "$T/count.log"').hookSpecificOutput.permissionDecision).toBe("deny");
    // Missing observation paths do not introduce a validation evidence gate.
    expect(run(undefined, { path: join(root, "missing", "file.ts") }).hookSpecificOutput?.permissionDecision).not.toBe("deny");
    // A failed lookup for the actual command target must reach fail-closed rules.
    expect(run(`git -C "${join(root, "missing")}" commit -m test`)).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: expect.stringContaining("fail-closed") } });
    symlinkSync("go.mod", join(root, "package.json"));
    expect(run().hookSpecificOutput?.permissionDecision).not.toBe("deny");
    execFileSync("git", ["-C", root, "symbolic-ref", "HEAD", "refs/heads/main"]);
    expect(run()).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: expect.stringContaining("protected branch") } });
  });
});
