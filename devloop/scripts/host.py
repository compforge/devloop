"""Translate the invoking shell environment for skill-owned workflows."""
from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class SessionIdentity:
    harness: str
    session_id: str


def current_identity() -> SessionIdentity:
    env = os.environ
    if env.get("DEVLOOP_HARNESS") == "opencode" and env.get("DEVLOOP_SESSION_ID"):
        return SessionIdentity("opencode", env["DEVLOOP_SESSION_ID"])
    if env.get("DSH_SHELL") == "1" and env.get("DSH_SESSION_ID"):
        return SessionIdentity("dsh", env["DSH_SESSION_ID"])
    if conversation_id := env.get("ANTIGRAVITY_CONVERSATION_ID"):
        return SessionIdentity("antigravity", conversation_id)
    if thread_id := env.get("TRAECLI_THREAD_ID") or env.get("TRAECLI_SESSION_ID"):
        return SessionIdentity("trae", thread_id)
    if thread_id := env.get("CODEX_THREAD_ID") or env.get("CODEX_SESSION_ID"):
        return SessionIdentity("codex", thread_id)
    if session_id := env.get("CLAUDE_CODE_SESSION_ID"):
        return SessionIdentity("claude", session_id)
    return SessionIdentity("unknown", "")


def writer_pid(harness: str) -> int:
    """Antigravity shells use expiring leases because the parent is short lived."""
    return 0 if harness == "antigravity" else os.getppid()
