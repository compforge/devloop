#!/usr/bin/env python3
"""Start new work on a fresh, owned development branch."""
from __future__ import annotations
from domain import git_policy

import os
import sys
from pathlib import Path
from urllib.parse import quote
import subprocess

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from domain import branch as branch_domain, repo as repo_model, worktree  # noqa: E402
from domain.context import record_active_repo  # noqa: E402
import command as cli
from repokit.git import state as git_state


def _build_parser() -> cli.ArgParser:
    ap = cli.ArgParser(description="Start new work on a branch created from a fresh baseline.")
    sub = ap.add_subparsers(dest="command", required=True)
    create = sub.add_parser("create", help="create and switch to a new development branch")
    create.add_argument("name", help="new branch name")
    create.add_argument("--target", "-t", default=None, help="target branch (default: repository trunk)")
    create.add_argument(
        "--base",
        default=None,
        help="base ref (default: origin/<target>; use a feature ref only for intentional stacking)",
    )
    create.add_argument(
        "--carry-changes",
        action="store_true",
        help="move current tracked and untracked changes onto the new branch",
    )
    cli.add_repo_arg(create, positional=False)
    return ap


def main(argv: list[str]) -> int:
    ap = _build_parser()
    ns = ap.parse_args(argv)
    resolved, source = repo_model.resolve_repo_dir(ns.repo, os.getcwd())
    if not resolved:
        print(f"branch: {source}", file=sys.stderr)
        return 1
    repo = resolved.git_root
    target = ns.target or git_policy.local_default_target(repo)
    base = ns.base or f"origin/{target}"
    plan = [
        f"action=branch-create repo={Path(repo).name} ({source}) "
        f"branch={ns.name} base={base}"
    ]
    try:
        checkouts = git_state.list_checkouts(repo)
        existing = next((c.path for c in checkouts if c.branch == ns.name and c.path), None)
        if ns.carry_changes and existing and Path(existing).resolve() != Path(repo).resolve():
            raise branch_domain.BranchError("cannot carry changes to a branch checked out elsewhere")
        selected = repo if ns.carry_changes else existing or worktree.primary(repo)
        if not existing and not ns.carry_changes:
            for checkout in checkouts:
                if checkout.path and not checkout.primary and (Path(checkout.path) / ".git").exists():
                    worktree.exclude_managed_path(selected, Path(checkout.path))
        status = git_state.get_workspace_status(selected)
        if not status["complete"]:
            raise branch_domain.BranchError(f"could not verify workspace status in {selected}")
        isolate = not existing and not ns.carry_changes and status["dirty"]
        if not isolate:
            try:
                result = branch_domain.create(selected, ns.name, base, carry_changes=ns.carry_changes)
            except branch_domain.CheckoutOwned:
                if existing or ns.carry_changes:
                    raise
                isolate = True
        if isolate:
            tag = quote(ns.name, safe="")
            selected, detail = worktree.create_or_reuse(repo, tag, branch=ns.name, base=base)
            if selected is None:
                raise branch_domain.BranchError(detail)
            plan.append(detail)
        record_active_repo(selected)
        plan.append(f"checkout={selected}")
        if isolate:
            _banner(plan)
            return 0
    except (branch_domain.BranchError, ValueError, OSError, subprocess.SubprocessError) as exc:
        _banner(plan)
        print(f"\n✗ {exc}", file=sys.stderr)
        return 1

    if result.created:
        carried = " (carried local changes)" if result.carried_changes else ""
        plan.append(f"cut new branch {result.name!r} off {result.base}{carried}")
        if result.stash_oid:
            plan.append(f"restored index and worktree; recovery stash retained: {result.stash_oid}")
    else:
        plan.append(f"already on branch {result.name!r}; kept existing branch")
    _banner(plan)
    return 0


def _banner(plan: list[str]) -> None:
    print("PLAN:")
    for line in plan:
        print(f"  - {line}")


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
