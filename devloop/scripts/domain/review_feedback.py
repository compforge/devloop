"""Review feedback — Verdict joins and delivery fingerprints.

A standalone finding targets its Comment ID; a summary entry also targets its fingerprint.
Verdict comments record this identity alongside `ccr:label`. This relationship lives on the Forge and survives Home cleanup.
Older Verdicts without a target marker use the platform's `reply_to_id`; grouped replies
cannot recover an exact historical target beyond the parent the Forge reports.

Pure over a `list[Comment]` — the caller does the fetching. That keeps the forge round-trip at
the presentation or review workflow boundary and makes this testable without HTTP.

All PR comments are passed to CCR by the review workflow without this module filtering them.
"""
from __future__ import annotations

import base64
import hashlib
import json
import re
from dataclasses import dataclass
from typing import Literal, cast

from domain.forge import Comment, CommentResolution

# Body conventions written by run_review (`ccr:fp=`) and the review skill (`ccr:label=`).
# Kept as loose scans, not anchored matches: both footers are embedded in prose/markdown
# (`<sub>ccr:fp=abc</sub>`, "ccr:label=wrong — 反证是 …").
_FP_RE = re.compile(r"ccr:fp=([A-Za-z0-9_-]+)")
_LABEL_RE = re.compile(r"ccr:label=([A-Za-z]+)")
_TARGET_RE = re.compile(r"<!--\s*ccr:target=([A-Za-z0-9_-]+)\s*-->")
_ITEM_RE = re.compile(r"<!--\s*ccr:item=([A-Za-z0-9_-]+)\s*-->")
_SUMMARY_HEADER = "🤖 **devloop code-review** · `"
# Both the streamed (heading) and compact (bullet) layouts of run_review._format_comment.
_SUMMARY_ENTRY = re.compile(
    r"^(?:###|-) `(?P<location>[^`\n]+)`(?: \([^\n]*\))? `ccr:fp=(?P<fp>[A-Za-z0-9_-]+)`"
    r"(?: — (?P<compact>[^\n]*))?$", re.MULTILINE,
)
_HISTORY_RE = re.compile(r"<!--\s*ccr:history=([A-Za-z0-9_-]+)\s*-->")

Verdict = Literal["important", "minor", "debatable", "wrong", "repeat"]

# The durable Verdict vocabulary. `ccr:label=` is only its Forge wire encoding; callers should
# use `verdict_reply()` rather than formatting the protocol themselves.
VERDICTS: tuple[Verdict, ...] = ("important", "minor", "debatable", "wrong", "repeat")
CONFIRMED_VERDICTS = frozenset({"important", "minor"})


@dataclass
class Finding:
    """A published finding comment joined with its verdict reply (if any)."""
    fp: str
    comment: Comment
    verdict: Verdict | None = None
    summary_location: str | None = None
    summary_text: str = ""

    @property
    def pending(self) -> bool:
        return self.verdict is None


def parse_verdict(body: str) -> Verdict | None:
    """Parse the Verdict encoded in a reply; ordinary and malformed replies have none."""
    match = _LABEL_RE.search(body or "")
    if not match or match.group(1) not in VERDICTS:
        return None
    return cast(Verdict, match.group(1))


def verdict_reply(verdict: Verdict, reason: str, *, target_id: str, item_fp: str | None = None) -> str:
    """Encode a Verdict for the Forge transport after validating its required rationale."""
    reason = reason.strip()
    if verdict not in VERDICTS:
        raise ValueError(f"unknown review verdict: {verdict}")
    if not reason:
        raise ValueError("a review verdict requires a reason")
    if not target_id:
        raise ValueError("a review verdict requires a target Comment ID")
    encoded = base64.urlsafe_b64encode(target_id.encode()).decode().rstrip("=")
    body = f"ccr:label={verdict} — {reason}\n<!-- ccr:target={encoded} -->"
    if item_fp is not None:
        if not re.fullmatch(r"[A-Za-z0-9_-]+", item_fp):
            raise ValueError("invalid summary finding fingerprint")
        body += f"\n<!-- ccr:item={item_fp} -->"
    return body


