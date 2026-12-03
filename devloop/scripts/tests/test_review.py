#!/usr/bin/env python3
"""code-review 链路：引擎解析、run_review 成文/回喂 history、注入行、后台启动。

Standalone: `python3 devloop/tests/test_review.py`（也 pytest-collectable）；共享设施见 _testkit.py。
"""
from __future__ import annotations

import os
import io
import json
import shutil
import sys
from pathlib import Path

from _testkit import _FakeForge, _git, _git_out, _load_script, run_main  # noqa: E402  (bootstrap first)
from domain import git_policy
from domain.context import PullRequest  # noqa: E402
from domain.forge import CommentAnchor
from domain.forge import ForgeError  # noqa: E402


def test_run_review_skips_without_engine():
    """引擎没装（默认 ccr）→ run_review 写 status=skipped、退出 0（advisory，从不报错/挡事）。"""
    from domain.context import base, store
    rr = _load_script("run_review")
    G = "/tmp/dlut_rr"; shutil.rmtree(G, ignore_errors=True); os.makedirs(G)
    _git(G, "init", "-q"); _git(G, "config", "user.email", "t@t.t"); _git(G, "config", "user.name", "t")
    Path(f"{G}/a.txt").write_text("x"); _git(G, "add", "-A"); _git(G, "commit", "-q", "-m", "init")
    orig = rr.review_engine.shutil.which
    rr.review_engine.shutil.which = lambda name: None   # 假装引擎不在 PATH（which 在协议 adapter 里）
    try:
        rc = rr.main(["--repo", G])
    finally:
        rr.review_engine.shutil.which = orig
    assert rc == 0
    from repokit.git import state as git_state
    seg = store.load_segment(G, store.branch_segment(git_state.get_current_branch(G), "review"))
    assert seg and seg["status"] == "skipped" and "not installed" in seg["message"] and seg["count"] == 0

def test_review_result_lands_on_the_branch_it_reviewed():
    """review 是 detach 起的**长时**任务：结果必须落到它**启动时**那条分支，而不是写盘那一刻的
    live 分支。

    红过的样子——`_write` 每次现问 `get_current_branch()`（注释还写着「即使 checkout 移动过也
    正确」）：跑 ~6 分钟期间人 / agent 切走分支，于是被审分支的 review.json 永远停在 running
    （注入把它读成 stale），而当前分支凭空拿到一份**别人的** findings。实测过三条 PR，两条如此。

    同一条不变量还管着 `reviewed_sha`：引擎的 to_ref 若传字面量 "HEAD"，ccr 在它自己启动那刻
    才解析——审的是切换后的分支，记录里的 reviewed_sha 却是启动时的，记录直接撒谎。
    """
    from domain.context import store
    rr = _load_script("run_review")

    G = "/tmp/dlut_rr_branch"; shutil.rmtree(G, ignore_errors=True); os.makedirs(G)
    _git(G, "init", "-q", "-b", "main")
    _git(G, "config", "user.email", "t@t.t"); _git(G, "config", "user.name", "t")
    Path(f"{G}/a.txt").write_text("x"); _git(G, "add", "-A"); _git(G, "commit", "-q", "-m", "init")
    _git(G, "checkout", "-q", "-b", "feat/reviewed")
    Path(f"{G}/b.txt").write_text("y"); _git(G, "add", "-A"); _git(G, "commit", "-q", "-m", "work")
    reviewed_sha = _git_out(G, "rev-parse", "HEAD")

    seen: dict = {}

    class _FakeEngine:
        name = "fake"
        def available(self): return True
        def configured(self, repo): return True
        def install_hint(self): return ""
        def review(self, repo, from_ref, to_ref, background, history_path=None, biz_id=None,
                   on_finding=None, on_stats=None):
            seen["to_ref"] = to_ref
            # 引擎跑到一半，checkout 被切走——这正是真实场景（人/agent 去开下一条 PR 了）
            _git(repo, "checkout", "-q", "main")
            return rr.review_engine.ReviewResult(
                ok=True, status="success", comments=[], failed=0, warnings=[],
                message="lgtm", cost_sec=1, tool_version="v0", models={})

    orig_resolve, orig_open = rr.review_engine.resolve, rr._open_mr
    rr.review_engine.resolve = lambda name: _FakeEngine()
    rr._open_mr = lambda repo, branch: (None, None)     # 不碰 forge
    try:
        assert rr.main(["--repo", G]) == 0
    finally:
        rr.review_engine.resolve, rr._open_mr = orig_resolve, orig_open

    # 终态落在**被审的**分支，不是写盘时的 live 分支（main）
    seg = store.load_segment(G, store.branch_segment("feat/reviewed", "review"))
    assert seg and seg["status"] == "success", f"结果没落在被审分支：{seg}"
    assert seg["reviewed_sha"] == reviewed_sha
    assert store.load_segment(G, store.branch_segment("main", "review")) is None, \
        "结果落到了切换后的分支名下 —— 正是「写盘时现问 live 分支」的 bug"
    # 引擎审的是冻结的 sha，不是字面量 HEAD（否则 reviewed_sha 会与实际审的对象不符）
    assert seen["to_ref"] == reviewed_sha, f"to_ref 应是冻结的 sha，实际 {seen['to_ref']!r}"


def test_run_review_posts_streamed_finding_before_engine_returns():
    """A ready CCR Finding becomes a forge thread during the run, not after its summary."""
    from domain.context import store
    rr = _load_script("run_review")
    repo = "/tmp/dlut_rr_stream"
    shutil.rmtree(repo, ignore_errors=True)
    os.makedirs(repo)
    _git(repo, "init", "-q", "-b", "main")
    _git(repo, "config", "user.email", "t@t.t")
    _git(repo, "config", "user.name", "t")
    Path(f"{repo}/a.py").write_text("x = 1\n")
    _git(repo, "add", "-A")
    _git(repo, "commit", "-q", "-m", "init")
    _git(repo, "checkout", "-q", "-b", "feat/stream")
    Path(f"{repo}/a.py").write_text("x = 2\n")
    _git(repo, "add", "-A")
    _git(repo, "commit", "-q", "-m", "change")

    pr = PullRequest(number=7, state="open", target_branch="master")
    forge = _FakeForge([pr])
    finding = {"path": "a.py", "start_line": 1, "end_line": 1,
               "content": "bug", "fingerprint": "fp-stream"}

    class FakeEngine:
        name = "fake"
        def available(self): return True
        def configured(self, repo): return True
        def install_hint(self): return ""
        def review(self, repo, from_ref, to_ref, background, history_path=None, biz_id=None,
                   on_finding=None, on_stats=None):
            assert from_ref == "origin/master", "review 应以开放 MR 的 target branch 为准"
            assert on_finding is not None
            on_finding(finding)
            assert len(forge.diff_posted) == 1, "finding was buffered until review completion"
            return rr.review_engine.ReviewResult(ok=True, comments=[finding])

    original_resolve, original_open = rr.review_engine.resolve, rr._open_mr
    original_default_target = rr.git_policy.local_default_target
    original_identity = rr._pull_request_identity
    rr.review_engine.resolve = lambda name: FakeEngine()
    rr._open_mr = lambda repo, branch: (forge, pr)
    rr.git_policy.local_default_target = lambda repo: "release"
    rr._pull_request_identity = lambda repo, pr: None
    try:
        assert rr.main(["--repo", repo]) == 0
    finally:
        rr.review_engine.resolve, rr._open_mr = original_resolve, original_open
        rr.git_policy.local_default_target = original_default_target
        rr._pull_request_identity = original_identity

    assert len(forge.diff_posted) == 1
    branch = "feat/stream"
    segment = store.load_segment(repo, store.branch_segment(branch, "review"))
    assert segment["status"] == "success" and segment["count"] == 1
    assert segment["inline_posted"] == 1


