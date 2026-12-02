"""Managed git worktree lifecycle used by the explicit worktree helper.

RepoKit selects the checkout path from the requested repository and name. Keeping creation,
reuse and dependency preparation behind this module prevents callers from
reproducing only the visible ``git worktree add`` step and skipping lifecycle policy.
"""
from __future__ import annotations

import logging
import os
import re
import subprocess
from pathlib import Path

from repokit.cli import run as _repocli
from repokit.cli import worktree_result
from repokit.git.state import checkout_info

from domain import git_policy
from domain.context import session

logger = logging.getLogger(__name__)


def exclude_managed_path(primary_root: str, path: Path) -> None:
    # Only exclude the specific managed checkout. Other files below .worktrees
    # can still be user changes and must remain visible to branch creation.
    if path.parent == Path(primary_root) / ".worktrees" and not any(c in path.name for c in "\r\n"):
        literal = re.sub(r"([\\*?\[])", r"\\\1", path.name)
        git_policy.ensure_gitignore_excluded(primary_root, f"/.worktrees/{literal}/")


def create_or_reuse(repo_dir: str, tag: str, *, branch: str | None = None, base: str | None = None) -> tuple[str | None, str]:
    """Choose task naming and preparation policy over RepoKit checkout placement and lifecycle.

    +spec=Only a confirmed matching CLI result authorizes preparation; failure/unknown never falls back to SDK mutation.
    +link=component://devloop/skills/git-ops/references/worktree.md#dependency-preparation
    """
    branch = branch or f"worktree-{tag}"
    try:
        base = base or f"origin/{git_policy.local_default_target(repo_dir)}"
        remote = ["--remote", "origin"] if base.startswith("origin/") else []
        identity = session.current_identity()
        writer = []
        root = primary(repo_dir)
        destination = Path(root) / ".worktrees" / tag
        if not destination.exists():
            exclude_managed_path(root, destination)
        if identity.session_id:
            writer = ["--owner", session.writer_id(identity.harness, identity.session_id), "--pid", str(os.getppid())]
            if destination.is_dir() and session.foreign_owner(destination, identity.session_id, harness=identity.harness):
                return None, f"worktree already has a writer: {destination}"
        envelope = _repocli(repo_dir, ("worktree", "ensure"), [
            tag, "--branch", branch, "--base", base.removeprefix("origin/"), *remote, "--prepare", *writer,
        ], timeout=720)
        if envelope["outcome"] not in {"succeeded", "partial"}:
            error = envelope.get("error")
            detail = error.get("message") if isinstance(error, dict) else None
            return None, f"worktree ensure {envelope['outcome']}: {detail or 'inspect the CLI result before retrying'}"
        data = envelope.get("data")
        if not isinstance(data, dict) or data.get("name") != tag:
            raise ValueError("mismatching worktree name")
        if writer and data.get("writerClaimed") is not True:
            return None, "checkout writer claim was not confirmed"
        checkout = data.get("checkout")
        if not isinstance(checkout, str) or not Path(checkout).is_absolute():
            raise ValueError("invalid checkout path")
        data = worktree_result(envelope, Path(checkout), branch, prepared=True)
        diagnostics = data["diagnostics"]
        warnings = [d["message"] for d in diagnostics]
        checkout = data["checkout"]
        preparation = data.get("preparation")
        if not data["ready"]:
            error = envelope.get("error") or {}
            warnings.append(error.get("message") or "dependencies are not verified ready; inspect preparation bins")
            for bin in preparation.get("bins", []):
                if bin.get("status") != "ready":
                    reason = (bin.get("error") or {}).get("message") or bin.get("reason") or bin.get("status")
                    warnings.append(f"{bin.get('path')}: {reason}; {bin.get('stderr', '')}".strip())
        message = {"created": f"created worktree from {'refreshed ' if remote else ''}{base}",
                   "resumed": "reused existing branch", "reused": "reused existing worktree"}[data["action"]]
        if warnings:
            message += "; environment warning: " + " | ".join(warnings)
        return checkout, message
    except (OSError, ValueError, KeyError, TypeError, AttributeError,
            subprocess.SubprocessError) as error:
        return None, f"worktree ensure unavailable: {error}"




def primary(repo_dir: str) -> str:
    """Return the stable primary checkout used to mutate linked-worktree metadata."""
    info = checkout_info(repo_dir)
    if info.linked and not info.main_root:
        raise ValueError("primary checkout could not be located; select it with --repo")
    return info.main_root or info.root
