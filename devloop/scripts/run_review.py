#!/usr/bin/env python3
"""code-review hook 的后台执行体：跑配置的 review 引擎（默认 `ccr`，可切 `ocr`）审整条 MR 的全量改动，结果写 `.devloop/review.json`
并把成熟 finding 逐条发到该分支的 MR 上——让 review 历史挂在 MR 上、可跟踪对比。

由显式 review 命令或 lifecycle 的 `review` signal hook 经 detach 起（见 docs/code-review.md）。审
`origin/<target>..HEAD`（整条分支 vs target）；查到分支的开放 MR 且有 finding（或有文件审失败）
才发评论——失败或警告也发，clean 不发，结论留 review.json；没有开放 MR 就只落 review.json。

为提准，自动给引擎拼 `--background`（业务上下文）：本次提交说明 + MR 标题/描述（detach 进程
自己经 git log / forge 取，不依赖会话）。

每次运行终态还追加一行到 `.devloop/review-history.jsonl`（append-only）——review.json 只留最新一次，
这条历史用于统计运行次数 / 跟踪。

advisory：从不挡 commit。引擎没装 / LLM 没配好 → 写 `status=skipped` 退出 0，不报错。
"""
from __future__ import annotations
from domain import git_policy

import json
import logging
import sys
import tempfile
from dataclasses import asdict
from pathlib import Path
from uuid import uuid4

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

import command as cli

from domain import config

from repokit.git import state as git_state

from domain import review_engine
from domain import review_feedback  # noqa: E402
from domain.context import base, record_active_repo, store  # noqa: E402
from domain.forge import Comment, CommentAnchor, Forge, ForgeError, ForgeOutcomeUnknown, PullRequest, pr_label  # noqa: E402
from repokit import forge_client
from repokit.cli import list_pull_requests, pull_request_description
from repokit.git.remote import remote
from repokit import pull_request_identity  # noqa: E402

_SEVERITIES = ("low", "medium", "high", "critical")
_MAX_COMMENT_FINDINGS = 30   # 评论里最多列几条，避免超长 MR 评论


def _ready_label(comment: dict) -> str:
    ready_ms = comment.get("ready_ms")
    if not isinstance(ready_ms, (int, float)) or ready_ms < 0:
        return ""
    if ready_ms < 1000:
        return "ready in <1s"
    seconds = int(ready_ms / 1000 + 0.5)
    minutes, seconds = divmod(seconds, 60)
    if not minutes:
        return f"ready in {seconds}s"
    return f"ready in {minutes}m {seconds}s"


def _head_sha(repo: str) -> str:
    return git_state.get_head_sha(repo)


def _branch(repo: str) -> str:
    return git_state.get_current_branch(repo) or ""


def _write(repo: str, branch: str, **fields) -> None:
    """写 review 段。`branch` 由调用方在**启动时冻结**后一路传下来，绝不在这里现问 live 分支。

    这里曾是 `git_state.get_current_branch(repo)` 现问，注释还写着「即使 checkout 移动过也正确」
    ——**恰恰相反**：review 是 detach 起的长时任务（分钟级），期间人 / agent 很可能已经切走分支。
    现问 live 分支的后果不是「结果丢了」，是**结果落到别的分支名下**：被审分支的 review.json 永远
    停在 running（下一轮注入把它读成 stale），而当前分支凭空拿到一份别人的 findings。
    「始终跟上最新」对一个审**固定**分支的任务是错的语义——它的对象在出生那一刻就定了。"""
    store.save_segment(repo, store.branch_segment(branch, "review"), fields)


def _append_history(repo: str, started: float, **fields) -> None:
    """每次 review **终态**追加一行到 `.devloop/review-history.jsonl`（append-only，与每次覆盖的
    review.json 并存）——review.json 只留最新一次，这里攒每次运行用于统计次数 / 跟踪历史。
    best-effort：写失败不影响 review 本身。"""
    rec = {"ts": round(base.now(), 1), "secs": round(base.now() - started, 1), **fields}
    try:
        p = store.state_dir(repo) / "review-history.jsonl"
        p.parent.mkdir(parents=True, exist_ok=True)
        with open(p, "a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")
    except OSError:
        pass


