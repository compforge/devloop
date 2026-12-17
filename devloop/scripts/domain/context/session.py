"""Session-grain state — the third granularity of the `.devloop/` state bus.

The bus has one module per fact-owner grain: repo facts (`repo.py`), workspace
facts (`workspace.py`), and THIS — facts owned by one CLI session. Modules are
organized by OWNER, not by where the file happens to sit (the binding lives under
the workspace dir, the write claim in RepoKit — both are session facts).

Session runtime state follows a single lifecycle (CONCEPTS〈Session 运行态〉):
created on first activity, released by the Harness session-end adapter,
pid/TTL liveness as the crash fallback. Two
instances live here:

- **active-repo binding** — `<workspace_root>/.devloop/active/<session_id>.json`:
  "which repo is this session working on", feeding the scripts' cwd-independent
  repo resolution and the workspace-root Board view.
- **checkout writer** — RepoKit stores the claim for this checkout: the first session
  to mutate a checkout owns it across Claude, Codex, and DSH; guests are routed
  to a worktree.

Identity: hooks pass the payload session_id; scripts self-identify via the CLI's
session id environment when one is exported (Claude Code uses CLAUDE_CODE_SESSION_ID;
Codex uses CODEX_THREAD_ID, with CODEX_SESSION_ID retained as a compatibility fallback;
TRAE CLI uses TRAECLI_THREAD_ID, with TRAECLI_SESSION_ID as a compatibility fallback).
The TypeScript hook runtime labels TRAE from the host-specific __PLUGIN_DIR__
substitution, so both sides must keep producing the same `trae:<thread>` owner id.
"""

from __future__ import annotations

import json
import os
import re
import time
from dataclasses import dataclass
from pathlib import Path

from repokit.cli import run as run_repocli
from repokit.git import state as git_state
from . import base, store
from .base import ACTIVE_REPO_TTL_SEC


@dataclass(frozen=True)
class SessionIdentity:
    """The harness/session pair that owns session-scoped devloop state."""

    harness: str
    session_id: str

    @classmethod
    def from_hook(cls, session_id: str, *, is_codex: bool) -> SessionIdentity:
        return cls("codex" if is_codex else "claude", session_id or "")

    @classmethod
    def from_env(cls) -> SessionIdentity:
        if os.environ.get("DEVLOOP_HARNESS") == "opencode" and os.environ.get("DEVLOOP_SESSION_ID"):
            return cls("opencode", os.environ["DEVLOOP_SESSION_ID"])
        if os.environ.get("DSH_SHELL") == "1" and os.environ.get("DSH_SESSION_ID"):
            return cls("dsh", os.environ["DSH_SESSION_ID"])
        if conversation_id := os.environ.get("ANTIGRAVITY_CONVERSATION_ID"):
            return cls("antigravity", conversation_id)
        # TRAE CLI is a Codex-compatible host but exports its own stable thread
        # id; check it before the Codex variables so a TRAE shell is not labeled
        # codex when both families happen to be present.
        trae_id = (
            os.environ.get("TRAECLI_THREAD_ID", "")
            or os.environ.get("TRAECLI_SESSION_ID", "")
        )
        if trae_id:
            return cls("trae", trae_id)
        # Codex exports the stable thread id to model-run commands. Keep
        # CODEX_SESSION_ID as a compatibility fallback for older runtimes.
        codex_id = (
            os.environ.get("CODEX_THREAD_ID", "")
            or os.environ.get("CODEX_SESSION_ID", "")
        )
        if codex_id:
            return cls("codex", codex_id)
        claude_id = os.environ.get("CLAUDE_CODE_SESSION_ID", "")
        if claude_id:
            return cls("claude", claude_id)
        return cls("unknown", "")


def current_identity() -> SessionIdentity:
    """Best-effort identity for scripts running outside a hook payload."""
    return SessionIdentity.from_env()


def _session_key(session_id: str | None) -> str:
    """Explicit id (hooks, from the payload) wins; scripts fall back to the env."""
    if session_id is not None:
        return session_id
    return current_identity().session_id


# ── session log ────────────────────────────────────────────────────────────────
def record_session_event(repo_dir: str | Path, session_id: str | None,
                         kind: str, **fields) -> None:
    """Append one record to `<repo>/.devloop/sessions/<sid>.jsonl` — devloop's own append-only
    log of what it did during one CLI session.

    OBSERVABILITY ONLY, read by humans, never by devloop: nothing loads this back, so it can be
    truncated or deleted at any time and no behavior changes. That's the line to hold — the
    moment code reads it, it stops being exhaust and becomes state, and it has none of the
    durability guarantees state needs.

    `kind` discriminates record types so new ones can land in the SAME file without breaking
    readers (filter on kind) — `inject` is merely the first, added because the injected block
    was otherwise write-only: assembled per turn, spent in the model's context, gone. You could
    read the code that builds it but not what it actually said on a given turn, which is what
    tells you whether a line earned its tokens.

    `ts` / `kind` are reserved; a same-named entry in `fields` would clobber them (same shape as
    `run_review._append_history`). Best-effort — `append_jsonl` swallows I/O errors, because an
    observability write must never cost the caller's real work.

    Which ledgers do NOT belong here, and why the `kind` field doesn't make them fit:
    - `review-history.jsonl` — run-level review metrics written by a detached process with no
      session id. It is observability only; continuous review history is re-derived from Forge
      comments, never from this local ledger.
    The test isn't "is it append-only jsonl" — it's WHO OWNS the lifetime, and whether anything
    reads it. A ledger devloop consumes cannot live somewhere callers are told to truncate freely.
    """
    store.append_jsonl(repo_dir, f"sessions/{_session_name(session_id)}",
                       {"ts": round(base.now(), 1), "kind": kind, **fields})


