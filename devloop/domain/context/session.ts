import { realpathSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { runCommand } from "../../lib/process.js";
import { currentBranch } from "../../lib/git-state.js";
import { now } from "./base.js";
import { appendLedger, stateDirectory, workingTreeStateDirectory } from "./store.js";
import { ACTIVE_REPO_TTL_SECONDS } from "./base.js";

export const OWNER_TTL_SECONDS = 1_800;

export interface SessionIdentity { readonly harness: "claude" | "codex" | "trae" | "dsh" | "opencode" | "antigravity" | "unknown"; readonly sessionId: string }
export interface OwnerRecord { readonly harness: string; readonly session_id: string; readonly pid: number; readonly branch: string; readonly acquired_at?: number }

export function identityFromEnvironment(): SessionIdentity {
  if (process.env.DEVLOOP_HARNESS === "opencode" && process.env.DEVLOOP_SESSION_ID) return { harness: "opencode", sessionId: process.env.DEVLOOP_SESSION_ID };
  if (process.env.DSH_SHELL === "1" && process.env.DSH_SESSION_ID) return { harness: "dsh", sessionId: process.env.DSH_SESSION_ID };
  const antigravity = process.env.ANTIGRAVITY_CONVERSATION_ID;
  if (antigravity) return { harness: "antigravity", sessionId: antigravity };
  // TRAE CLI exports the stable thread id to model-run shells; hook processes
  // receive the same id as payload.session_id in a normal (non-nested) session.
  // `||` (not `??`) so an explicitly empty env value falls through.
  const trae = process.env.TRAECLI_THREAD_ID || process.env.TRAECLI_SESSION_ID;
  if (trae) return { harness: "trae", sessionId: trae };
  const codex = process.env.CODEX_THREAD_ID ?? process.env.CODEX_SESSION_ID;
  if (codex) return { harness: "codex", sessionId: codex };
  if (process.env.CLAUDE_CODE_SESSION_ID) return { harness: "claude", sessionId: process.env.CLAUDE_CODE_SESSION_ID };
  return { harness: "unknown", sessionId: "" };
}

function safeHarness(harness: string): string { return harness.trim().toLowerCase().replace(/[^A-Za-z0-9._-]/g, "-") || "unknown"; }
function lockFile(repo: string): string { return join(workingTreeStateDirectory(repo), "owner.lock"); }
function legacyLockFile(repo: string, harness: string): string { return join(workingTreeStateDirectory(repo), `${safeHarness(harness)}.owner.lock`); }

function readOwnerFile(path: string): OwnerRecord | undefined {
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value as OwnerRecord : undefined;
  } catch { return undefined; }
}



function pidAlive(pid: unknown): boolean {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
}

function active(owner: OwnerRecord | undefined, at: number): boolean {
  return owner !== undefined && (pidAlive(owner.pid) || at - (owner.acquired_at ?? 0) < OWNER_TTL_SECONDS);
}

export function foreignOwner(repo: string, sessionId: string, harness = "claude", at = now()): OwnerRecord | undefined {
  const owner = anyActiveOwner(repo, at);
  return owner && (owner.session_id !== sessionId || owner.harness !== safeHarness(harness)) ? owner : undefined;
}

function legacyOwner(repo: string, at = now()): OwnerRecord | undefined {
  const current = readOwnerFile(lockFile(repo));
  if (active(current, at)) return current;
  try {
    for (const name of readdirSync(workingTreeStateDirectory(repo))) {
      if (!name.endsWith(".owner.lock")) continue;
      const owner = readOwnerFile(join(workingTreeStateDirectory(repo), name));
      if (active(owner, at)) return owner;
    }
  } catch { /* no state directory */ }
  return undefined;
}

type WriterAction = "status" | "claim" | "release";
interface WriterState {
  readonly checkout: string;
  readonly action: "free" | "held" | "busy" | "claimed" | "released";
  readonly writer?: { readonly owner: string; readonly pid: number };
}

function writer(repo: string, action: WriterAction, args: readonly string[]): WriterState {
  const result = runCommand("repocli", ["worktree", "writer", action, ...args, "--repo", repo, "--json", "--timeout", "4s"]);
  if (!result.ok) throw new Error(`repocli worktree writer ${action} failed for ${repo}: ${result.stderr || result.stdout}`);
  const reply = JSON.parse(result.stdout);
  if (reply.command !== `repocli worktree writer ${action}` || reply.outcome !== "succeeded" || reply.data?.checkout !== realpathSync(repo)) {
    throw new Error(`Unconfirmed checkout writer ${action} for ${repo}`);
  }
  return reply.data;
}

