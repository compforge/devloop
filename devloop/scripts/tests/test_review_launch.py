#!/usr/bin/env python3
"""Only explicit review commands start the engine."""
from __future__ import annotations

from _testkit import PLUGIN_ROOT, _git, _git_out, _load_script, run_main

import io
import json
import os
import subprocess
from contextlib import redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from domain import commit, review_engine
from domain.context import store


def _checkout(temporary: str) -> Path:
    repo = Path(temporary).resolve()
    _git(repo, "init", "-q", "-b", "feature")
    _git(repo, "-c", "user.name=Test", "-c", "user.email=test@example.com",
         "commit", "--allow-empty", "-qm", "init")
    return repo


def test_legacy_configuration_cannot_start_review_on_commit_or_push():
    # +case=Neither commit phase starts a review, even with old repository overrides.
    # +link=component://docs/code-review.md
    flow = _load_script("commit_flow")
    with TemporaryDirectory() as temporary:
        repo = _checkout(temporary)
        (repo / ".devloop").mkdir()
        (repo / ".devloop/config.json").write_text(json.dumps({
            "lifecycle": {
                "default": {"pre_commit": ["review"]},
                "repos": {str(repo): {"post_commit": ["review"]}},
            },
        }))
        prepared = commit.Prepared(str(repo), "feature", "a"*40, "b"*40, "c"*64, "tracked", (), ("file",))
        popen = subprocess.Popen

        def checked_launch(argv, *args, **kwargs):
            assert not any(Path(arg).name in {"run_review.py", "review.py", "ccr", "ocr"} for arg in argv)
            return popen(argv, *args, **kwargs)

        with patch.dict(os.environ, {"PLUGIN_ROOT": str(PLUGIN_ROOT)}), \
                patch.object(subprocess, "Popen", checked_launch), \
                patch.object(review_engine, "resolve") as resolve, \
                patch.object(commit, "prepare", return_value=prepared), \
                patch.object(commit, "create", return_value="d"*40) as create, \
                patch.object(flow, "publish_branch") as push:
            for mode in ("commit", "push"):
                assert flow.main([mode, "--repo", str(repo), "-m", "change"]) == 0
            assert create.call_count == 2
            push.assert_called_once()
            resolve.assert_not_called()
        assert store.load_segment(repo, store.branch_segment("feature", "review")) is None


def test_explicit_review_runs_configured_engine_and_reports_exact_revision():
    review = _load_script("review")
    with TemporaryDirectory() as temporary:
        repo = _checkout(temporary)
        sha = _git_out(repo, "rev-parse", "HEAD")
        (repo / ".devloop").mkdir()
        (repo / ".devloop/config.json").write_text(json.dumps({"review": {"tool": "ocr"}}))
        with patch.object(review_engine, "resolve") as resolve:
            engine = resolve.return_value
            engine.name = "ocr"
            engine.review.return_value = review_engine.ReviewResult(ok=True)
            summary = io.StringIO()
            with redirect_stdout(summary):
                assert review.main(["run", "--repo", str(repo), "--background", "test context"]) == 0
            artifact = store.segment_file(repo, store.branch_segment("feature", "review"))
            assert artifact.is_file() and str(artifact) in summary.getvalue()
            output = io.StringIO()
            with redirect_stdout(output):
                assert review.main(["status", "--repo", str(repo)]) == 0
            resolve.assert_called_once_with("ocr")
            engine.review.assert_called_once()
            assert engine.review.call_args.args[2] == sha
            assert "test context" in engine.review.call_args.args[3]
            assert f"success on {sha}" in output.getvalue()


if __name__ == "__main__":
    run_main(globals())