def test_review_engine_resolve():
    """review tool 协议：按名解析引擎，未知 / 空回落默认 ccr；ReviewResult 归一化形状。"""
    re = _load_script("run_review").review_engine
    assert re.resolve(None).name == "ccr"      # 未配 → 默认
    assert re.resolve("ocr").name == "ocr"
    assert re.resolve("nope").name == "ccr"    # 未知 → 回落默认（不报错）
    r = re.ReviewResult(ok=True, comments=[1], failed=2)
    assert r.ok and r.comments == [1] and r.failed == 2 and r.warnings == [] and r.status == "success"


def test_ccr_engine_passes_history_and_biz_id():
    """CCR adapter passes both prior findings and the caller-owned execution identity."""
    re = _load_script("run_review").review_engine
    seen = []
    original = re.subprocess.Popen

    class FakeProcess:
        def __init__(self):
            self.stdout = io.StringIO(json.dumps({
                "type": "run_finished", "result": {"status": "success", "comments": []},
            }) + "\n")
        def wait(self): return 0
        def kill(self): pass

    def fake_popen(cmd, **kwargs):
        seen.append(cmd)
        return FakeProcess()

    re.subprocess.Popen = fake_popen
    try:
        result = re.CcrEngine().review(
            "/repo", "origin/main", "abc123", None, "/tmp/prior.json",
            "github.com:org/repo#148",
        )
    finally:
        re.subprocess.Popen = original

    assert result.ok
    assert seen == [[
        "ccr", "review", "--from", "origin/main", "--to", "abc123",
        "--format", "jsonl", "--repo", "/repo", "--history", "/tmp/prior.json",
        "--biz-id", "github.com:org/repo#148",
    ]]


def test_ccr_engine_joins_finding_ready_time_from_session():
    """单条 finding 的 latency 来自 Session 时间线：Unit ready → Finding。"""
    import tempfile
    re = _load_script("run_review").review_engine
    original = re.subprocess.Popen

    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", delete=False) as transcript:
        transcript.write(json.dumps({
            "type": "artifact", "artifact_kind": "review_unit", "elapsed_ms": 1200,
            "data": {"unit_id": "u-1"},
        }) + "\n")
        transcript.write(json.dumps({
            "type": "finding", "elapsed_ms": 6725, "hypothesis_id": "h-1", "origin_unit": "u-1",
        }) + "\n")
        session_path = transcript.name

    finding = {"hypothesis_id": "h-1", "path": "a.go", "content": "bug"}

    class FakeProcess:
        def __init__(self):
            events = [
                {"type": "run_started", "session_id": "s-1", "session_path": session_path},
                {"type": "finding", "finding": finding},
                {"type": "run_finished", "result": {
                    "status": "success", "session_id": "s-1", "session_path": session_path,
                    "comments": [finding],
                }},
            ]
            self.stdout = io.StringIO("".join(json.dumps(event) + "\n" for event in events))
        def wait(self): return 0
        def kill(self): pass

    re.subprocess.Popen = lambda cmd, **kwargs: FakeProcess()
    try:
        result = re.CcrEngine().review("/repo", "origin/main", "abc123", None)
    finally:
        re.subprocess.Popen = original
        Path(session_path).unlink(missing_ok=True)

    assert result.session_id == "s-1"
    assert result.comments[0]["ready_ms"] == 5525


def test_ccr_engine_streams_finding_before_return():
    re = _load_script("run_review").review_engine
    original = re.subprocess.Popen
    finding = {"path": "a.go", "content": "bug", "fingerprint": "fp-1"}

    class FakeProcess:
        def __init__(self):
            self.stdout = io.StringIO("".join([
                json.dumps({"type": "run_started", "session_id": "s-1"}) + "\n",
                json.dumps({"type": "review_scope", "scope": {"files": 19, "changed_lines": 799}}) + "\n",
                json.dumps({"type": "review_stats", "stats": {
                    "file_count": 20, "changed_lines": 800, "unit_count": 29,
                }}) + "\n",
                json.dumps({"type": "finding", "finding": finding}) + "\n",
                json.dumps({"type": "run_finished", "result": {
                    "status": "success", "comments": [finding],
                }}) + "\n",
            ]))
        def wait(self): return 0
        def kill(self): pass

    observed = []
    re.subprocess.Popen = lambda cmd, **kwargs: FakeProcess()
    try:
        result = re.CcrEngine().review(
            "/repo", "origin/main", "abc123", None,
            on_finding=observed.append,
            on_stats=lambda files, lines: observed.append((files, lines)),
        )
    finally:
        re.subprocess.Popen = original

    assert result.ok and result.comments == [finding]
    assert observed == [(19, 799), (20, 800), finding]



def _ccr_events_result(events, *, returncode=0, timeout=False):
    """Exercise the real adapter with the CCR JSONL wire contract, without an LLM."""
    from unittest.mock import patch
    re = _load_script("run_review").review_engine

    class Process:
        stdout = io.StringIO("".join(json.dumps(event) + "\n" for event in events))
        def wait(self): return returncode
        def kill(self): pass

    class Timer:
        def __init__(self, seconds, stop): self.stop = stop
        def start(self):
            if timeout: self.stop()
        def cancel(self): pass

    with patch.object(re.subprocess, "Popen", return_value=Process()), patch.object(re.threading, "Timer", Timer):
        return re.CcrEngine().review("/repo", "origin/main", "abc123", None)


