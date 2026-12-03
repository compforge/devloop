"""Review-engine 协议：devloop 作为 caller 只依赖「一个 review tool 该提供什么能力、
返回什么」，具体引擎（ocr / ccr / 将来别的）各自实现。换或加引擎 = 在这里加一个
adapter，`run_review` 一行不用动。

协议 `ReviewEngine`：
  - `name` · `available()` · `configured(repo)` · `install_hint()` · `rule_path()`
  - `review(..., on_finding=None) -> ReviewResult`；支持的引擎可在终态前逐条回调成熟 Finding

`ReviewResult` 是 devloop 依赖的**归一化返回形状**（引擎无关）；adapter 负责把自家
CLI / 输出映射成它。ocr 与 ccr 现在 CLI 同形（ccr 是 ocr 的 fork），但**各自独立 adapter、
刻意不共享基类**（接受重复代码）——好让它们将来自由演进（ccr 加 flag、换输出都不牵连 ocr）。
一个 CLI 不兼容的引擎（别的命令行、库、HTTP API）直接实现 `ReviewEngine` 即可——这正是协议
存在的意义。

advisory 约束：review 跑在 detach 后台进程里，**绝不能 hang 或崩**。故所有外部调用都带
timeout，并吞掉 `TimeoutExpired` / `FileNotFoundError`（二进制被中途卸载的竞态），降级为
「不可用 / 出错」而非抛异常。
"""
from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
import threading
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Protocol, runtime_checkable

_REVIEW_TIMEOUT = 800   # review 自身要跑 LLM、审全量 diff，给足
_PROBE_TIMEOUT = 30     # llm test 健康探针，短


# CCR v1.13.56 warning contract, including legacy OCR/CCR file failures.
# A Unit may emit both incomplete and error for the same path. The protocol has
# no Unit ID here, so failed remains a distinct *reported path* count, not a
# count of warnings or an invented count of unreviewed Units/files.
_INCOMPLETE_WARNING_TYPES = frozenset({
    "subtask_error", "unit_incomplete", "unit_error", "scan_subtask_error",
    "hypothesis_review_error", "hypothesis_review_incomplete",
    "hypothesis_review_unavailable", "hypothesis_unassessed",
    "token_budget_reached", "token_threshold_exceeded",
})


def incomplete_files(warnings: list) -> dict[str, str]:
    return {
        w["file"]: str(w.get("message") or "review incomplete")
        for w in warnings
        if isinstance(w, dict) and w.get("type") in _INCOMPLETE_WARNING_TYPES and w.get("file")
    }


def warning_counts(warnings: list) -> dict[str, int]:
    return dict(sorted(Counter(
        str(w.get("type") or "unknown") for w in warnings if isinstance(w, dict)
    ).items()))


def _merge_warnings(*groups: list) -> list[dict]:
    result: list[dict] = []
    for group in groups:
        for warning in group:
            if isinstance(warning, dict) and warning not in result:
                result.append(warning)
    return result


@dataclass
class ReviewResult:
    """归一化的 review 输出——协议的返回契约，引擎无关。`status` 用 devloop 的词汇
    （`success` / `completed_with_warnings` / `completed_with_errors` / …），adapter 负责
    把自家状态映射过来。"""
    ok: bool                                   # 引擎跑通且输出可解析
    status: str = "success"
    comments: list = field(default_factory=list)
    warnings: list = field(default_factory=list)
    failed: int = 0                            # 已知失败文件数；CCR 按 warning 中的非空路径去重
    models: dict = field(default_factory=dict)  # routing alias -> #responses（去重）；review 级 model 身份，clean 也有
    cost_sec: int = 0                          # 引擎自报的 review 耗时（整秒）；0 = 引擎没报
    tool_version: str = ""                     # 引擎自报的版本；"" = 引擎没报
    session_id: str = ""                       # 引擎运行轨迹 identity；"" = 引擎没报
    message: str = ""
    error: str = ""                            # ok=False 时的诊断（写进 review.json）


@runtime_checkable
class ReviewEngine(Protocol):
    """devloop 调的就是这个协议——不依赖任何引擎的具体形态。"""
    name: str

    def available(self) -> bool:               # 装好了、能调用（典型：在 PATH 上）
        ...

    def configured(self, repo: str) -> bool:   # LLM / 凭据就绪、能真跑
        ...

    def install_hint(self) -> str:             # 没装时怎么装
        ...

    def rule_path(self) -> str:                # 项目级 rule.json 位置（给文档 / 提示）
        ...

    def review(self, repo: str, from_ref: str, to_ref: str, background: str | None,
               history_path: str | None = None, biz_id: str | None = None,
               on_finding: Callable[[dict], None] | None = None,
               on_stats: Callable[[int, int], None] | None = None) -> ReviewResult:
        ...