# ── active-repo binding ────────────────────────────────────────────────────────
# One file per session, owner = that session, so the one-file-one-owner rule holds
# with zero exceptions: no cross-session read-modify-write exists at all. A
# workspace hosts several subprojects, and several concurrent sessions each working
# on a different one is its normal shape — per-session files keep one session's
# no-arg /gcam fallback untouchable by another's activity.
#
# Readers never guess from OTHER sessions' files: a session with no binding of its
# own gets None and the resolver asks for an explicit --repo — foreign bindings are
# surfaced as a hint in that error, never as an answer. Dead files (crashed
# sessions never ran SessionEnd) are pruned opportunistically on write.


def _session_name(session_id: str | None) -> str:
    """A session id as a safe path component. A CLI that provides no session id degrades to
    one shared "anon" slot — sessions merge there rather than the state going nowhere."""
    return re.sub(r"[^A-Za-z0-9._-]", "-", _session_key(session_id)) or "anon"


def session_name(session_id: str | None) -> str:
    """Public safe path component shared by session-owned state families."""
    return _session_name(session_id)


def _session_file(ws_root: str | Path, session_id: str | None) -> Path:
    return store.state_dir(ws_root) / "active" / f"{_session_name(session_id)}.json"


def _live_binding(path: Path) -> str | None:
    """The file's repo_dir if fresh and still existing, else None."""
    try:
        d = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    repo = d.get("repo_dir") if isinstance(d, dict) else None
    if not repo or base.is_stale(d.get("ts"), ACTIVE_REPO_TTL_SEC):
        return None
    return repo if Path(repo).is_dir() else None


def record_active_repo(repo_dir: str | Path, session_id: str | None = None) -> None:
    """Bind THIS session to `repo_dir` (`.devloop/active/<sid>.json`)."""
    from .workspace import workspace_for_repo  # deferred: workspace joins on this grain too

    ws = workspace_for_repo(repo_dir)
    if not ws:
        return
    f = _session_file(ws, session_id)
    store._write_atomic(f, {"repo_dir": str(Path(repo_dir).resolve()), "ts": base.now()})
    # opportunistic GC: crashed sessions never ran SessionEnd; drop their dead files here
    try:
        for other in f.parent.glob("*.json"):
            if other != f and _live_binding(other) is None:
                other.unlink(missing_ok=True)
    except OSError:
        pass


def load_active_repo(ws_root: str | Path, session_id: str | None = None) -> str | None:
    """THIS session's bound repo dir, or None — never guesses from other sessions."""
    return _live_binding(_session_file(ws_root, session_id))


def load_active_repo_lenient(ws_root: str | Path,
                             session_id: str | None = None) -> tuple[str, float] | None:
    """READ-path binding: `(repo_dir, age_sec)` ignoring the TTL. For turn INJECTION only.

    The TTL exists so WRITE-path fallbacks (/gcam repo resolution) never guess a stale
    target — that semantic stays in `load_active_repo`. But Board resolution sharing it caused silent
    blindness: past the TTL the repo view vanished without a word and the model kept reasoning
    from hours-old context (the cross-repo merge-order incident). The repo STATE itself is
    monitor-fresh; only the "which repo" binding is old — so the read path keeps injecting and
    lets the caller annotate the age instead of going dark."""
    path = _session_file(ws_root, session_id)
    try:
        d = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    repo = d.get("repo_dir") if isinstance(d, dict) else None
    if not repo or not Path(repo).is_dir():
        return None
    return repo, max(0.0, base.now() - float(d.get("ts") or 0))


def clear_active_repo(ws_root: str | Path, session_id: str | None = None) -> None:
    """SessionEnd path: drop this session's binding."""
    try:
        _session_file(ws_root, session_id).unlink(missing_ok=True)
    except OSError:
        pass


def active_repo_candidates(ws_root: str | Path) -> list[str]:
    """Distinct live repos across all sessions — a HINT for the resolver's error
    message, never an answer."""
    out: list[str] = []
    try:
        files = sorted((store.state_dir(ws_root) / "active").glob("*.json"))
    except OSError:
        return out
    for p in files:
        repo = _live_binding(p)
        if repo and repo not in out:
            out.append(repo)
    return out


# Older devloop releases kept writer records in the checkout. Honor live records
# through upgrade and release only the current session's own legacy files.
OWNER_TTL_SEC = 30 * 60


def _harness_name(harness: str) -> str:
    """A stable, path-safe harness name for the per-harness lock filename."""
    return re.sub(r"[^A-Za-z0-9._-]", "-", harness.strip().lower()) or "unknown"


