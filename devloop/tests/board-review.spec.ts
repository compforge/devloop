import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { afterCompact, userPromptOutput } from "../adapters/process-hooks.js";
import { BoardRuntime } from "../domain/board/runtime.js";
import { REVIEW_STALE_SECONDS, now } from "../domain/context/base.js";
import { branchSegment, saveSegment, segmentFile } from "../domain/context/store.js";
import type { JsonObject } from "../lib/config.js";

let root: string;
const sha = "abc123456789";
function record(fields: JsonObject, branch = "feature"): void {
  saveSegment(root, branchSegment(branch, "review"), {
    reviewed_sha: sha, count: 0, failed: 0, generated_at: now(), ...fields,
  });
}
async function runtime(): Promise<BoardRuntime> {
  const board = await BoardRuntime.forSession({ cwd: root, sessionId: "review-session", harness: "claude" });
  expect(board).toBeDefined();
  return board!;
}
async function prompt(): Promise<string> {
  return JSON.stringify(await userPromptOutput({ cwd: root, harness: "claude", sessionId: "review-session" }));
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "devloop-board-review-")));
  vi.stubEnv("DEVLOOP_CONFIG_DIR", join(root, "config"));
  execFileSync("git", ["init", "-q", "-b", "feature", root]);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe("Review state through the TypeScript Board", () => {
  // case:review-state-to-prompt Test the actual state source and hook, not an invented Board item.
  it.each([
    ["running", 0, 0, "running"],
    ["error", 0, 0, "review errored"],
    ["failed", 0, 0, "review errored"],
    ["completed_with_errors", 0, 0, "review incomplete"],
    ["completed_with_errors", 1, 2, "2 file(s) failed"],
    ["completed_with_warnings", 0, 0, "review warnings"],
    ["success", 0, 0, "clean (no findings)"],
    ["success", 2, 0, "2 finding(s)"],
  ])("delivers %s (%i findings, %i failures)", async (status, count, failed, expected) => {
    record({ status, count, failed });
    const board = await runtime();
    expect(await board.text()).toContain(expected);
    const output = await prompt();
    expect(output).toContain("Review:");
    expect(output).toContain(expected);
    expect(output).toContain(sha.slice(0, 9));
    expect(output).toContain(segmentFile(root, branchSegment("feature", "review")));
    if (status !== "success") expect(output).not.toContain("clean (no findings)");
  });

  it("reports a stale run using the existing timeout", async () => {
    record({ status: "running", generated_at: now() - REVIEW_STALE_SECONDS - 1 });
    expect(await prompt()).toContain("Review: stale");
  });

  it("includes the failure reason and does not call unknown statuses clean", async () => {
    record({ status: "error", message: "review runner not found: /plugin/scripts/run_review.py" });
    expect(await prompt()).toContain("review runner not found");
    record({ status: "interrupted" });
    expect(await prompt()).toContain("review interrupted");
  });

  it("does not project absent, skipped, or unidentified runs", async () => {
    expect(await prompt()).not.toContain("Review:");
    record({ status: "skipped" });
    expect(await prompt()).not.toContain("Review:");
    record({ status: "error", reviewed_sha: "" });
    expect(await prompt()).not.toContain("Review:");
  });

  it("only delivers the focused branch review", async () => {
    record({ status: "error" }, "other");
    expect(await prompt()).not.toContain("Review:");
    execFileSync("git", ["-C", root, "symbolic-ref", "HEAD", "refs/heads/other"]);
    expect(await prompt()).toContain("review errored");
  });


  // @case A -> empty B -> A retains A's consumed review; B's own review has an independent queue.
  it("retains branch notes across focus changes and process-like runtime reloads", async () => {
    record({status:"success", count:1});
    expect(await prompt()).toContain("1 finding(s)");
    execFileSync("git", ["-C",root,"symbolic-ref","HEAD","refs/heads/other"]);
    const empty = await prompt();
    expect(empty).not.toContain("Review:");
    expect(empty).not.toContain("removed");
    record({status:"success", count:2}, "other");
    expect(await prompt()).toContain("2 finding(s)");
    execFileSync("git", ["-C",root,"symbolic-ref","HEAD","refs/heads/feature"]);
    expect(await prompt()).not.toContain("Review:");
    expect(await (await runtime()).text()).toContain("1 finding(s)");
    execFileSync("git", ["-C",root,"symbolic-ref","HEAD","refs/heads/other"]);
    expect(await prompt()).not.toContain("Review:");
    record({status:"success", count:3}, "other");
    expect(await prompt()).toContain("3 finding(s)");
  });

  // case:review-result-delivery A status transition reopens delivery; compaction does not.
  it("delivers changes once without replaying events after compaction", async () => {
    record({ status: "running" });
    expect(await (await runtime()).deliverPrompt("session_start") ?? "").not.toContain("Review:");
    expect(await prompt()).toContain("Review: running");
    expect(await prompt()).not.toContain("Review:");
    record({ status: "error", message: "review runner not found" });
    expect(await prompt()).toContain("review errored");
    expect(await prompt()).not.toContain("Review:");
    await afterCompact({ cwd: root, harness: "claude", sessionId: "review-session" });
    expect(await prompt()).not.toContain("Review:");
    record({ status: "success", count: 1 });
    expect(await prompt()).toContain("1 finding(s)");
    expect(await prompt()).not.toContain("Review:");
  });
});