class CcrEngine:
    """case-code-review（ccr）adapter。与 OcrEngine 刻意各自独立、不共享基类——现在
    CLI 同形，但允许 ccr 自行演进（接受重复）。CLI：
    `ccr review --from --to --format jsonl --repo [--background] [--biz-id]`、`ccr llm test`。"""
    name = "ccr"

    def available(self) -> bool:
        return shutil.which("ccr") is not None

    def configured(self, repo: str) -> bool:
        try:
            return subprocess.run(["ccr", "llm", "test"], cwd=repo,
                                  capture_output=True, timeout=_PROBE_TIMEOUT).returncode == 0
        except (subprocess.TimeoutExpired, FileNotFoundError):
            return False

    def install_hint(self) -> str:
        return "see github.com/compforge/case-code-review"

    def rule_path(self) -> str:
        return "<repo>/.casecodereview/rule.json"

    def review(self, repo: str, from_ref: str, to_ref: str, background: str | None,
               history_path: str | None = None, biz_id: str | None = None,
               on_finding: Callable[[dict], None] | None = None,
               on_stats: Callable[[int, int], None] | None = None) -> ReviewResult:
        cmd = ["ccr", "review", "--from", from_ref, "--to", to_ref, "--format", "jsonl", "--repo", repo]
        if background:
            cmd += ["--background", background]
        if history_path:  # all PR comments, shared by CCR discovery and assessment
            cmd += ["--history", history_path]
        if biz_id:
            cmd += ["--biz-id", biz_id]
        streamed: list[dict] = []
        warnings: list[dict] = []
        final: dict | None = None
        session_path = ""
        session_id = ""
        timed_out = threading.Event()

        with tempfile.TemporaryFile(mode="w+", encoding="utf-8") as stderr:
            try:
                process = subprocess.Popen(
                    cmd, cwd=repo, stdout=subprocess.PIPE, stderr=stderr,
                    text=True, bufsize=1,
                )
            except FileNotFoundError:
                return ReviewResult(ok=False, error="ccr binary not found")

            def stop() -> None:
                timed_out.set()
                try:
                    process.kill()
                except ProcessLookupError:
                    pass

            timer = threading.Timer(_REVIEW_TIMEOUT, stop)
            timer.daemon = True
            timer.start()
            try:
                for line in process.stdout or ():
                    try:
                        event = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    if not isinstance(event, dict):
                        continue
                    event_type = event.get("type")
                    if event_type == "run_started":
                        session_path = event.get("session_path") or ""
                        session_id = event.get("session_id") or ""
                    elif event_type in {"review_stats", "review_scope"} and on_stats is not None:
                        stats = event.get("stats") if event_type == "review_stats" else event.get("scope")
                        if isinstance(stats, dict):
                            file_count = stats.get("file_count" if event_type == "review_stats" else "files")
                            changed_lines = stats.get("changed_lines")
                            if type(file_count) is int and type(changed_lines) is int and min(file_count, changed_lines) >= 0:
                                on_stats(file_count, changed_lines)
                    elif event_type == "finding" and isinstance(event.get("finding"), dict):
                        finding = _attach_finding_ready_time([event["finding"]], session_path)[0]
                        streamed.append(finding)
                        if on_finding is not None:
                            on_finding(finding)
                    elif event_type == "warning" and isinstance(event.get("warning"), dict):
                        warnings.append(event["warning"])
                    elif event_type == "run_finished" and isinstance(event.get("result"), dict):
                        final = event["result"]
                returncode = process.wait()
            finally:
                timer.cancel()
            stderr.seek(0)
            diagnostic = stderr.read()

        if final is None:
            reason = (
                f"ccr review timed out after {_REVIEW_TIMEOUT}s"
                if timed_out.is_set()
                else (diagnostic or f"ccr exited {returncode} without run_finished")[-2000:]
            )
            return ReviewResult(
                ok=bool(streamed), status="completed_with_errors" if streamed else "error",
                comments=streamed, warnings=_merge_warnings(warnings),
                failed=len(incomplete_files(warnings)), session_id=session_id,
                message=reason, error=reason,
            )

        out = final
        warnings = _merge_warnings(warnings, out.get("warnings") or [])
        failed = len(incomplete_files(warnings))
        status = out.get("status")
        message = out.get("message") or ""
        if status not in {"success", "skipped", "failed", "error",
                           "completed_with_warnings", "completed_with_errors"}:
            message = f"ccr returned unknown status: {status!r}"
            status = "error"
        if status not in {"failed", "error"}:
            if timed_out.is_set() or returncode:
                status = "completed_with_errors"
                message = (f"ccr review timed out after {_REVIEW_TIMEOUT}s" if timed_out.is_set()
                           else f"ccr exited {returncode} after run_finished")
            elif any(w.get("type") in _INCOMPLETE_WARNING_TYPES for w in warnings):
                status = "completed_with_errors"
                # CCR versions may still say LGTM alongside unit_error warnings.
                message = "Review incomplete; see warnings for failed files or stages."
            elif warnings and status in {"success", "skipped"}:
                status = "completed_with_warnings"
        summary = out.get("summary") or {}
        comments = _attach_finding_ready_time(out.get("comments") or streamed,
                                              out.get("session_path") or session_path)
        return ReviewResult(ok=True, status=status,
                            comments=comments, warnings=warnings,
                            failed=failed, models=summary.get("models") or {},
                            cost_sec=int(summary.get("elapsed_sec") or 0),
                            tool_version=out.get("version") or "",
                            session_id=out.get("session_id") or session_id,
                            message=message)