def _lock_file(repo: str | Path) -> Path:
    return store.worktree_state_dir(repo) / "owner.lock"


def _legacy_lock_file(repo: str | Path, harness: str) -> Path:
    return store.worktree_state_dir(repo) / f"{_harness_name(harness)}.owner.lock"


def _pid_alive(pid: object) -> bool:
    try:
        os.kill(int(pid), 0)  # type: ignore[arg-type]
    except ProcessLookupError:
        return False
    except PermissionError:
        return True  # process exists, just owned by another uid
    except (OSError, ValueError, TypeError):
        return False
    return True


def _legacy_read(repo: str | Path, harness: str = "claude") -> dict | None:
    try:
        d = json.loads(_lock_file(repo).read_text())
        return d if isinstance(d, dict) else None
    except (OSError, ValueError):
        return None


def _active(owner: dict | None, now: float) -> bool:
    if not owner:
        return False
    if owner.get("pid") and _pid_alive(owner["pid"]):
        return True
    return (now - float(owner.get("acquired_at", 0) or 0)) < OWNER_TTL_SEC


def foreign_owner(
    repo: str | Path,
    session_id: str,
    now: float | None = None,
    *,
    harness: str = "claude",
) -> dict | None:
    """The active checkout owner iff another harness/session holds it."""
    now = time.time() if now is None else now
    owner = active_owner(repo, now)
    if (
        owner
        and owner.get("session_id")
        and (owner["session_id"] != session_id or owner.get("harness") != _harness_name(harness))
    ):
        return owner
    return None


def _legacy_owner(repo: str | Path, now: float | None = None) -> dict | None:
    """Return the live cross-Harness owner, reading legacy per-Harness locks during migration."""
    now = time.time() if now is None else now
    owner = _legacy_read(repo)
    if _active(owner, now):
        return owner
    try:
        locks = store.worktree_state_dir(repo).glob("*.owner.lock")
        for path in locks:
            try:
                owner = json.loads(path.read_text())
            except (OSError, ValueError):
                continue
            if isinstance(owner, dict) and _active(owner, now):
                return owner
    except OSError:
        pass
    return None


def _release_legacy(repo: str | Path, session_id: str, *, harness: str = "claude") -> bool:
    if not session_id:
        return False
    harness = _harness_name(harness)
    owner = _legacy_read(repo)
    released = False
    if owner and owner.get("session_id") == session_id and owner.get("harness") == harness:
        try:
            _lock_file(repo).unlink()
        except OSError:
            pass
        else:
            released = True
    legacy = _legacy_lock_file(repo, harness)
    try:
        value = json.loads(legacy.read_text())
        if not isinstance(value, dict) or value.get("session_id") != session_id:
            return released
        legacy.unlink()
        return True
    except (OSError, ValueError):
        return released


def writer_id(harness: str, session_id: str) -> str:
    return f"{_harness_name(harness)}:{session_id}"


def _writer(repo: str | Path, action: str, args: list[str]) -> dict:
    result = run_repocli(str(repo), ("worktree", "writer", action), args, timeout=5)
    data = result.get("data") or {}
    if result["outcome"] != "succeeded" or data.get("checkout") != str(Path(repo).resolve()):
        raise ValueError(f"repocli worktree writer {action} unavailable for {repo}: {result.get('error')}")
    return data


def active_owner(repo: str | Path, now: float | None = None) -> dict | None:
    data = _writer(repo, "status", [])
    if data.get("action") == "free":
        return _legacy_owner(repo, now)
    record = data["writer"]
    harness, _, sid = record["owner"].partition(":")
    return {"harness": harness, "session_id": sid or record["owner"], "pid": record["pid"],
            "branch": git_state.get_current_branch(str(repo)) or ""}


def read(repo: str | Path, harness: str = "claude") -> dict | None:
    return active_owner(repo)


def release(repo: str | Path, session_id: str, *, harness: str = "claude") -> bool:
    if not session_id:
        return False
    result = _writer(repo, "release", ["--owner", writer_id(harness, session_id)])
    legacy = _release_legacy(repo, session_id, harness=harness)
    return result["action"] == "released" or legacy


def writer_pid(harness: str) -> int:
    """Use an expiry-based writer for Antigravity's short-lived shell processes."""
    return 0 if harness == "antigravity" else os.getppid()


def acquire(repo: str | Path, session_id: str, branch: str, *, harness: str = "claude",
            pid: int | None = None, now: float | None = None) -> bool:
    if not session_id:
        return active_owner(repo, now) is None
    legacy = _legacy_owner(repo, now)
    if legacy and (legacy.get("session_id"), legacy.get("harness")) != (session_id, _harness_name(harness)):
        return False
    owner = writer_id(harness, session_id)
    data = _writer(repo, "claim", ["--owner", owner, "--pid", str(writer_pid(harness) if pid is None else pid)])
    if data["action"] == "busy":
        return False
    if data["action"] != "claimed" or (data.get("writer") or {}).get("owner") != owner:
        raise ValueError("unconfirmed checkout writer claim")
    return True
