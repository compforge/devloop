#!/usr/bin/env python3
"""Cross-Harness checkout ownership shared with the TypeScript runtime."""
from __future__ import annotations

import os
import shutil
from pathlib import Path

from _testkit import _git, run_main  # noqa: E402  (bootstrap first)
from domain.context import session  # noqa: E402


def test_checkout_owner_is_shared_across_harnesses():
    root = Path("/tmp/dlut_cross_harness_owner")
    shutil.rmtree(root, ignore_errors=True)
    root.mkdir()
    _git(str(root), "init", "-q")
    assert session.acquire(root, "claude-session", "feature", harness="claude", pid=os.getpid())
    assert session.foreign_owner(root, "codex-session", harness="codex")
    assert not session.acquire(root, "codex-session", "feature", harness="codex", pid=os.getpid())
    assert session.release(root, "claude-session", harness="claude")


def test_opencode_identity_precedes_inherited_harness_environment():
    from unittest.mock import patch

    with patch.dict(os.environ, {
        "DEVLOOP_HARNESS": "opencode", "DEVLOOP_SESSION_ID": "ses_native",
        "CODEX_THREAD_ID": "inherited-codex", "CLAUDE_CODE_SESSION_ID": "inherited-claude",
    }):
        assert session.current_identity() == session.SessionIdentity("opencode", "ses_native")


def test_dsh_shell_claim_uses_native_session_identity():
    from unittest.mock import patch

    with patch.dict(os.environ, {"DSH_SHELL": "1", "DSH_SESSION_ID": "native", "CODEX_THREAD_ID": "parent"}, clear=True):
        assert session.current_identity() == session.SessionIdentity("dsh", "native")


def test_antigravity_shell_claim_uses_native_conversation_identity():
    from unittest.mock import patch

    with patch.dict(os.environ, {"ANTIGRAVITY_CONVERSATION_ID": "native", "CODEX_THREAD_ID": "parent"}, clear=True):
        identity = session.current_identity()
        assert identity == session.SessionIdentity("antigravity", "native")
        assert session.writer_pid(identity.harness) == 0


def test_trae_shell_claim_uses_thread_identity_before_codex():
    from unittest.mock import patch

    with patch.dict(os.environ, {
        "TRAECLI_THREAD_ID": "01a27eec-thread",
        "CODEX_THREAD_ID": "inherited-codex",
    }, clear=True):
        assert session.current_identity() == session.SessionIdentity("trae", "01a27eec-thread")

    with patch.dict(os.environ, {"TRAECLI_SESSION_ID": "trae-session"}, clear=True):
        assert session.current_identity() == session.SessionIdentity("trae", "trae-session")


if __name__ == "__main__":
    run_main(globals())