def test_ccr_unit_error_pair_counts_one_file_and_overrides_lgtm():
    warnings = [
        {"type": "unit_incomplete", "file": "a.go", "message": "deadline exceeded"},
        {"type": "unit_error", "file": "a.go", "message": "routing call timed out"},
        {"type": "unit_error", "file": "b.go", "message": "panic"},
    ]
    result = _ccr_events_result([
        {"type": "warning", "warning": warnings[0]},
        {"type": "run_finished", "result": {
            "status": "completed_with_warnings", "warnings": warnings,
            "message": "No comments generated. Looks good to me.",
        }},
    ])
    assert result.status == "completed_with_errors" and result.failed == 2
    assert result.warnings == warnings, "stream/final warnings must not be counted twice"
    assert "Looks good" not in result.message
    re = _load_script("run_review").review_engine
    assert re.warning_counts(result.warnings) == {"unit_error": 2, "unit_incomplete": 1}


def test_ccr_all_current_warning_types_prevent_clean():
    file_types = ("subtask_error", "unit_incomplete", "unit_error", "scan_subtask_error",
                  "token_budget_reached", "token_threshold_exceeded")
    stage_types = ("hypothesis_review_error", "hypothesis_review_incomplete",
                   "hypothesis_review_unavailable", "hypothesis_unassessed")
    for kind in file_types + stage_types:
        warning = {"type": kind, "file": "a.go" if kind in file_types else "", "message": "incomplete"}
        result = _ccr_events_result([{"type": "run_finished", "result": {
            "status": "completed_with_warnings", "warnings": [warning],
        }}])
        assert result.status == "completed_with_errors", kind
        assert result.failed == (1 if kind in file_types else 0), "stage errors must not invent failed files"


def test_ccr_fatal_and_future_warnings_are_visible():
    for status in ("failed", "error", "completed_with_errors"):
        result = _ccr_events_result([{"type": "run_finished", "result": {
            "status": status, "message": "invalid configuration",
        }}])
        assert result.status == status and result.failed == 0
    result = _ccr_events_result([{"type": "run_finished", "result": {
        "status": "success", "warnings": [{"type": "future_warning", "message": "details"}],
    }}])
    assert result.status == "completed_with_warnings"
    result = _ccr_events_result([{"type": "run_finished", "result": {"status": "future_status"}}])
    assert result.status == "error" and "unknown status" in result.message


def test_ccr_timeout_and_missing_final_preserve_partial_evidence():
    warning = {"type": "unit_error", "file": "a.go", "message": "timeout"}
    finding = {"path": "a.go", "content": "accepted finding", "fingerprint": "fp"}
    for timeout in (False, True):
        for findings in ([], [finding]):
            events = [{"type": "run_started", "session_id": "partial-session"},
                      {"type": "warning", "warning": warning}]
            events += [{"type": "finding", "finding": f} for f in findings]
            result = _ccr_events_result(events, returncode=-9, timeout=timeout)
            assert result.status == ("completed_with_errors" if findings else "error")
            assert result.comments == findings and result.warnings == [warning]
            assert result.failed == 1 and result.session_id == "partial-session"
            assert ("timed out" if timeout else "without run_finished") in result.message
    result = _ccr_events_result([
        {"type": "run_finished", "result": {"status": "success"}},
    ], returncode=1)
    assert result.status == "completed_with_errors" and "exited 1" in result.message


def test_run_review_reports_incomplete_runs_even_without_failed_files():
    """Wire errors reach MR summaries, branch state, and history; clean stays quiet."""
    from unittest.mock import patch
    from domain.context import store
    rr = _load_script("run_review")
    repo = "/tmp/dlut_rr_incomplete"
    shutil.rmtree(repo, ignore_errors=True)
    os.makedirs(repo)
    _git(repo, "init", "-q", "-b", "main")
    _git(repo, "config", "user.email", "t@t.t")
    _git(repo, "config", "user.name", "t")
    Path(repo, "a.go").write_text("package a\n")
    _git(repo, "add", "a.go"); _git(repo, "commit", "-q", "-m", "init")
    _git(repo, "checkout", "-q", "-b", "feat/errors")
    warning = {"type": "hypothesis_review_unavailable", "file": "", "message": "missing task"}
    results = [
        _ccr_events_result([{"type": "run_finished", "result": {
            "status": "completed_with_warnings", "warnings": [warning],
        }}]),
        _ccr_events_result([{"type": "run_finished", "result": {"status": "failed", "message": "fatal"}}]),
        _ccr_events_result([{"type": "run_started", "session_id": "timed-out"}], timeout=True),
        _ccr_events_result([{"type": "run_finished", "result": {
            "status": "success", "warnings": [{"type": "future_warning"}],
        }}]),
        rr.review_engine.ReviewResult(ok=True, status="completed_with_errors", comments=[
            {"path": "a.go", "content": "known finding", "fingerprint": "known"},
        ]),
        rr.review_engine.ReviewResult(ok=True, status="skipped"),
        rr.review_engine.ReviewResult(ok=True),
    ]
    for result in results:
        class Engine:
            name = "ccr"
            def available(self): return True
            def configured(self, repo): return True
            def review(self, *args, **kwargs): return result

        pr = PullRequest(number=7, state="open", target_branch="main")
        forge = _FakeForge([pr])
        with patch.object(rr.review_engine, "resolve", return_value=Engine()), \
             patch.object(rr, "_open_mr", return_value=(forge, pr)), \
             patch.object(rr, "_pull_request_identity", return_value=None), \
             patch.object(rr.review_feedback, "suppress_delivery_fingerprints", return_value={"known"}):
            assert rr.main(["--repo", repo]) == 0
        segment = store.load_segment(repo, store.branch_segment("feat/errors", "review"))
        history = json.loads(Path(repo, ".devloop/review-history.jsonl").read_text().splitlines()[-1])
        assert segment["status"] == result.status == history["status"]
        assert segment["session_id"] == result.session_id == history["session_id"]
        assert segment["warning_counts"] == rr.review_engine.warning_counts(result.warnings) == history["warning_counts"]
        if result.status in {"success", "skipped"}:
            assert not getattr(forge, "posted", [])
            expected = "clean" if result.status == "success" else "review skipped"
            assert history["posted"] == f"{expected} — MR comment skipped"
        else:
            assert len(forge.posted) == 1
            assert not getattr(forge, "diff_posted", []), "deduped finding must stay suppressed"
            body = forge.posted[0][1]
            assert "✅" not in body and "⚠️" in body
            if result.warnings:
                assert result.warnings[0]["type"] in body
            assert "clean — MR comment skipped" != history["posted"]


def test_pr_identity_projects_to_ccr_biz_id():
    rr = _load_script("run_review")
    assert rr._biz_id({
        "source": "github.com", "repository": "org/repo", "number": 148,
    }) == "github.com:org/repo#148"
    assert rr._biz_id(None) is None


