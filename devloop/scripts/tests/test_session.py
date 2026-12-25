#!/usr/bin/env python3
"""Cross-Harness checkout ownership shared with the TypeScript runtime."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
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


def test_hook_and_python_compete_for_one_checkout():
    """+case=Simultaneous Python and hook claims produce one owner. Only the winner may release."""
    plugin = Path(__file__).resolve().parents[2]
    with tempfile.TemporaryDirectory() as tmp:
        repo = Path(tmp).resolve()
        _git(str(repo), "init", "-q", "-b", "feature")
        env = {**os.environ, "DEVLOOP_HARNESS": "opencode", "DEVLOOP_SESSION_ID": "worker"}
        owner = [sys.executable, str(plugin / "scripts/owner.py")]
        hook = ["node", str(plugin / "dist/hooks/runtime.js")]
        payload = json.dumps({"hook_event_name": "PreToolUse", "cwd": str(repo), "session_id": "worker",
                              "tool_name": "Bash", "tool_input": {"command": "git add example.txt"}})
        with subprocess.Popen(hook, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
                              env={**env, "DEVLOOP_HARNESS": "claude"}) as process:
            process.stdin.write(payload)
            process.stdin.close()
            claim = subprocess.run([*owner, "claim", "--repo", tmp], env=env, capture_output=True, timeout=10)
            assert process.wait(timeout=10) == 0
            decision = json.loads(process.stdout.read())
        assert claim.returncode in (0, 1)
        denied = decision.get("hookSpecificOutput", {}).get("permissionDecision") == "deny"
        assert denied == (claim.returncode == 0), (decision, claim)
        winner, guest = ("opencode", "claude") if denied else ("claude", "opencode")
        assert session.read(repo)["harness"] == winner
        assert not session.release(repo, "worker", harness=guest)
        assert session.release(repo, "worker", harness=winner)
        assert json.loads(subprocess.check_output([*owner, "status", "--repo", tmp], env=env))["owner"] is None
        subprocess.run([*owner, "claim", "--repo", tmp], env=env, capture_output=True, check=True)
        blocked = subprocess.check_output(hook, input=payload, text=True, env={**env, "DEVLOOP_HARNESS": "claude"})
        assert json.loads(blocked)["hookSpecificOutput"]["permissionDecision"] == "deny"
        subprocess.run([*owner, "release", "--repo", tmp], env=env, capture_output=True, check=True)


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
