import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const bundles = {
  devloop: ["git-ops", "gcam", "gcamp", "gcampr", "monitor", "review", "validate"],
  "code-taste": ["code-taste"],
  quality: ["e2e", "perf", "trajectory"],
  aide: ["context"],
};

// Replace the one-shot model runner with a probe in the same DSH profile.
if (import.meta.main) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "devloop-dsh-")));
  try {
    const env = {
      ...process.env, DSH_HOME: join(cwd, "dsh"), DSH_AGENTS_HOME: join(cwd, "agents"),
      DEVLOOP_CONFIG_DIR: join(cwd, "config"),
    };
    const dsh = (...args) => execFileSync("dsh", args, { cwd, env, encoding: "utf8", timeout: 60_000 });
    execFileSync("git", ["init", "-q", "-b", "feature"], { cwd });
    writeFileSync(join(cwd, "AGENTS.md"), "# Project\n\n## References\n\n- [Design](design.md) — Project design\n");
    writeFileSync(join(cwd, "design.md"), "# Design\n");
    const patch = join(cwd, "probe.yml");
    writeFileSync(patch, `- id: headless-runner
  disabled: true
- insert:
    - id: marketplace-test
      name: ${JSON.stringify(import.meta.filename)}
`);
    dsh("headless", "--dump-config");
    dsh("plugin", "--profile", "headless", "add", ...Object.keys(bundles).map(dir => resolve(import.meta.dirname, "../..", dir)));
    assert.match(dsh("headless", "--patch", patch, "probe"), /DSH marketplace passed/);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export const inject = ["skills", "agents", "tools", "agentDefaultModel"];

export function apply(ctx) {
  const exit = ctx.get("appExit");
  verify(ctx).then(() => {
    console.log("DSH marketplace passed");
    exit(0);
  }, error => {
    console.error(error);
    exit(1);
  });
}

async function verify(ctx) {
  await ctx.get("loader").await();
  for (const [provider, names] of Object.entries(bundles)) {
    for (const name of names) {
      const skill = await ctx.skills.get(name);
      assert.equal(skill?.provider, provider, name);
      assert.ok(skill.content.trim(), name);
    }
  }
  const { agent } = await ctx.agents.create({
    sessionId: `session-${randomUUID()}`, meta: { cwd: process.cwd() },
    agentOptions: ctx.agentDefaultModel.currentSelection(),
  });
  const board = agent.inbox.nextStep.find(message => message.source.kind === "devloop");
  assert.match(JSON.stringify(board?.content), /design\.md/);
  const decision = await ctx.waterfall("tools/pre-execute",
    { agent, name: "bash", arguments: { command: "git add --all" } }, async () => ({ kind: "allow" }));
  assert.equal(decision.kind, "deny");
  assert.match(decision.reason, /broad `git add`/);
}