def test_review_injection_line():
    """review.json 经 _format_turn 在下一轮注入浮现（pull）：running / N findings / clean；skipped 不出。"""
    from domain.context import RepoContext, base, store
    G = "/tmp/dlut_revinj"; shutil.rmtree(G, ignore_errors=True); os.makedirs(G)
    _git(G, "init", "-q"); _git(G, "config", "user.email", "t@t.t"); _git(G, "config", "user.name", "t")
    Path(f"{G}/a.txt").write_text("x"); _git(G, "add", "-A"); _git(G, "commit", "-q", "-m", "init")
    ctx = RepoContext.refresh_all(G)
    R = ctx.repo.repo_dir   # save 用与注入侧 load 相同的路径，避开 /tmp→/private/tmp 软链不一致

    _rseg = store.branch_segment(ctx.branch.local.name, "review")   # review 是 branch 域段
    def seg(**kw): store.save_segment(R, _rseg, {"reviewed_sha": "abcdef1234567", "comments": [], "generated_at": 1.0, **kw})
    seg(status="success", count=2); assert "Review: 2 finding(s) on abcdef123" in ctx.turn_text()
    seg(status="success", count=0); assert "Review: clean (no findings) on abcdef123" in ctx.turn_text()
    seg(status="running", count=0, generated_at=base.now()); assert "Review: running on abcdef123" in ctx.turn_text()
    seg(status="running", count=0, generated_at=1.0); assert "Review: stale on abcdef123" in ctx.turn_text()  # 卡死的 running → stale 兜底
    seg(status="skipped", count=0); assert "Review:" not in ctx.turn_text()   # 噪声不进注入
    # 关键：completed_with_errors + 0 评论不再伪装 clean——失败诚实呈现
    seg(status="completed_with_errors", count=0, failed=3); assert "Review: 3 file(s) failed on abcdef123" in ctx.turn_text()
    seg(status="completed_with_errors", count=2, failed=1); t = ctx.turn_text()
    assert "2 finding(s)" in t and "1 file(s) failed" in t
    seg(status="error", count=0); assert "Review: review errored on abcdef123" in ctx.turn_text()
    seg(status="failed", count=0, failed=0); assert "review errored" in ctx.turn_text()
    seg(status="completed_with_errors", count=0, failed=0); assert "review incomplete" in ctx.turn_text()
    seg(status="completed_with_warnings", count=0, failed=0); assert "review warnings" in ctx.turn_text()


def test_review_line_told_once_per_result():
    """Review 是**事件**不是状态：同一个结果讲一遍就闭嘴（否则 agent 会反复 triage 同一批
    已处理的 findings），重跑出新结果（sha/status/计数变了）才再讲。且 PostCompact 不复活它
    ——compaction 掉的是「说过的话」，state 必须重说，事件重投则是让人重做已做的事。"""
    from domain.board import BoardRuntime
    from domain.context import RepoContext, base, store
    G = "/tmp/dlut_revonce"; shutil.rmtree(G, ignore_errors=True); os.makedirs(G)
    _git(G, "init", "-q"); _git(G, "config", "user.email", "t@t.t"); _git(G, "config", "user.name", "t")
    Path(f"{G}/a.txt").write_text("x"); _git(G, "add", "-A"); _git(G, "commit", "-q", "-m", "init")
    ctx = RepoContext.refresh_all(G)
    R, branch = ctx.repo.repo_dir, ctx.branch.local.name
    _rseg = store.branch_segment(branch, "review")

    def seg(**kw): store.save_segment(R, _rseg, {"comments": [], "generated_at": 1.0, **kw})
    def tell() -> bool:
        text = BoardRuntime.from_facts(
            R, "review-test", repo=RepoContext.load(R)
        ).deliver_prompt()
        return bool(text and "Review:" in text)

    seg(status="success", count=2, reviewed_sha="abcdef1234567")
    assert tell() is True                       # 第一次：讲
    assert tell() is False and tell() is False  # 同一个结果：不再讲

    seg(status="success", count=2, reviewed_sha="9999999999999")   # 重跑（新 sha）→ 新事件
    assert tell() is True and tell() is False

    seg(status="success", count=5, reviewed_sha="9999999999999")   # 同 sha 但结果不同 → 新事件
    assert tell() is True

    # running → success 是状态推进，也是新事件，各讲一次
    seg(status="running", count=0, reviewed_sha="aaaaaaaaaaaaa", generated_at=base.now())
    assert tell() is True and tell() is False
    seg(status="success", count=1, reviewed_sha="aaaaaaaaaaaaa")
    assert tell() is True

    # PostCompact 清 cadence 让 state 重注入，但不复活已投递的事件
    BoardRuntime.from_facts(R, "review-test", repo=RepoContext.load(R)).after_compact()
    assert tell() is False

    # running → stale 必须还能讲：stale 是 *推导* 的（running 超时），段里的 status 一直是
    # running。若 key 认存的 status，这条「review 半路死了」就永远发不出来——而那正是
    # staleness 兜底存在的唯一理由。
    seg(status="running", count=0, reviewed_sha="bbbbbbbbbbbbb", generated_at=base.now())
    assert tell() is True and tell() is False                  # running 讲一次
    seg(status="running", count=0, reviewed_sha="bbbbbbbbbbbbb", generated_at=1.0)   # 超时 → stale
    assert "Review: stale" in RepoContext.load(R).turn_text()  # 同一 status，但事件变了
    assert tell() is True
    assert tell() is False                                     # stale 也只讲一次