def _post_inline(forge, pr, comments: list, sha: str = "") -> tuple[int, list]:
    """Publish individual comments, trying line, file, then unanchored placement.

    The frozen reviewed revision owns the anchor. Each comment remains a Verdict target;
    platforms without native replies use an explicitly targeted standalone Verdict comment.
    +spec=An unconfirmed write must not trigger another placement or summary publication.
    """
    if forge is None or pr is None:
        return 0, comments
    posted, fallback = 0, []
    for c in comments[:_MAX_COMMENT_FINDINGS]:
        path = c.get("path") or ""
        line = c.get("end_line") or c.get("start_line") or 0   # 多行 finding 锚在末行
        body = (c.get("content") or "").strip()
        alias = (c.get("alias") or "").strip()
        if not body:
            fallback.append(c)
            continue
        head_parts = ["🤖 **devloop code-review**"]
        if severity := c.get("severity"):
            head_parts.append(severity)
        if alias:
            head_parts.append(alias)
        if ready := _ready_label(c):
            head_parts.append(ready)
        head = " · ".join(head_parts)
        # ccr:fp footer——finding 的稳定指纹（path+content hash），把这条评论和 session
        # finding / 复跑重现 / 人工标注（回复 `ccr:label=<verdict>`）join 到一起；
        # 回收约定见 ccr 仓 eval/README「人工标注统一约定」。
        fp = (c.get("fingerprint") or "").strip()
        foot = f"\n\n<sub>ccr:fp={fp}</sub>" if fp else ""
        key = (c.get("symbol_id") or path).strip()
        marker = review_feedback.history_marker(key=key, msg=body, sha=sha[:9], fp=fp) if key else ""
        rendered = f"{head}\n\n{body}{foot}" + (f"\n{marker}" if marker else "")
        anchored = False
        if path:
            # None = 文件级锚点。line-level 先试行锚、退文件锚;file-level 只有文件锚这一级。
            for anchor in ((int(line), None) if line else (None,)):
                try:
                    forge.create_comment(
                        pr.number,
                        rendered,
                        anchor=CommentAnchor(path=path, revision=sha or pr.sha, side="RIGHT", line=anchor),
                    )
                    posted += 1
                    anchored = True
                    break
                except ForgeOutcomeUnknown:
                    raise
                except ForgeError:
                    continue
        if anchored:
            continue
        try:
            forge.create_comment(pr.number, rendered)
            posted += 1
        except ForgeOutcomeUnknown:
            raise
        except ForgeError:
            # Confirmed rejection can fall back to the summary; unknown writes cannot.
            fallback.append(c)
    fallback += comments[_MAX_COMMENT_FINDINGS:]
    return posted, fallback


def _finding_key(comment: dict) -> tuple:
    """Run-local identity used to join streamed and final engine output."""
    fingerprint = (comment.get("fingerprint") or "").strip()
    if fingerprint:
        return ("fingerprint", fingerprint)
    return (
        "content", comment.get("path") or "", comment.get("start_line") or 0,
        comment.get("end_line") or 0, comment.get("content") or "",
    )


