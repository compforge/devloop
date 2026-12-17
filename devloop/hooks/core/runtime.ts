import { basename, dirname, isAbsolute, resolve } from "node:path";
import { findGitRoot, findAgentsDocument } from "../../domain/repo-layout.js";
import { WorkspaceContext } from "../../domain/context/workspace.js";
import { acquireOwner, clearActiveRepo, recordActiveRepo, releaseOwner, type CodingSession, type SessionIdentity } from "../../domain/context/session.js";
import { appendToolCall, TOOL_CALL_SCHEMA, toolCallStartedAt } from "../../domain/context/tool-calls.js";
import { findContainingWorkspace, maybeRegisterWorkspace } from "../../domain/workspace.js";
import { boardSession, BoardRuntime } from "../../domain/board/runtime.js";
import { BoardStore } from "../../domain/board/store.js";
import { currentBranch, listCheckouts } from "../../lib/git-state.js";
import type { Change, Decision } from "./domain.js";
import { evaluateChange } from "./policy.js";

/** A single projected invocation shared by policy, checkout tracking and the ledger. */
export interface ToolCall {
  readonly session: SessionIdentity;
  readonly change: Change;
  readonly callId: string;
  readonly paths?: readonly string[];
}

/** Refresh discoverable workspace facts and construct the shared Board for session startup. */
export async function initializeBoard(session: CodingSession): Promise<{ readonly runtime?: BoardRuntime; readonly watchPaths: readonly string[] }> {
  const directory = session.cwd;
  const workspaceRoot = findContainingWorkspace(directory) ?? maybeRegisterWorkspace(directory);
  const workspace = workspaceRoot ? WorkspaceContext.refresh(workspaceRoot) : undefined;
  const repo = findGitRoot(directory);
  const root = workspaceRoot ?? repo;
  if (!root) return { watchPaths: [] };
  const runtime = new BoardRuntime(root, boardSession(session), workspace, repo);
  const watchPaths = new Set<string>();
  if (workspace?.agentsDocument.path) watchPaths.add(workspace.agentsDocument.path);
  for (const project of workspace?.subprojects ?? []) {
    const agents = findAgentsDocument(project.path);
    if (agents) watchPaths.add(agents);
  }
  if (repo) {
    const agents = findAgentsDocument(repo);
    if (agents) watchPaths.add(agents);
  }
  return { runtime, watchPaths: [...watchPaths] };
}

export function afterCwdChanged(session: CodingSession): void {
  const repo = findGitRoot(session.cwd);
  const workspace = findContainingWorkspace(session.cwd);
  if (repo && workspace) recordActiveRepo(workspace, repo, session.sessionId);
}

const STATE_SUBCOMMANDS = new Set(["commit", "push", "checkout", "switch", "reset", "merge", "rebase", "pull", "fetch"]);
function afterTool({ session, change }: ToolCall): void {
  for (const target of change.targets) {
    if (target.kind !== "command" || !target.subcommand || !STATE_SUBCOMMANDS.has(target.subcommand) || !target.workingDirectory.path) continue;
    const repo = findGitRoot(target.workingDirectory.path); if (!repo) continue;
    const workspace = findContainingWorkspace(repo); if (workspace) recordActiveRepo(workspace, repo, session.sessionId);
    if (target.subcommand !== "fetch") acquireOwner(repo, session, currentBranch(repo) ?? "");
  }
}

export function afterFileChanged(path: string): void {
  if (basename(path) !== "AGENTS.md") return;
  const workspace = findContainingWorkspace(path);
  if (workspace) WorkspaceContext.refresh(workspace);
}

/**
 * @spec Recording failures cannot bypass admission. Only completed successful operations refresh checkout state.
 * @see {@link component://devloop/docs/harness-adapters.md}
 */
export function beginTool(call: ToolCall): Promise<Decision> {
  recordToolCall(call, "started");
  return evaluateChange(call.change, call.session);
}