def test_pending_review_verdict_nudge_is_forge_derived():
    """Native proposal queries and real comment parsing drive the Board nudge."""
    from unittest.mock import patch
    from _testkit import _FakeForge, _pr_context
    from test_worktree import _fixture
    from domain.context import RepoContext, prstate, store
    from domain.forge import Comment, PullRequest, MergeReadiness, ForgeError
    root, _, _ = _fixture("review_nudge_native")
    reader = _FakeForge([PullRequest(7, state="open", source_branch="main")])
    comments = [Comment(
        id="1", pr=7, author="bot", created_at="",
        body="finding ccr:fp=one",
        anchor=CommentAnchor(path="a.py", revision="reviewed-sha", side="RIGHT"),
    )]
    with patch.object(prstate, "pr_context_for_repo", side_effect=lambda repo, forge=None: _pr_context(repo, reader)), \
         patch.object(prstate, "forge_client", return_value=reader), \
         patch.object(reader, "list_comments", side_effect=lambda number: comments) as fetch, \
         patch.object(reader, "merge_readiness", return_value=MergeReadiness.CI_BLOCKED):
        RepoContext.refresh_all(root)
        ctx = RepoContext.load(root)
        fetch.assert_not_called()  # Generic context refresh must not query review details.
        assert ctx.current_pr().number == 7
        assert "1 条待判定" in ctx.turn_text()
        fetch.assert_called_once_with(7)
        assert "MERGE-BLOCKED" in ctx.turn_text()
        comments.append(Comment(
            id='fixture-529', pr=7, author="bot", created_at="",
            body="ccr:label=important — confirmed",
            reply_to_id="1",
        ))
        assert "待判定" not in RepoContext.load(root).turn_text()
        comments.pop()
        store.save_segment(root, store.branch_segment("main", "review"), {})
        assert "1 条待判定" in RepoContext.load(root).turn_text()
        with patch.object(reader, "merge_readiness", side_effect=ForgeError("offline")):
            assert "1 条待判定" in RepoContext.load(root).turn_text()
        with patch.object(reader, "list_comments", side_effect=ForgeError("offline")):
            text = RepoContext.load(root).turn_text()
            assert "待判定" not in text and "MERGE-BLOCKED" in text
        _git(root, "checkout", "-b", "other")
        fetch.reset_mock()
        assert "待判定" not in RepoContext.load(root).turn_text()
        fetch.assert_not_called()


def test_review_finding_nudge_decays_then_reopens_on_new_findings():
    from unittest.mock import patch
    from _testkit import _FakeForge, _pr_context
    from test_worktree import _fixture
    from domain.context import RepoContext, prstate
    from domain.context.base import REVIEW_FINDING_NUDGE_CAP
    from domain.board import BoardRuntime
    from domain.forge import Comment, PullRequest, MergeReadiness
    root, _, _ = _fixture("review_nudge_decay_native")
    reader = _FakeForge([PullRequest(7, state="open", source_branch="main")])
    comments = [Comment(
        id="1", pr=7, author="bot", created_at="",
        body="finding ccr:fp=one",
        anchor=CommentAnchor(path="a.py", revision="reviewed-sha", side="RIGHT"),
    )]
    with patch.object(prstate, "pr_context_for_repo", side_effect=lambda repo, forge=None: _pr_context(repo, reader)), \
         patch.object(prstate, "forge_client", return_value=reader), \
         patch.object(reader, "list_comments", side_effect=lambda number: comments), \
         patch.object(reader, "merge_readiness", return_value=MergeReadiness.CI_BLOCKED):
        RepoContext.refresh_all(root)
        def ask():
            text = BoardRuntime.from_facts(root, "label-test", repo=RepoContext.load(root)).deliver_prompt()
            return bool(text and "待判定" in text)
        assert [ask() for _ in range(REVIEW_FINDING_NUDGE_CAP)] == [True] * REVIEW_FINDING_NUDGE_CAP
        assert not ask() and not ask()
        comments.append(Comment(
            id="2", pr=7, author="bot", created_at="",
            body="finding ccr:fp=two",
            anchor=CommentAnchor(path="b.py", revision="reviewed-sha", side="RIGHT"),
        ))
        assert [ask() for _ in range(REVIEW_FINDING_NUDGE_CAP)] == [True] * REVIEW_FINDING_NUDGE_CAP
        assert not ask()
        comments.append(Comment(
            id='fixture-569', pr=7, author="bot", created_at="",
            body="ccr:label=important — confirmed",
            reply_to_id="1",
        ))
        assert ask()


def test_launch_background_relays():
    """detach 起后台 relay：不抛、写 PLAN 行；空列表 no-op。"""
    sgo = _load_script("commit_flow")
    from domain.lifecycle import BackgroundSpec
    G = "/tmp/dlut_relay"; shutil.rmtree(G, ignore_errors=True); os.makedirs(f"{G}/.devloop")
    plan: list = []
    sgo.launch_background_relays([BackgroundSpec("review", ["python3", "-c", "pass"])], G, plan)
    assert any("launched in background" in p for p in plan)
    p2: list = []; sgo.launch_background_relays([], G, p2); assert p2 == []

def test_run_review_format_comment():
    """MR 评论格式化：clean / findings+failed。"""
    rr = _load_script("run_review")
    assert "无 findings" in rr._format_comment([], 0, "origin/main..HEAD", "abc1234567")
    out = rr._format_comment([{"path": "a.py", "start_line": 3, "end_line": 5, "content": "bug here"}],
                             2, "origin/main..HEAD", "abc1234567")
    assert "1 finding(s)" in out and "`a.py:3-5`" in out and "bug here" in out and "2 个文件未能 review" in out
    # 空 content 不留悬空破折号（ocr 自审挑出的 bug）
    out2 = rr._format_comment([{"path": "a.py", "start_line": 0, "end_line": 0, "content": ""}], 0, "r", "abc1234567")
    assert "- `a.py`" in out2 and "`a.py` —" not in out2
    # 多 model：alias 显示在 loc 后，便于跨 model 对比
    out3 = rr._format_comment([{"path": "a.py", "start_line": 1, "end_line": 1, "content": "x", "alias": "deepseek-v4-pro"}],
                              0, "r", "abc1234567")
    assert "`a.py:1-1` (deepseek-v4-pro) — x" in out3

def test_run_review_build_background():
    """--background 自动拼装：显式 extra + MR 标题/描述都进 background（commit 段在无 origin 的临时路径下为空）。"""
    rr = _load_script("run_review")

    class _PR:
        target_repository = ""
        number, title = 7, "Add dark mode"

    class _Forge:
        def description(self, n): return "why: users asked for dark mode"

    original = rr.pull_request_description
    rr.pull_request_description = lambda *args, **kwargs: _Forge().description(1)
    try:
        bg = rr._build_background("/no/such/repo", "main", _Forge(), _PR(), "extra ctx")
    finally:
        rr.pull_request_description = original
    assert "extra ctx" in bg and "Add dark mode" in bg and "users asked for dark mode" in bg
    # 无 forge/pr → 只有 extra（commit 段在该假路径为空）
    assert rr._build_background("/no/such/repo", "main", None, None, "only extra").strip() == "only extra"

def test_run_review_append_history():
    """每次 review 终态追加一行 jsonl（append-only），含 ts/secs/status，且多次运行累积不覆盖。"""
    import json as _json
    import tempfile
    from pathlib import Path as _Path
    rr = _load_script("run_review")
    with tempfile.TemporaryDirectory() as d:
        rr._append_history(d, 100.0, status="success", sha="abc", count=3, failed=0)
        rr._append_history(d, 100.0, status="skipped", sha="def", count=0, failed=0)
        p = _Path(d) / ".devloop" / "review-history.jsonl"
        lines = p.read_text().strip().splitlines()
        assert len(lines) == 2                       # 累积，不覆盖
        r0 = _json.loads(lines[0])
        assert r0["status"] == "success" and r0["count"] == 3 and r0["sha"] == "abc"
        assert "ts" in r0 and "secs" in r0           # 时间戳 + 时长，供按天统计
        assert _json.loads(lines[1])["status"] == "skipped"


