import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
    writeFileSync(join(cwd, "aidecli"), `#!/usr/bin/env node
const fs = require("node:fs");
fs.appendFileSync(process.env.INPUT_LOG, fs.readFileSync(0, "utf8") + "\\n");
`, { mode: 0o700 });
    const env = {
      ...process.env, DSH_HOME: join(cwd, "dsh"), DSH_AGENTS_HOME: join(cwd, "agents"),
      PATH: cwd + ":" + process.env.PATH, INPUT_LOG: join(cwd, "inputs"),
      AIDE_HOME: join(cwd, "aide"), AIDE_FS_TOKEN: "", AIDE_BASE_URL: "", AIDE_PORT: "0",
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
    const inputs = readFileSync(env.INPUT_LOG, "utf8").trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(inputs.map(i => [i.sender, i.receiver, i.text]), [
      ["me", "dsh", "question"], ["dsh", "me", "answer"],
    ]);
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
  const session = agent.session;
  session.append("turn/start", { turn: 1 });
  session.append("step/start", { turn: 1, step: 1 });
  session.append("user/message", {
    id: randomUUID(), role: "user", source: { kind: "user" },
    content: [{ type: "text", text: "question" }],
  }, { surfaceOp: "append" });
  session.append("assistant/message", {
    turn: 1, step: 1, stream: [],
    message: {
      id: randomUUID(), role: "assistant", source: { kind: "model", provider: "fixture", model: "fixture" },
      content: [{ type: "text", text: "answer" }],
    },
  }, { surfaceOp: "append" });
  session.append("turn/end", { turn: 1, reason: { kind: "completed" } });
}