export function finishTool(call: ToolCall, outcome: "succeeded" | "failed"): void {
  recordToolCall(call, outcome);
  if (outcome === "succeeded") afterTool(call);
}

function recordToolCall(call: ToolCall, status: "started" | "succeeded" | "failed"): void {
  const { session, change, callId, paths = [] } = call;
  const directory = change.cwd;
  const anchors: string[] = [];
  for (const target of change.targets) {
    if (target.kind === "file_change") {
      const path = isAbsolute(target.path) ? target.path : resolve(directory, target.path);
      anchors.push(dirname(path));
    } else if (target.workingDirectory.path) anchors.push(target.workingDirectory.path);
  }
  for (const value of paths) {
    const path = isAbsolute(value) ? value : resolve(directory, value);
    anchors.push(dirname(path));
  }
  if (anchors.length === 0) anchors.push(directory);
  const timestamp = Date.now() / 1_000;
  const phase = status === "started" ? "started" : "finished";
  const roots = new Set<string>();
  for (const anchor of new Set(anchors)) {
    // Observed paths can be missing or unreadable. Losing a timing record must not
    // skip policy evaluation; rules independently resolve their targets fail-closed.
    try { const root = findGitRoot(anchor); if (root) roots.add(root); }
    catch { /* Keep recording other known checkouts without inventing a location. */ }
  }
  for (const root of roots) {
    try {
      const record: Record<string, string | number> = {
        schema: TOOL_CALL_SCHEMA, kind: "tool_call", phase, ts: timestamp, call_id: callId,
        session_id: session.sessionId, harness: session.harness, tool: change.tool,
      };
      if (phase === "finished") {
        record.outcome = status;
        const started = toolCallStartedAt(root, callId, timestamp);
        if (started !== undefined) record.duration_ms = Math.max(0, Math.round((timestamp - started) * 1_000));
      }
      appendToolCall(root, record, timestamp);
    } catch (error) {
      console.warn("devloop tool recording failed", session.harness, callId, root, String(error));
    }
  }
}

export async function endSession(session: CodingSession): Promise<void> {
  // Cleanup needs only the session location; inspection must not delay releasing ownership.
  // Board cleanup is cwd-independent and must not prevent owner release on storage failure.
  try { await new BoardStore(boardSession(session)).clear(); }
  catch { /* BoardStore has recorded the storage error. */ }
  releaseSessionOwners(session, { ending: true });
}

export function releaseSessionOwners(
  session: CodingSession,
  { locations = [], ending = false }: { locations?: readonly string[]; ending?: boolean } = {},
): void {
  const directory = session.cwd;
  const direct = findGitRoot(directory);
  const workspace = findContainingWorkspace(directory) ?? (direct ? findContainingWorkspace(direct) : undefined);
  if (ending && workspace) clearActiveRepo(workspace, session.sessionId);
  const candidates = new Set<string>();
  if (direct) candidates.add(direct);
  const workspaceContext = workspace ? WorkspaceContext.load(workspace) ?? WorkspaceContext.refresh(workspace) : undefined;
  for (const project of workspaceContext?.subprojects ?? []) {
    const repo = findGitRoot(project.path); if (repo) candidates.add(repo);
  }
  for (const location of locations) {
    try {
      const repo = findGitRoot(location);
      if (repo) candidates.add(repo);
    } catch { /* Continue releasing owners in the remaining workspaces. */ }
  }
  for (const repo of [...candidates]) {
    // One unavailable repository must not prevent releasing the known session owners.
    try { for (const checkout of listCheckouts(repo)) if (checkout.path) candidates.add(checkout.path); }
    catch { /* Keep direct and already-known candidates; never invent a checkout path. */ }
  }
  for (const repo of candidates) {
    try { releaseOwner(repo, session); }
    catch (error) { console.warn("devloop checkout writer release failed", repo, String(error)); }
  }
}