def _verdicts(comments: list[Comment]) -> dict[tuple[str, str | None], Verdict]:
    """Join exact targets, falling back to structural parents for legacy Verdicts.

    +spec=An explicit Verdict target wins over a grouped reply's structural parent.
    +link=component://docs/code-review.md
    """
    ids = {comment.id for comment in comments}
    result: dict[tuple[str, str | None], Verdict] = {}
    for comment in comments:
        verdict = parse_verdict(comment.body)
        if verdict is None:
            continue
        target = comment.reply_to_id
        if "ccr:target=" in comment.body:
            markers = _TARGET_RE.findall(comment.body)
            if len(markers) != 1:
                continue
            try:
                target = base64.urlsafe_b64decode(markers[0] + "=" * (-len(markers[0]) % 4)).decode()
            except (ValueError, UnicodeDecodeError):
                continue
        item_fp = None
        if "ccr:item=" in comment.body:
            items = _ITEM_RE.findall(comment.body)
            if len(items) != 1 or "ccr:target=" not in comment.body:
                continue
            item_fp = items[0]
        if target in ids and target != comment.id:
            result.setdefault((target, item_fp), verdict)
    return result


def history_marker(*, key: str, msg: str, sha: str = "", fp: str = "") -> str:
    """Encode one finding as forge-resident machine metadata.

    The visible body remains the human review comment. This hidden marker preserves the
    exact unit key and untruncated message even when a provider loses symbol metadata or a
    finding has to fall back into a summary note.
    """
    payload = json.dumps(
        {"key": key, "msg": msg, "sha": sha, "fp": fp},
        ensure_ascii=False,
        separators=(",", ":"),
    ).encode()
    return "<!-- ccr:history=" + base64.urlsafe_b64encode(payload).decode().rstrip("=") + " -->"


def _decode_history_marker(raw: str) -> dict | None:
    try:
        padded = raw + "=" * (-len(raw) % 4)
        value = json.loads(base64.urlsafe_b64decode(padded).decode())
    except (ValueError, UnicodeDecodeError, json.JSONDecodeError):
        return None
    if not isinstance(value, dict) or not value.get("key") or not value.get("msg"):
        return None
    return value


def suppress_delivery_fingerprints(comments: list[Comment]) -> set[str]:
    """Fingerprints whose existing Forge comment should not be delivered again.

    Unresolved/unsupported comments already give the finding a durable place on the MR.
    A `wrong` or `repeat` verdict also suppresses the same stable finding after resolution.
    Another resolved comment may be delivered again if the issue genuinely reappears later.
    """
    suppressed = set()
    verdicts = _verdicts(comments)
    for comment in comments:
        if not (comment.body or "").startswith("🤖 **devloop code-review**"):
            continue
        fps = {
            str(value.get("fp"))
            for raw in _HISTORY_RE.findall(comment.body or "")
            if (value := _decode_history_marker(raw)) is not None and value.get("fp")
        }
        fps.update(_FP_RE.findall(comment.body or ""))
        if comment.resolution == CommentResolution.RESOLVED:
            summary = comment.body.startswith(_SUMMARY_HEADER)
            fps = {fp for fp in fps if verdicts.get((comment.id, fp if summary else None)) in {"wrong", "repeat"}}
        suppressed.update(fps)
    return suppressed


def findings(comments: list[Comment]) -> list[Finding]:
    """+spec=Summary entries share a Forge comment; only their exact fingerprint receives a Verdict."""
    found = []
    verdicts = _verdicts(comments)
    for c in comments:
        if c.body.startswith(_SUMMARY_HEADER):
            seen = set()
            entries = list(_SUMMARY_ENTRY.finditer(c.body))
            for index, entry in enumerate(entries):
                fp = entry["fp"]
                if fp in seen:
                    continue
                seen.add(fp)
                end = entries[index + 1].start() if index + 1 < len(entries) else len(c.body)
                text = entry["compact"] or c.body[entry.end():end].partition("<!-- ccr:history=")[0].strip()
                found.append(Finding(fp, c, verdicts.get((c.id, fp)), entry["location"], text))
            continue
        if not c.anchor and not re.search(r"<sub>ccr:fp=[A-Za-z0-9_-]+</sub>", c.body):
            continue
        m = _FP_RE.search(c.body or "")
        if m:
            found.append(Finding(m.group(1), c, verdicts.get((c.id, None))))
    return found


def pending(comments: list[Comment]) -> list[Finding]:
    """Published findings still awaiting a verdict — the nudge's source of truth."""
    return [f for f in findings(comments) if f.pending]


def pending_key(found: list[Finding]) -> str:
    """Identity of a pending SET, for Board event delivery decay.

    Hashes each finding's stable fp PLUS its published comment id. The fp identifies the issue,
    while the id identifies this review round's occurrence: if the same issue is published again
    after an earlier round was labeled, it is new work and must reopen the nudge. Sorted so comment
    order (two forge surfaces, interleaved by time) can't churn the key and reset the decay.
    """
    identities = sorted(f"{f.fp}:{f.comment.id}" for f in found)
    return hashlib.sha256("\n".join(identities).encode()).hexdigest()[:12] if identities else ""