def test_review_identity_uses_toolkit_target_identity():
    from types import SimpleNamespace
    from unittest.mock import patch
    from repokit.forge.model import PullRequestIdentity
    rr = _load_script("run_review")
    identity = PullRequestIdentity("git.example.com", "upstream/repo", 17)
    with patch.object(rr, "pull_request_identity", return_value=identity) as resolve:
        assert rr._pull_request_identity("/repo", SimpleNamespace(number=17, target_repository="upstream/repo")) == identity.to_dict()
        resolve.assert_called_once_with("/repo", 17, target_repository="upstream/repo")
        resolve.reset_mock()
        assert rr._pull_request_identity("/repo", None) is None
        resolve.assert_not_called()


def test_findings_for_history_status_from_warnings():
    """history findings 带 symbol_id + 状态：成功文件 ok、失败(超时)文件 failed+reason。"""
    rr = _load_script("run_review")
    comments = [
        {"path": "a.go", "symbol_id": "a.go::F", "content": "missing nil check"},
        {"path": "b.go", "symbol_id": "b.go::G", "content": "garbage from timeout"},
    ]
    for kind in ("subtask_error", "unit_error", "unit_incomplete", "scan_subtask_error",
                 "token_budget_reached", "token_threshold_exceeded"):
        warnings = [{"type": kind, "file": "b.go", "message": "context deadline exceeded"}]
        out = rr._findings_for_history(comments, warnings)
        assert out[0]["symbol_id"] == "a.go::F" and out[0]["status"] == "ok"
        assert out[1]["status"] == "failed" and "deadline" in out[1]["reason"]

def test_build_comment_input_fetches_current_forge_comments():
    """连续 review 的持久事实只在 Forge；本地仅为 CCR 临时物化一次输入。"""
    import json as _json
    from pathlib import Path as _Path
    from domain.forge import Comment, CommentResolution
    from domain.review_feedback import history_marker
    rr = _load_script("run_review")

    class WithComments(_FakeForge):
        def list_comments(self, number):
            assert number == 7
            marker = history_marker(
                key="a.go::F", msg="missing nil check", sha="priorsha", fp="fp1",
            )
            return [Comment(
                id="20", pr=7, author="bot", created_at="",
                body=f"🤖 **devloop code-review**\n\nfinding <sub>ccr:fp=fp1</sub>\n{marker}",
                resolution=CommentResolution.RESOLVED,
                anchor=CommentAnchor(path="a.go", revision="reviewed-sha", side="RIGHT"),
            ),
                    Comment(
                        id='fixture-684', pr=7, author="bot", created_at="",
                        body="ccr:label=wrong — caller guarantees non-nil",
                        reply_to_id="20",
                    )]

    forge = WithComments([PullRequest(number=7, state="open")])
    path, prior_comments = rr._build_comment_input(forge, forge.get(7))
    try:
        assert path is not None
        assert len(prior_comments) == 2
        data = _json.loads(_Path(path).read_text())
        assert [row["id"] for row in data] == ["20", "fixture-684"]
        assert data[0]["anchor"]["revision"] == "reviewed-sha"
        assert data[0]["resolution"] == "resolved"
        assert data[1]["reply_to_id"] == "20"
        assert "caller guarantees non-nil" in data[1]["body"]
    finally:
        if path:
            _Path(path).unlink()


def test_build_comment_input_none_without_pr_or_comments():
    from unittest.mock import patch
    rr = _load_script("run_review")
    forge = _FakeForge([PullRequest(number=7, state="open")])
    assert rr._build_comment_input(None, None) == (None, [])
    with patch.object(forge, "list_comments", return_value=[]):
        assert rr._build_comment_input(forge, forge.get(7)) == (None, [])

def test_format_comment_shows_models():
    """review 级 model 身份打进 header（alias×次数、按 alias 排序去重），clean review 也打。"""
    rr = _load_script("run_review")
    head = rr._format_comment([], 0, "origin/main..HEAD", "abc1234567",
                              {"seed-2.1-turbo": 1, "deepseek-v4-pro": 2})
    assert "models: deepseek-v4-pro×2, seed-2.1-turbo×1" in head  # sorted by alias, with counts
    assert "clean" in head                                        # still the clean line
    assert "models:" not in rr._format_comment([], 0, "r", "s", {})  # no models -> no segment


def test_format_comment_shows_cost_and_tool():
    """引擎自报的 cost（整秒）与身份（`<engine> <version>`）打进 header；引擎没报（0 / 空）不打——
    ocr 不吐这两个字段时 header 自动退回旧形态。"""
    rr = _load_script("run_review")
    head = rr._format_comment([], 0, "origin/main..HEAD", "abc1234567",
                              {"seed-2.1-turbo": 1}, 200, "ccr v0.1.0")
    assert "cost: 200s" in head and "ccr v0.1.0" in head
    bare = rr._format_comment([], 0, "r", "s", {}, 0, "")
    assert "cost:" not in bare and "ccr" not in bare


def test_post_inline_findings():
    """findings 逐条发成 diff 锚点评论（换取 forge 原生 outdated 生命周期）：finding 自带粒度
    ——带行号的锚在末行，不带的（file-level finding）锚在文件上；连文件都没有的、forge 全拒的
    回落汇总；无 MR 原样回落。"""
    rr = _load_script("run_review")
    fake = _FakeForge([PullRequest(number=7, state="open")])
    pr = fake.get(7)
    comments = [
        {"path": "a.py", "start_line": 3, "end_line": 5, "alias": "m1", "ready_ms": 65000, "content": "bug"},
        {"path": "b.py", "content": "file-level: 缺测试"},      # 无行号 → 本就是 file-level
        {"content": "no path at all"},                          # 无锚可锚 → 汇总
    ]
    n, fb = rr._post_inline(fake, pr, comments, "abc123456")
    assert n == 3 and fb == []
    assert fake.posted[0][0] == 7
    assert fake.diff_posted[0][:3] == (7, "a.py", 5)            # line-level：锚在 end_line
    assert "m1" in fake.diff_posted[0][3] and "ready in 1m 5s" in fake.diff_posted[0][3]
    assert "bug" in fake.diff_posted[0][3]
    assert "ccr:history=" in fake.diff_posted[0][3]
    assert fake.diff_posted[1][:3] == (7, "b.py", None)         # file-level：直接锚文件
    assert len(fake.diff_posted) == 2                           # 行锚成功 → 不会再补一条文件锚

    class Refusing(_FakeForge):
        def create_comment(self, number, body, *, anchor=None):
            raise ForgeError("comment rejected")
    rf = Refusing([PullRequest(number=7, state="open")])
    n2, fb2 = rr._post_inline(rf, rf.get(7), comments)
    assert n2 == 0 and len(fb2) == 3
    assert rr._post_inline(None, None, comments) == (0, comments)

    class Unanchored(_FakeForge):
        def create_comment(self, number, body, *, anchor=None):
            if anchor:
                raise ForgeError("no anchor")
            return super().create_comment(number, body)
    df = Unanchored([PullRequest(number=7, state="open")])
    assert rr._post_inline(df, df.get(7), comments) == (3, [])
    assert len(df.posted) == 3