def _format_comment(comments: list, failed: int, range_label: str, sha: str, models: dict | None = None,
                    cost_sec: int = 0, tool_label: str = "", inline_posted: int = 0,
                    status: str = "success", warnings: list | None = None, *, full: bool = False) -> str:
    """把引擎结果格式化成一条 MR 评论(markdown)。run_review 自主发,无 agent 参与,故在此成文;
    优先级分级是 agent 在会话里做的事,这条历史评论只如实列出引擎的原始 findings。
    `comments` 是没能成为独立 thread 的回落部分;成功发布的只计数(`inline_posted`),内容在
    各自的 review thread 里。
    回落项没有行号时(file-level finding)只渲染 path,不拼空的 `:0-0`。"""
    head = f"🤖 **devloop code-review** · `{range_label}` · `{sha[:9]}`"
    if models:  # 这次 review 实际跑过的 model（routing alias×次数，去重）——review 级身份，clean 也打
        head += " · models: " + ", ".join(f"{a}×{n}" for a, n in sorted(models.items()))
    if cost_sec:  # 引擎自报的 review 耗时（整秒）——历史评论间可比,没报(0)不打
        head += f" · cost: {cost_sec}s"
    if tool_label:  # 引擎身份,如 `ccr v0.1.0`——引擎没报 version 就不打
        head += f" · {tool_label}"
    total = len(comments) + inline_posted
    counts = review_engine.warning_counts(warnings or [])
    incomplete = status not in {"running", "success", "skipped", "completed_with_warnings"}
    if not total and not failed and not counts:
        if status == "success":
            return f"{head}\n\n✅ 无 findings(clean)。"
        if status == "skipped":
            return f"{head}\n\nReview skipped。"
    bits = []
    if status == "running":
        bits.append("评审进行中")
    if total:
        seg = f"**{total} finding(s)**"
        if inline_posted:
            seg += f"（{inline_posted} 条已作为独立 review thread 发布）"
        bits.append(seg)
    if failed:
        bits.append(f"⚠️ {failed} 个文件未能 review(LLM 超时 / token 超限等)")
    if incomplete:
        bits.append("⚠️ review 失败或未完成，不能视为 clean")
    elif counts or status == "completed_with_warnings":
        bits.append("⚠️ review 带有警告，请检查运行记录")
    if counts:
        bits.append("warnings: " + ", ".join(f"{kind}×{n}" for kind, n in counts.items()))
    lines = [head, "", " · ".join(bits), ""]
    for c in (comments if full else comments[:_MAX_COMMENT_FINDINGS]):
        loc = c.get("path", "?")
        s, e = c.get("start_line", 0), c.get("end_line", 0)
        if s or e:
            loc += f":{s}-{e}"
        alias = (c.get("alias") or "").strip()   # 多 model 池里哪个 model 出的（引擎 routing alias），便于对比
        meta = [part for part in (c.get("severity"), alias, _ready_label(c)) if part]
        tag = f" ({' · '.join(meta)})" if meta else ""
        body = (c.get("content") or "").strip()
        if not full:
            body = body.replace("\n", " ")[:300]
        fp = (c.get("fingerprint") or "").strip()
        if fp:
            tag += f" `ccr:fp={fp}`"   # 汇总列表也可 grep 到指纹（标注约定见 ccr eval/README）
        if full:
            lines.extend([f"### `{loc}`{tag}", "", body, ""])
        else:
            lines.append(f"- `{loc}`{tag} — {body}" if body else f"- `{loc}`{tag}")
        key = (c.get("symbol_id") or c.get("path") or "").strip()
        if key and body:
            lines.append(review_feedback.history_marker(key=key, msg=body, sha=sha[:9], fp=fp))
    if not full and len(comments) > _MAX_COMMENT_FINDINGS:
        lines.append(f"- … 另有 {len(comments) - _MAX_COMMENT_FINDINGS} 条,见 `.devloop/review.json`")
    return "\n".join(lines)


_BG_CAP = 1800   # background 每段上限：它会注入每个文件的 review prompt，必须压住 token


def _open_mr(repo: str, branch: str):
    """Resolve the proposal, then optionally obtain access for posting review comments.

    +spec=Optional SDK access failure never retracts a confirmed PR or its review base.
    """
    if not branch:
        return None, None
    try:
        if remote(repo) is None:
            return None, None
        rows = list_pull_requests(repo, branch=branch, state="open", target_repository=config.pull_request_target(repo))
        if len(rows) > 1:
            raise ForgeError("multiple open PRs match this branch")
        if not rows:
            return None, None
        pr = rows[0]
    except ForgeError as error:
        logging.getLogger(__name__).warning("Review PR context unavailable repo=%s error=%s", repo, error)
        return None, None
    try:
        forge = forge_client(repo)
        return (forge.for_repository(pr.target_repository) if forge else None), pr
    except ForgeError as error:
        logging.getLogger(__name__).warning("Review comment access unavailable repo=%s pr=%s error=%s", repo, pr.number, error)
        return None, pr


def _pull_request_identity(repo: str, pr) -> dict | None:
    """The complete external identity attached to a PR-bound review."""
    if pr is None:
        return None
    identity = pull_request_identity(repo, pr.number, target_repository=pr.target_repository or None)
    return identity.to_dict() if identity else None



def _biz_id(pull_request: dict | None) -> str | None:
    """把 devloop 的 PR/MR identity 投影成 CCR 不透明 biz_id；格式归 caller 所有。"""
    if not pull_request:
        return None
    source = pull_request.get("source")
    repository = pull_request.get("repository")
    number = pull_request.get("number")
    if not source or not repository or number is None:
        return None
    return f"{source}:{repository}#{number}"


