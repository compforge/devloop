import { afterEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PullRequestContext, type PullRequestSnapshot } from "@compforge/repokit";
import { prContextForRepo } from "../lib/forge.js";
import { evaluateGate } from "../domain/context/gate.js";
import { evaluateTool } from "../adapters/tools.js";

vi.mock("../lib/forge.js", () => ({ prContextForRepo: vi.fn() }));
const roots: string[] = [];
afterEach(() => { vi.resetAllMocks(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "devloop-pr-gate-")); roots.push(root);
  const git = (...args: string[]) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-C", root, ...args], { encoding: "utf8" }).trim();
  git("init", "-b", "feature"); git("config", "user.name", "Test"); git("config", "user.email", "test@example.com"); git("commit", "--allow-empty", "-m", "initial");
  const repository = { forge: { name: "github" }, path: "owner/repo" };
  const rows: PullRequestSnapshot[] = [{ repository, number: 1, state: "merged", sourceRepository: repository, sourceBranch: "feature", headSha: git("rev-parse", "HEAD") }];
  const reader = { forge: "github", provider: "github", listPullRequests: async () => ({ items: rows.map(({ repository, number }) => ({ repository, number })) }),
    getPullRequest: async (key: { number: number }) => rows.find(row => row.number === key.number)! };
  const context = new PullRequestContext(reader, { checkout: root, source: repository, targets: [repository], home: join(root, "state"), connection: "test" });
  vi.mocked(prContextForRepo).mockResolvedValue(context);
  return { root, reader, rows, git };
}
describe("PR decision queries", () => {
  // @case A failing gate is shared across files, isolated by checkout, and retried on the next invocation.
  it("checks each worktree once per patch and fails closed for every affected path", async () => {
    const { root, git } = fixture();
    git("worktree", "add", "-q", "-b", "other", "second");
    const lookup = vi.mocked(prContextForRepo).mockRejectedValue(new Error("offline"));
    const paths = ["one.ts", "two.ts", "second/one.ts"];
    const patch = paths.map(path => "*** Update File: " + path).join("\n");
    const run = () => evaluateTool({ harness: "codex", toolName: "apply_patch", cwd: root, toolInput: { patch } });
    const result = await run();
    expect(result.action).toBe("deny");
    expect(result.findings.filter(f => f.rule === "branch-merged")).toHaveLength(3);
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(lookup.mock.calls[1]![0]).toEqual(join(lookup.mock.calls[0]![0], "second"));
    await run();
    expect(lookup).toHaveBeenCalledTimes(4);
  });

  it("checks a new directory against the destination checkout, not the invocation checkout", async () => {
    const { root } = fixture();
    const outside = mkdtempSync(join(tmpdir(), "devloop-out-")); roots.push(outside);
    const run = (cwd: string, command: string) => evaluateTool({ harness: "claude", toolName: "Bash", cwd, toolInput: { command } });
    symlinkSync(root, join(outside, "checkout"));
    const denied = await run(outside, "printf ok > checkout/new/nested/log");
    expect(denied.findings).toContainEqual(expect.objectContaining({ rule: "branch-merged", message: expect.stringContaining("is inactive") }));
    expect((await run(root, `printf ok > '${outside}/new/nested/log'`)).action).toBe("allow");
    symlinkSync(join(root, "missing"), join(outside, "dangling"));
    expect((await run(outside, "printf ok > dangling/new/log")).findings[0]?.message).toContain("ENOENT");
    const unknown = await run(outside, 'T=$(mktemp -d); printf ok > "$T/log" 2>&1');
    expect(unknown).toMatchObject({ action: "warn", findings: [{ rule: "write-destination", severity: "warn" }] });
  });

  it("still checks a known redirect alongside a dynamic one", async () => {
    const { root } = fixture();
    const outside = mkdtempSync(join(tmpdir(), "devloop-out-")); roots.push(outside);
    symlinkSync(root, join(outside, "checkout"));
    const mixed = await evaluateTool({
      harness: "claude", toolName: "Bash", cwd: outside,
      toolInput: { command: 'cd -- checkout && echo ok > "$T/log" 2> new/log' },
    });
    expect(mixed.action).toBe("deny");
    expect(mixed.findings).toContainEqual(expect.objectContaining({ rule: "branch-merged", message: expect.stringContaining("is inactive") }));
  });

  it("consumes native observations without a devloop PR snapshot", async () => {
    const f = fixture(); expect((await evaluateGate(f.root)).inactive).toBe(true);
  });
  it("an unavailable PR cannot authorize a gate", async () => {
    const f = fixture(); f.reader.getPullRequest = async () => { throw new Error("offline"); };
    await expect(evaluateGate(f.root)).rejects.toThrow("offline");
  });
  it("a checkout change during a query invalidates the decision", async () => {
    const f = fixture();
    f.reader.getPullRequest = async () => { f.git("switch", "-c", "other"); return f.rows[0]!; };
    await expect(evaluateGate(f.root)).rejects.toThrow("Checkout changed");
  });
});

it("rejects two open PRs but accepts a verified empty association", async () => {
  const ambiguous = fixture();
  ambiguous.rows[0] = { ...ambiguous.rows[0]!, state: "open" };
  ambiguous.rows.push({ ...ambiguous.rows[0]!, number: 2 });
  await expect(evaluateGate(ambiguous.root)).rejects.toThrow("Multiple PRs match");
  const absent = fixture(); absent.rows.splice(0);
  expect((await evaluateGate(absent.root)).activePullRequest).toBeUndefined();
});