def test_post_inline_degrades_line_to_file_anchor():
    """line-level finding 的行锚不上（context 行 finding：行不在当前 diff 里）→ 先退一级到
    文件锚,而不是直接掉进汇总。理由是可打标性:锚点评论才有 thread、能被回复 `ccr:label=`,
    汇总里只是一行文本。"""
    rr = _load_script("run_review")

    class LineRefusing(_FakeForge):
        """收文件锚、拒行锚——GitLab「行不在 diff」/ GitHub 422 的形状。"""
        def create_comment(self, number, body, *, anchor=None):
            if anchor and anchor.line is not None:
                raise ForgeError("line not in diff")
            return super().create_comment(number, body, anchor=anchor)

    f = LineRefusing([PullRequest(number=7, state="open")])
    comments = [{"path": "a.py", "start_line": 3, "end_line": 5,
                 "content": "bug", "fingerprint": "fp1"}]
    n, fb = rr._post_inline(f, f.get(7), comments, "abc123456")
    assert (n, fb) == (1, [])                          # 没掉进汇总
    assert f.diff_posted[0][:3] == (7, "a.py", None)   # 退到文件级锚点
    assert "ccr:fp=fp1" in f.diff_posted[0][3]         # 指纹仍在 → 仍 join 得回 finding
    assert "ccr:history=" in f.diff_posted[0][3]        # Forge comment 可独立恢复下一轮 history


def test_review_feedback_joins_fp_to_label():
    """review_feedback 把 finding comment（`ccr:fp=`）和它线程里的 `ccr:label=` 回复 join
    起来——join 键在 body 里、锚在 forge 上，不依赖任何本地状态。汇总 note 里也有 ccr:fp
    （每条回落 finding 一个），但它没锚点、没 thread，回不进去也就标不了，必须排除。"""
    from domain.forge import Comment
    from domain.review_feedback import Finding, findings, pending

    cs = [
        # 汇总 note：无 reply target，body 里有多个 ccr:fp → 不是 published finding
        Comment(
            id="1", pr=7, author="bot", created_at="",
            body="2 finding(s)\n- `a.py` `ccr:fp=aaa`\n- `b.py` `ccr:fp=bbb`",
        ),
        Comment(
            id="20", pr=7, author="bot", created_at="",
            body="漏判空 <sub>ccr:fp=fp1</sub>",
            anchor=CommentAnchor(path="a.py", revision="reviewed-sha", side="RIGHT", line=5),
        ),
        Comment(
            id="21", pr=7, author="bot", created_at="",
            body="ccr:label=wrong — 该路径走不到 #textbook",
            reply_to_id="20",
        ),
        Comment(
            id="30", pr=7, author="bot", created_at="",
            body="缺测试 <sub>ccr:fp=fp2</sub>",
            anchor=CommentAnchor(path="b.py", revision="reviewed-sha", side="RIGHT"),
        ),   # file-level
    ]
    fs = findings(cs)
    assert [(f.fp, f.verdict) for f in fs] == [("fp1", "wrong"), ("fp2", None)]
    assert [f.fp for f in pending(cs)] == ["fp2"]
    assert fs[1].comment.anchor.path == "b.py" and fs[1].comment.anchor.line is None

    # 词表外的 verdict 视为未标——打错字必须显示成还没标,不能污染 ground truth
    typo = [Comment(id="40", pr=7, author="bot", created_at="", body="x <sub>ccr:fp=fp3</sub>"),
            Comment(
                id="41", pr=7, author="bot", created_at="",
                body="ccr:label=importnat — oops",
                reply_to_id="40",
            )]
    assert [f.fp for f in pending(typo)] == ["fp3"]

    repeat = [Comment(id="42", pr=7, author="bot", created_at="", body="x <sub>ccr:fp=fp-repeat</sub>"),
              Comment(
                  id="43", pr=7, author="bot", created_at="",
                  body="ccr:label=repeat — see comment 20",
                  reply_to_id="42",
              )]
    assert [(f.fp, f.verdict) for f in findings(repeat)] == [("fp-repeat", "repeat")]
    assert pending(repeat) == []

    # pending_key 认 fp 集合、不认条数：标掉一条又新来一条 → 数没变但活变了 → key 必须变
    from domain.review_feedback import pending_key
    def _fs(*fps): return [Finding(fp=f, comment=Comment(
        id=f, pr=7, author="bot", created_at="",
        body="",
    )) for f in fps]
    assert pending_key(_fs("a", "b")) == pending_key(_fs("b", "a"))   # 顺序无关（两个面交织）
    assert pending_key(_fs("a", "b")) != pending_key(_fs("a", "c"))   # 同为 2 条,活不同
    # fingerprint 是稳定问题身份；同一问题在新 review 轮次重新发布时 comment id 会变，必须重开 nudge
    assert pending_key(_fs("a")) != pending_key(
        [Finding(fp="a", comment=Comment(id="new-round", pr=7, author="bot", created_at="", body=""))])
    assert pending_key([]) == ""

    # 带 ccr:label 但不是回复（thread 根自己提了一嘴）→ 不算 verdict
    selfref = [Comment(
        id="50", pr=7, author="bot", created_at="",
        body="讲讲 ccr:label=wrong 的用法 <sub>ccr:fp=fp4</sub>",
    )]
    assert [f.fp for f in pending(selfref)] == ["fp4"]

    from domain.review_feedback import parse_verdict, verdict_reply
    assert parse_verdict(verdict_reply("important", "real defect", target_id="20")) == "important"