def _build_background(repo: str, target: str, forge, pr, extra: str | None) -> str:
    """拼引擎的 `--background`（业务上下文，喂进每个文件的 review prompt 以提准）：
    本次提交说明（git log）+ MR 标题/描述（forge）+ 显式 `-b`。全是 detach 进程自己能拿到的，
    不依赖会话。每段 `_BG_CAP` 截断——它每文件都注，务必控长。"""
    parts = []
    if extra and extra.strip():
        parts.append(extra.strip()[:_BG_CAP])
    try:
        commits = git_state.commits(repo, f"origin/{target}", include_merges=False)
    except OSError as error:
        logging.getLogger(__name__).warning("review commit context unavailable repo=%s base=%s error=%s",
                                            repo, target, error)
        commits = []
    if commits:
        text = "\n".join(f"- {commit.subject}\n{commit.body}" for commit in commits)
        parts.append("## 本次改动的提交说明\n" + text.strip()[:_BG_CAP])
    if forge is not None and pr is not None:
        title = (pr.title or "").strip()
        try:
            desc = (pull_request_description(repo, pr.number, target_repository=pr.target_repository or None) or "").strip()
        except ForgeError:
            desc = ""
        if title or desc:
            parts.append(f"## MR：{title}\n{desc[:_BG_CAP]}".rstrip())
    return "\n\n".join(parts).strip()


def _post(forge, pr, body: str) -> str:
    """把评论发到已解析的开放 MR;返回一句状态(供 stdout / review.json)。"""
    if forge is None or pr is None:
        return "no open MR — comment skipped"
    try:
        forge.create_comment(pr.number, body)
        return f"posted to {pr_label(forge.provider, pr.number)}"
    except ForgeError as e:
        return f"MR comment failed (non-fatal): {e}"


class _ReviewSummary:
    """Reuse one ordinary comment for a run, including after an ambiguous create."""

    def __init__(self, forge: Forge, pr: PullRequest):
        self.forge = forge
        self.pr = pr
        self.marker = f"<!-- devloop:review-run={uuid4().hex} -->"
        self.comment: Comment | None = None
        self.create_unconfirmed = False

    def publish(self, body: str) -> str:
        body = f"{body}\n\n{self.marker}"
        try:
            if self.create_unconfirmed:
                self.comment = next((note for note in self.forge.list_comments(self.pr.number)
                                     if note.body.endswith(self.marker)), None)
                if self.comment is None:
                    return "MR summary creation unconfirmed"
                self.create_unconfirmed = False
            if self.comment is None:
                try:
                    self.comment = self.forge.create_comment(self.pr.number, body)
                except ForgeOutcomeUnknown:
                    self.create_unconfirmed = True
                    raise
            elif self.comment.body != body:
                self.comment = self.forge.update_comment(self.pr.number, self.comment.id, body)
        except ForgeError as error:
            logging.getLogger(__name__).warning("Review summary failed pr=%s error=%s", self.pr.number, error)
            return f"MR summary update failed: {error}"
        return f"posted to {pr_label(self.forge.provider, self.pr.number)}"


def _findings_for_history(comments: list, warnings: list) -> list:
    """Per-finding record for review-history.jsonl, tagged with its file's review
    status so analytics can distinguish complete findings from output produced by
    a file that later failed (timeout / token limit). This ledger is never fed back."""
    failed = review_engine.incomplete_files(warnings or [])
    out = []
    for c in comments:
        path = c.get("path", "")
        rec = {"symbol_id": c.get("symbol_id") or "", "path": path, "msg": (c.get("content") or "").strip()}
        if path in failed:
            rec["status"], rec["reason"] = "failed", (failed[path][:120] or "review_error")
        else:
            rec["status"] = "ok"
        out.append(rec)
    return out


def _build_comment_input(forge: Forge | None, pr: PullRequest | None) -> tuple[str | None, list[Comment]]:
    """Fetch the current PR/MR comments and materialize ccr's one-shot adapter input.

    +spec=Pass every PR comment in source order with all SDK fields; author, anchor and publisher markers never gate inclusion.
    +link=component://docs/code-review.md

    The file is deliberately outside `.devloop`: Forge comments are the durable source,
    and losing this temporary file changes no future review.
    """
    if forge is None or pr is None:
        return None, []
    try:
        comments = forge.list_comments(pr.number)
    except ForgeError as error:
        logging.getLogger(__name__).warning(
            "PR comments unavailable pr=%s error=%s", pr.number, error,
        )
        return None, []
    if not comments:
        return None, comments
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            prefix="ccr-comments-",
            suffix=".json",
            delete=False,
        ) as out:
            json.dump([asdict(comment) for comment in comments], out, ensure_ascii=False)
            logging.getLogger(__name__).info("PR comments loaded pr=%s comments=%s", pr.number, len(comments))
            return out.name, comments
    except OSError as error:
        logging.getLogger(__name__).warning(
            "PR comment input unavailable pr=%s comments=%s error=%s",
            pr.number, len(comments), error,
        )
        return None, comments