export function readOwner(repo: string): OwnerRecord | undefined { return anyActiveOwner(repo); }

export function anyActiveOwner(repo: string, at = now()): OwnerRecord | undefined {
  const status = writer(repo, "status", []);
  if (status.action === "free") return legacyOwner(repo, at);
  if (!status.writer || status.action !== "held") throw new Error("Invalid checkout writer status");
  const {owner, pid} = status.writer;
  const [harness = "unknown", ...parts] = owner.split(":");
  return {harness, session_id: parts.join(":") || owner, branch: currentBranch(repo) ?? "", pid};
}

function writerPid(harness: SessionIdentity["harness"]): number {
  // The Antigravity hook subprocess has no documented session-lifetime PID.
  if (harness === "antigravity") return 0;
  return harness === "opencode" ? process.pid : process.ppid;
}

export function acquireOwner(repo: string, identity: SessionIdentity, _branch = "", at = now(), pid = writerPid(identity.harness)): boolean {
  if (!identity.sessionId) return !anyActiveOwner(repo, at);
  const harness = safeHarness(identity.harness);
  const legacy = legacyOwner(repo, at);
  if (legacy && (legacy.session_id !== identity.sessionId || legacy.harness !== harness)) return false;
  const owner = `${harness}:${identity.sessionId}`;
  const state = writer(repo, "claim", ["--owner", owner, "--pid", String(pid)]);
  if (state.action === "busy") return false;
  if (state.action !== "claimed" || state.writer?.owner !== owner) throw new Error("Unconfirmed checkout writer claim");
  return true;
}

export function releaseOwner(repo: string, identity: SessionIdentity): boolean {
  if (!identity.sessionId) return false;
  const harness = safeHarness(identity.harness);
  let released = writer(repo, "release", ["--owner", `${harness}:${identity.sessionId}`]).action === "released";
  const current = readOwnerFile(lockFile(repo));
  if (current?.session_id === identity.sessionId && current.harness === harness) {
    try { unlinkSync(lockFile(repo)); released = true; } catch { /* already absent */ }
  }
  const legacy = readOwnerFile(legacyLockFile(repo, harness));
  if (legacy?.session_id === identity.sessionId) {
    try { unlinkSync(legacyLockFile(repo, harness)); released = true; } catch { /* already absent */ }
  }
  return released;
}

export function repositoryName(repo: string): string { return basename(repo); }

export function sessionName(sessionId?: string): string {
  return (sessionId ?? identityFromEnvironment().sessionId).replace(/[^A-Za-z0-9._-]/g, "-") || "anon";
}

function activeRepoFile(workspaceRoot: string, sessionId?: string): string {
  return join(stateDirectory(workspaceRoot), "active", `${sessionName(sessionId)}.json`);
}

function activeBinding(path: string, enforceTtl: boolean): { readonly repo: string; readonly age: number } | undefined {
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
    const row = value as Record<string, unknown>;
    if (typeof row.repo_dir !== "string" || !existsSync(row.repo_dir)) return undefined;
    const timestamp = typeof row.ts === "number" ? row.ts : statSync(path).mtimeMs / 1_000;
    const age = Math.max(0, now() - timestamp);
    return enforceTtl && age >= ACTIVE_REPO_TTL_SECONDS ? undefined : { repo: row.repo_dir, age };
  } catch { return undefined; }
}

export function recordActiveRepo(workspaceRoot: string, repo: string, sessionId?: string): void {
  const path = activeRepoFile(workspaceRoot, sessionId);
  try {
    mkdirSync(dirname(path), { recursive: true });
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify({ repo_dir: resolve(repo), ts: now() }));
    renameSync(temporary, path);
  } catch { /* derived session binding */ }
}

export function loadActiveRepo(workspaceRoot: string, sessionId?: string): string | undefined {
  return activeBinding(activeRepoFile(workspaceRoot, sessionId), true)?.repo;
}

export function loadActiveRepoLenient(workspaceRoot: string, sessionId?: string): { readonly repo: string; readonly age: number } | undefined {
  return activeBinding(activeRepoFile(workspaceRoot, sessionId), false);
}

export function clearActiveRepo(workspaceRoot: string, sessionId?: string): void {
  try { unlinkSync(activeRepoFile(workspaceRoot, sessionId)); } catch { /* already absent */ }
}

export function recordSessionEvent(repo: string, sessionId: string | undefined, kind: string, fields: Record<string, unknown> = {}): void {
  appendLedger(repo, `sessions/${sessionName(sessionId)}`, { ts: Math.round(now() * 10) / 10, kind, ...fields });
}