def _attach_finding_ready_time(comments: list, session_path: str) -> list:
    """Join each delivered finding to its origin Unit's ready point.

    CCR owns pipeline timing in Session JSONL; devloop only projects the
    resulting Unit-ready → Finding latency into the forge-facing comment.
    """
    ready_by_hypothesis = _finding_ready_ms(session_path)
    if not ready_by_hypothesis:
        return comments
    enriched = []
    for comment in comments:
        item = dict(comment)
        ready_ms = ready_by_hypothesis.get(item.get("hypothesis_id"))
        if ready_ms is not None:
            item["ready_ms"] = ready_ms
        enriched.append(item)
    return enriched


def _finding_ready_ms(session_path: str) -> dict[str, int]:
    if not session_path:
        return {}
    units: dict[str, int] = {}
    findings: list[tuple[str, str, int]] = []
    try:
        with Path(session_path).open(encoding="utf-8") as transcript:
            for line in transcript:
                try:
                    record = json.loads(line)
                except json.JSONDecodeError:
                    continue
                elapsed = record.get("elapsed_ms")
                if not isinstance(elapsed, (int, float)):
                    continue
                if record.get("type") == "artifact" and record.get("artifact_kind") == "review_unit":
                    unit_id = (record.get("data") or {}).get("unit_id")
                    if unit_id:
                        units[str(unit_id)] = int(elapsed)
                elif record.get("type") == "finding":
                    hypothesis_id = record.get("hypothesis_id")
                    origin_unit = record.get("origin_unit")
                    if hypothesis_id and origin_unit:
                        findings.append((str(hypothesis_id), str(origin_unit), int(elapsed)))
    except OSError:
        return {}

    return {
        hypothesis_id: finding_ms - units[origin_unit]
        for hypothesis_id, origin_unit, finding_ms in findings
        if origin_unit in units and finding_ms >= units[origin_unit]
    }


class OcrEngine:
    """open-code-review（ocr）adapter。与 CcrEngine 各自独立（见上）。CLI：
    `ocr review --from --to --format json --repo [--background]`、`ocr llm test`。"""
    name = "ocr"

    def available(self) -> bool:
        return shutil.which("ocr") is not None

    def configured(self, repo: str) -> bool:
        try:
            return subprocess.run(["ocr", "llm", "test"], cwd=repo,
                                  capture_output=True, timeout=_PROBE_TIMEOUT).returncode == 0
        except (subprocess.TimeoutExpired, FileNotFoundError):
            return False

    def install_hint(self) -> str:
        return "npm i -g @alibaba-group/open-code-review"

    def rule_path(self) -> str:
        return "<repo>/.opencodereview/rule.json"

    def review(self, repo: str, from_ref: str, to_ref: str, background: str | None,
               history_path: str | None = None, biz_id: str | None = None,
               on_finding: Callable[[dict], None] | None = None,
               on_stats: Callable[[int, int], None] | None = None) -> ReviewResult:
        # history_path / biz_id ignored: both are ccr-only protocol extensions.
        cmd = ["ocr", "review", "--from", from_ref, "--to", to_ref, "--format", "json", "--repo", repo]
        if background:
            cmd += ["--background", background]
        try:
            r = subprocess.run(cmd, cwd=repo, capture_output=True, text=True, timeout=_REVIEW_TIMEOUT)
        except subprocess.TimeoutExpired:
            return ReviewResult(ok=False, error=f"ocr review timed out after {_REVIEW_TIMEOUT}s")
        except FileNotFoundError:
            return ReviewResult(ok=False, error="ocr binary not found")
        try:
            out = json.loads(r.stdout)
        except json.JSONDecodeError:
            return ReviewResult(ok=False, error=(r.stderr or r.stdout or "ocr produced no JSON")[-2000:])
        warnings = out.get("warnings") or []
        failed = sum(1 for w in warnings if isinstance(w, dict) and w.get("type") == "subtask_error")
        return ReviewResult(ok=True, status=out.get("status", "success"),
                            comments=out.get("comments") or [], warnings=warnings,
                            failed=failed, models=(out.get("summary") or {}).get("models") or {},
                            message=out.get("message", ""))


# 注册表：name → 引擎实例。默认 ccr；切换是一行配置 `{"review": {"tool": "ocr"}}`。
_ENGINES: dict[str, ReviewEngine] = {
    "ccr": CcrEngine(),
    "ocr": OcrEngine(),
}
_DEFAULT = "ccr"


def resolve(name: str | None) -> ReviewEngine:
    """按名字取引擎（默认 ccr）；未知 / 空名字回落到默认（graceful，不报错——解析出的
    引擎名会出现在 run_review 的输出里，配错了肉眼可见）。"""
    return _ENGINES.get(name or _DEFAULT, _ENGINES[_DEFAULT])