def test_review_feedback_delivery_fingerprints():
    """Publisher metadata only controls exact duplicate delivery, not comment context."""
    from domain.forge import Comment
    from domain.forge import CommentResolution
    from domain.review_feedback import (
        history_marker,
        suppress_delivery_fingerprints,
    )

    marker = history_marker(key="a.go::F", msg="new exact finding", sha="abc123", fp="same")
    comments = [
        Comment(
            id="1", pr=7, author="bot", created_at="",
            body=f"🤖 **devloop code-review**\n\nold copy <sub>ccr:fp=same</sub>\n{marker}",
            anchor=CommentAnchor(path="a.go", revision="reviewed-sha", side="RIGHT"),
        ),
        # A pre-marker comment falls back to the Forge path.
        Comment(
            id="2", pr=7, author="bot", created_at="",
            body="🤖 **devloop code-review**\n\nlegacy latest\n\n<sub>ccr:fp=legacy</sub>",
            anchor=CommentAnchor(path="a.go", revision="reviewed-sha", side="RIGHT"),
        ),
        # Summary notes are not replyable, but their machine markers still survive.
        Comment(id='fixture-881', pr=7, author="bot", created_at="", body="🤖 **devloop code-review**\n\n" +
                history_marker(key="b.go", msg="summary finding", sha="def456", fp="sum")),
    ]
    assert suppress_delivery_fingerprints(comments) == {"same", "legacy", "sum"}

    resolved = [Comment(
        id='fixture-890', pr=7, author="bot", created_at="",
        body="🤖 **devloop code-review**\n\nfixed <sub>ccr:fp=fixed</sub>",
        resolution=CommentResolution.RESOLVED,
    )]
    assert suppress_delivery_fingerprints(resolved) == set()

    repeat_marker = history_marker(key="a.go::F", msg="duplicate", fp="repeat")
    resolved_repeat = [Comment(
        id='fixture-897', pr=7, author="bot", created_at="",
        body=f"🤖 **devloop code-review**\n\nduplicate <sub>ccr:fp=repeat</sub>\n{repeat_marker}",
        resolution=CommentResolution.RESOLVED,
    ),
                       Comment(
                           id='fixture-899', pr=7, author="bot", created_at="",
                           body="ccr:label=repeat — see comment 20",
                           reply_to_id='fixture-897',
                       )]
    assert suppress_delivery_fingerprints(resolved_repeat) == {"repeat"}


def test_format_comment_counts_inline():
    """汇总评论只列回落的 findings；总数 = 回落 + 独立 thread，并标注 thread 数。回落项没有行号
    （file-level finding）时只渲染 path，不拼空的 `:0-0`。"""
    rr = _load_script("run_review")
    body = rr._format_comment([{"path": "b.py", "content": "left"}], 0, "r", "s", {}, 0, "",
                              inline_posted=2)
    assert "**3 finding(s)**" in body and "2 条已作为独立 review thread 发布" in body and "b.py" in body
    assert "b.py:" not in body                  # 无行号 → 不拼 `:0-0`
    assert "ccr:history=" in body                # 汇总 fallback 也能从 Forge 恢复
    assert "clean" in rr._format_comment([], 0, "r", "s", {}, 0, "", inline_posted=0)



def test_review_cli_query_precedes_optional_sdk_comment_access():
    from types import SimpleNamespace
    from unittest.mock import patch
    rr = _load_script("run_review")
    origin = SimpleNamespace(host="github.com", path="fork/repo")
    pr = PullRequest(7, state="open", source_branch="topic", target_repository="upstream/repo")
    forge = _FakeForge([pr])
    with patch.object(rr, "remote", return_value=origin), \
         patch.object(rr, "list_pull_requests", return_value=[]) as query, \
         patch.object(rr, "forge_client", return_value=forge) as access:
        assert rr._open_mr("/repo", "topic") == (None, None)
        query.assert_called_once_with("/repo", branch="topic", state="open", target_repository=None)
        access.assert_not_called()
        query.return_value = [pr]
        with patch.object(forge, "for_repository", return_value=forge) as destination:
            assert rr._open_mr("/repo", "topic") == (forge, pr)
            destination.assert_called_once_with("upstream/repo")
        access.reset_mock()
        query.return_value = [pr, pr]
        assert rr._open_mr("/repo", "topic") == (None, None)
        access.assert_not_called()


def test_optional_review_access_failure_does_not_retract_pr_observation():
    from unittest.mock import patch
    from domain.context import prstate
    pr = PullRequest(7, state="open", source_branch="topic", target_repository="upstream/repo")
    with patch.object(prstate, "forge_client", side_effect=ForgeError("config unavailable")):
        details = prstate.review_details("/repo", pr)
    assert details.pending is None and details.readiness is None
    assert pr.is_open


def test_review_entrypoint_uses_workflow_target_without_changing_access():
    from types import SimpleNamespace
    from unittest.mock import patch
    command = _load_script("review")
    forge = _FakeForge([])
    with patch.object(command.cli, "resolve_repo_or_exit", return_value=(SimpleNamespace(git_root="/repo"), None)), \
         patch.object(command, "forge_client", return_value=forge) as access, \
         patch.object(command, "pull_request_target", return_value="upstream/repo"), \
         patch.object(forge, "for_repository", return_value=forge) as destination:
        assert command._forge_or_exit(SimpleNamespace(), "review") is forge
        access.assert_called_once_with("/repo")
        destination.assert_called_once_with("upstream/repo")



def test_review_query_receives_workflow_target():
    from unittest.mock import patch
    rr = _load_script("run_review")
    with patch.object(rr, "remote", return_value=object()), \
         patch.object(rr.config, "pull_request_target", return_value="upstream/repo"), \
         patch.object(rr, "list_pull_requests", return_value=[]) as query, \
         patch.object(rr, "forge_client") as client:
        assert rr._open_mr("/repo", "feature") == (None, None)
        query.assert_called_once_with("/repo", branch="feature", state="open", target_repository="upstream/repo")
        client.assert_not_called()


def test_review_preserves_confirmed_pr_when_optional_sdk_access_fails():
    """+case=Comment access failure preserves the observed PR and its review base."""
    from types import SimpleNamespace
    from unittest.mock import patch
    rr = _load_script("run_review")
    pr = PullRequest(7, state="open", source_branch="topic", target_branch="release", target_repository="upstream/repo")
    forge = _FakeForge([pr])
    with patch.object(rr, "remote", return_value=SimpleNamespace(host="github.com", path="fork/repo")), \
         patch.object(rr, "list_pull_requests", return_value=[pr]), \
         patch.object(rr, "forge_client", side_effect=ForgeError("access unavailable")) as access:
        assert rr._open_mr("/repo", "topic") == (None, pr)
        access.side_effect = None
        access.return_value = forge
        with patch.object(forge, "for_repository", side_effect=ForgeError("target unavailable")):
            assert rr._open_mr("/repo", "topic") == (None, pr)
        assert pr.target_branch == "release"


if __name__ == "__main__":
    run_main(globals())
