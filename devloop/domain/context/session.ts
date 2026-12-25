import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { checkoutAt } from "@compforge/repokit";
import { createRequire } from "node:module";
import type { DatabaseSync } from "node:sqlite";
import { currentBranch } from "../../lib/git-state.js";
import { now } from "./base.js";
import { appendLedger, stateDirectory } from "./store.js";
import { ACTIVE_REPO_TTL_SECONDS } from "./base.js";

export const OWNER_TTL_SECONDS = 1_800;

export interface SessionIdentity {
  readonly harness: string;
  readonly sessionId: string;
  /** Zero selects an expiry-based checkout lease for short-lived host processes. */
  readonly writerPid?: number;
}

export interface CodingSession extends SessionIdentity {
  readonly cwd: string;
}

export interface OwnerRecord { readonly harness: string; readonly session_id: string; readonly pid: number; readonly branch: string; readonly acquired_at: number }

function safeHarness(harness: string): string { return harness.trim().toLowerCase().replace(/[^A-Za-z0-9._-]/g, "-") || "unknown"; }
function pidAlive(pid: unknown): boolean {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
}

function active(owner: Omit<OwnerRecord, "branch"> | undefined, at: number): boolean {
  return owner !== undefined && (pidAlive(owner.pid) || at - owner.acquired_at < OWNER_TTL_SECONDS);
}

export function foreignOwner(repo: string, sessionId: string, harness: string, at = now()): OwnerRecord | undefined {
  const owner = anyActiveOwner(repo, at);
  return owner && (owner.session_id !== sessionId || owner.harness !== safeHarness(harness)) ? owner : undefined;
}

// +spec=One owner per checkout across hook processes and Python workflows. BEGIN IMMEDIATE serializes expiry, claim and release.
// +why=The Git administration directory is private to this checkout. Ownership cannot dirty the tree or move with a branch.
// +link=component://devloop/CONCEPTS.md
function ownership<T>(repo: string, create: boolean, run: (db: DatabaseSync) => T): T | undefined {
  const checkout = checkoutAt(repo);
  if (!checkout) {
    if (!create) return undefined;
    throw new Error(`Missing checkout at ${repo}`);
  }
  const path = join(checkout.gitDir, "devloop-owner.sqlite");
  if (!create && !existsSync(path)) return undefined;
  // Marketplace hooks run without node_modules.
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA busy_timeout=1500;
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS owner (
        id INTEGER PRIMARY KEY CHECK(id=1), harness TEXT NOT NULL, session_id TEXT NOT NULL,
        pid INTEGER NOT NULL, acquired_at REAL NOT NULL
      )`);
    const result = run(db);
    db.exec("COMMIT");
    return result;
  } finally { db.close(); }
}

function currentOwner(db: DatabaseSync): Omit<OwnerRecord, "branch"> | undefined {
  return db.prepare("SELECT harness, session_id, pid, acquired_at FROM owner WHERE id=1").get() as Omit<OwnerRecord, "branch"> | undefined;
}

export function readOwner(repo: string): OwnerRecord | undefined { return anyActiveOwner(repo); }

export function anyActiveOwner(repo: string, at = now()): OwnerRecord | undefined {
  const owner = ownership(repo, false, currentOwner);
  return owner && active(owner, at) ? { ...owner, branch: currentBranch(repo) ?? "" } : undefined;
}

export function acquireOwner(repo: string, identity: SessionIdentity, _branch = "", at = now(), pid = identity.writerPid ?? process.ppid): boolean {
  if (!identity.sessionId) return !anyActiveOwner(repo, at);
  const harness = safeHarness(identity.harness);
  return ownership(repo, true, (db) => {
    const owner = currentOwner(db);
    if (owner && active(owner, at) && (owner.harness !== harness || owner.session_id !== identity.sessionId)) return false;
    db.prepare("INSERT OR REPLACE INTO owner (id,harness,session_id,pid,acquired_at) VALUES (1,?,?,?,?)")
      .run(harness, identity.sessionId, pid, at);
    return true;
  }) === true;
}

export function releaseOwner(repo: string, identity: SessionIdentity): boolean {
  if (!identity.sessionId) return false;
  return ownership(repo, false, (db) => db.prepare("DELETE FROM owner WHERE harness=? AND session_id=?")
    .run(safeHarness(identity.harness), identity.sessionId).changes === 1) === true;
}

export function repositoryName(repo: string): string { return basename(repo); }

export function sessionName(sessionId: string): string {
  return sessionId.replace(/[^A-Za-z0-9._-]/g, "-") || "anon";
}

function activeRepoFile(workspaceRoot: string, sessionId: string): string {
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

export function recordActiveRepo(workspaceRoot: string, repo: string, sessionId: string): void {
  const path = activeRepoFile(workspaceRoot, sessionId);
  try {
    mkdirSync(dirname(path), { recursive: true });
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify({ repo_dir: resolve(repo), ts: now() }));
    renameSync(temporary, path);
  } catch { /* derived session binding */ }
}

export function loadActiveRepo(workspaceRoot: string, sessionId: string): string | undefined {
  return activeBinding(activeRepoFile(workspaceRoot, sessionId), true)?.repo;
}

export function loadActiveRepoLenient(workspaceRoot: string, sessionId: string): { readonly repo: string; readonly age: number } | undefined {
  return activeBinding(activeRepoFile(workspaceRoot, sessionId), false);
}

export function clearActiveRepo(workspaceRoot: string, sessionId: string): void {
  try { unlinkSync(activeRepoFile(workspaceRoot, sessionId)); } catch { /* already absent */ }
}

export function recordSessionEvent(repo: string, sessionId: string, kind: string, fields: Record<string, unknown> = {}): void {
  appendLedger(repo, `sessions/${sessionName(sessionId)}`, { ts: Math.round(now() * 10) / 10, kind, ...fields });
}