def main(argv: list[str]) -> int:
    ap = cli.ArgParser(prog="run_review.py", description="review the MR diff (ccr/ocr) → .devloop/review.json + MR comment")
    cli.add_repo_arg(ap)
    ap.add_argument("--background", "-b", default=None, help="optional business/requirement context for the review engine")
    ns = ap.parse_args(argv)
    resolved, _ = cli.resolve_repo_or_exit(ns, "run_review")
    repo = resolved.git_root
    record_active_repo(repo)
    # 审的是**哪条分支的哪个 sha**，在这里一次定死。本进程是 detach 起的、跑分钟级，期间
    # checkout 完全可能被切走——之后任何一处再问「现在是哪条分支 / HEAD 是谁」都会答出另一个
    # 对象。冻结点只有这一个，下面全程只用这两个值。
    branch, sha = _branch(repo), _head_sha(repo)
    started = base.now()
    _write(repo, branch, status="running", reviewed_sha=sha, comments=[], count=0, message="review in progress", generated_at=base.now())

    def skip(msg: str) -> int:
        _write(repo, branch, status="skipped", reviewed_sha=sha, comments=[], count=0, failed=0, message=msg, generated_at=base.now())
        _append_history(repo, started, status="skipped", sha=sha,
                        count=0, failed=0, message=msg)
        print(f"run_review: {msg} — skipped")
        return 0

    # devloop 只依赖 review_engine 协议——具体引擎（ccr / ocr / 别的）由配置选、adapter 实现。
    # `review` 误配成非 dict（如 "review": "ccr"）也不能崩——advisory 进程从不报错。
    review_cfg = config.load(repo).get("review")
    review_cfg = review_cfg if isinstance(review_cfg, dict) else {}
    tool_name = review_cfg.get("tool")
    engine = review_engine.resolve(tool_name)
    if not engine.available():
        return skip(f"{engine.name} CLI not installed ({engine.install_hint()})")
    if not engine.configured(repo):
        return skip(f"{engine.name} LLM not configured — run `{engine.name} config set llm.*`")

    forge, pr = _open_mr(repo, branch)                              # 冻结的 branch：别把 A 的 findings 发到 B 的 PR
    target = pr.target_branch if pr is not None and pr.target_branch else git_policy.local_default_target(repo)
    range_label = f"origin/{target}..HEAD"
    background = _build_background(repo, target, forge, pr, ns.background)
    pull_request = _pull_request_identity(repo, pr)
    history_path, prior_comments = (
        _build_comment_input(forge, pr) if engine.name == "ccr" else (None, [])
    )  # current Forge comments → one-shot ccr --history

    suppressed = review_feedback.suppress_delivery_fingerprints(prior_comments)
    comments: list[dict] = []
    publish_comments: list[dict] = []
    fallback: list[dict] = []
    delivery_warnings: list[dict] = []
    seen: set[tuple] = set()
    inline_posted = 0
    inline_attempts = 0
    configured_threshold = review_cfg.get("route_severity_below", "medium")
    base_threshold = _SEVERITIES.index(configured_threshold) if configured_threshold in _SEVERITIES else -1
    route_threshold = base_threshold if engine.name == "ccr" else -1
    summary = _ReviewSummary(forge, pr) if route_threshold >= 0 and forge is not None and pr is not None else None

    def accept_stats(files: int, lines: int) -> None:
        nonlocal route_threshold
        if route_threshold >= 0:
            route_threshold = min(base_threshold + (files >= 20 or lines >= 800), len(_SEVERITIES) - 1)
            logging.getLogger(__name__).info(
                "Review routing files=%d changed_lines=%d threshold=%s", files, lines, _SEVERITIES[route_threshold],
            )

    def accept_finding(comment: dict) -> None:
        """Persist and publish one ready Finding without waiting for the run summary."""
        nonlocal inline_posted, inline_attempts
        key = _finding_key(comment)
        if key in seen:
            return
        seen.add(key)
        comments.append(comment)

        fp = (comment.get("fingerprint") or "").strip()
        if not fp or fp not in suppressed:
            publish_comments.append(comment)
            severity = comment.get("severity")
            routed = severity in _SEVERITIES[:route_threshold + 1]
            if routed:
                fallback.append(comment)
                if summary is not None:
                    summary.publish(_format_comment(
                        fallback, 0, range_label, sha, inline_posted=inline_posted, status="running", full=True,
                    ))
            elif route_threshold >= 0 or inline_attempts < _MAX_COMMENT_FINDINGS:
                inline_attempts += 1
                try:
                    posted, unanchored = _post_inline(forge, pr, [comment], sha)
                    inline_posted += posted
                    fallback.extend(unanchored)
                except ForgeOutcomeUnknown as error:
                    message = f"Finding publication unconfirmed; read PR comments before retrying: {error}"
                    delivery_warnings.append({
                        "type": "comment_publish_unknown", "file": comment.get("path", ""),
                        "message": message,
                    })
                    logging.getLogger(__name__).warning(
                        "Review comment publication unconfirmed pr=%s fingerprint=%s error=%s",
                        pr.number, fp, error,
                    )
            else:
                fallback.append(comment)

        # review.json is also a live surface: a long review no longer looks
        # empty merely because its final summary has not arrived yet.
        _write(
            repo, branch, status="running", reviewed_sha=sha,
            comments=comments, count=len(comments), inline_posted=inline_posted,
            reviewed_range=range_label, pull_request=pull_request,
            message="review in progress", generated_at=base.now(),
        )

    # to_ref 传**冻结的 sha**，不是字面量 "HEAD"：ccr 在它自己启动那一刻才解析 HEAD，checkout
    # 若已切走，它审的就是另一条分支——而我们早已把 reviewed_sha 记成上面那个 sha，记录就成了谎。
    # 传 sha 之后「记录说审了什么」与「实际审了什么」由构造保证一致。
    try:
        result = engine.review(
            repo, f"origin/{target}", sha, background, history_path,
            biz_id=_biz_id(pull_request),
            on_finding=accept_finding,
            on_stats=accept_stats,
        )
    finally:
        if history_path:
            Path(history_path).unlink(missing_ok=True)
    if not result.ok:
        result.status = "error"
        result.message = result.error or result.message

    # Batch engines arrive here with no callback events; CCR's final event
    # repeats streamed findings. The run-local key keeps both paths exact-once.
    for comment in result.comments:
        accept_finding(comment)
    result.warnings.extend(delivery_warnings)
    if delivery_warnings and result.status == "success":
        result.status = "completed_with_warnings"
    tool_label = f"{engine.name} {result.tool_version}" if result.tool_version else ""
    deduped = len(comments) - len(publish_comments)
    counts = review_engine.warning_counts(result.warnings)
    if (not publish_comments and not result.failed and not counts
            and result.status in {"success", "skipped"}):
        # clean（无 finding 且全部文件审完）不发 MR 评论——往在途 MR 反复 push 会攒出一串
        # 无信息量的 "✅ clean" 刷屏；clean 结论已在 review.json（下一轮注入 Review: clean）。
        # 无文件归属的失败、未知警告和进程错误也要留痕，不能只检查 failed。
        posted = (
            f"{deduped} existing finding(s) unchanged — MR comment skipped"
            if deduped else ("review skipped — MR comment skipped" if result.status == "skipped"
                             else "clean — MR comment skipped")
        )
    else:
        body = _format_comment(fallback, result.failed, range_label, sha, result.models,
                               result.cost_sec, tool_label, inline_posted,
                               status=result.status, warnings=result.warnings, full=route_threshold >= 0)
        posted = summary.publish(body) if summary is not None else _post(forge, pr, body)
    _write(repo, branch, status=result.status, reviewed_sha=sha, comments=comments,
           count=len(comments), failed=result.failed, warnings=result.warnings, warning_counts=counts, message=result.message,
           cost_sec=result.cost_sec, tool_version=result.tool_version, session_id=result.session_id,
           inline_posted=inline_posted,
           deduped=deduped,
           reviewed_range=range_label, mr_comment=posted, pull_request=pull_request,
           generated_at=base.now())
    _append_history(repo, started, status=result.status, sha=sha,
                    pull_request=pull_request,
                    count=len(comments), failed=result.failed,
                    session_id=result.session_id, warning_counts=counts, message=result.message,
                    findings=_findings_for_history(comments, result.warnings),
                    range=range_label, posted=posted)
    print(f"run_review: {result.status} · {len(comments)} comment(s), {result.failed} file(s) failed on {range_label}"
          + (f" · {posted}" if posted else "") + " → .devloop/review.json")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
