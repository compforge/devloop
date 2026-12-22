# 按需运行 code review

提交、推送、创建或更新 PR/MR 都不会启动 review。用户或项目明确要求评审时，按要求执行。
其他场景由 AI 结合变更风险决定是否需要引擎，例如权限边界变更或数据迁移。
[review skill](../skills/review/SKILL.md) 提供命令和 findings 处理流程。

运行前核对 checkout 的完整 HEAD 与目标版本，再看 `review.py status`。同一版本正在评审时避免重复启动，
已完成且覆盖充分的结果可复用。`review.py run` 同步执行，`--background` 用于补充需求背景。
它评审 `origin/<target>..HEAD` 的完整分支改动。分支有开放 PR/MR 时，运行中就可能发布评论，
因此应在启动前确认评论权限。无开放 PR/MR 时只保存本地结果。

## 结果交付

- **分支结果**：`run_review.py` 更新 `.devloop/branches/<branch>/review.json`，供状态查询和 Board 投递。
- **Board 投递**：review 事件与分支绑定。已消费的结果不会因切换分支或压缩会话而重新投递，详见 [Board](./board.md)。
- **findings 优先锚点,汇总 note 兜底**:每条 finding 先尝试发成 diff 锚点评论
  （`forge.create_comment(..., anchor=...)`,GitLab positioned discussion / GitHub review
  comment）——锚点换来
  forge **原生的 outdated 生命周期**:下一轮 AI 修完再 push,改到的行上的旧 finding 被 forge
  自动折叠成 outdated,不像普通 note 永远悬着（GitLab 项目开 `resolve_outdated_diff_discussions`
  还能 push 时自动 resolve）。汇总评论承载 review 级身份（models / cost / 引擎版本）与历史
  对比,但只在有 finding、警告或评审失败/未完成时才发——clean 不发评论(结论留 review.json / 下轮注入),
  避免往在途 MR 反复 push 时攒出一串无信息量的 clean 刷屏。
- **finding 有 line-level 和 file-level 两级**:带行号的是 line-level（"这行漏判空"）,不带的
  是 file-level（"这文件缺测试"）——后者不是信息缺失,本来就没有哪一行可指,直接锚文件。
  line-level 锚不上时（最常见:context 行 finding,行不在当前 diff 里）先退一级到文件锚,
  两级都锚不上再尝试无锚 Comment，仍不支持才进汇总。独立 thread 可跟随代码位置单独处理；汇总里的每项通过汇总 Comment ID 和 fingerprint 单独打标。
- **单条 finding 展示自己的 ready time**：CCR Session JSONL 是时间事实源；devloop 按
  `hypothesis_id` / `origin_unit` 连接 Finding 与其 Unit ready point，在独立 thread 上展示
  `ready in …`。它表示该 Unit 从形成完毕到 Finding 可交付的端到端 latency，不把并发 Execution
  duration 相加；汇总 header 的 `cost` 仍表示整次 review 的总耗时。
- **Finding/Verdict 关系锚在 Forge 上，不落本地**：独立 finding 带 `ccr:fp` footer，Verdict
  带 `ccr:label` 和明确的目标 Comment ID。`scripts/domain/review_feedback.py` 从平铺 Comment
  还原关联，规则见 [PR Comment 关联](#pr-comment-关联)。待判定数由远端评论派生，不使用
  review.json 的 finding 数；后者表示本轮产生的问题数。

## 显式运行流程

```
review.py run → run_review.main → 冻结 (branch, sha)，写 status=running
   → 自动拼 --background（业务上下文）：本次提交说明（git log）+ MR 标题/描述（forge）
   → 经 forge.list_comments 拉当前 PR/MR 全部 comments，临时序列化为输入
   → CCR review --from origin/<target> --to <冻结的 sha> --background <ctx> --format jsonl [--history <feed>]
     （CCR 额外接收 `--biz-id <forge>:<repository>#<number>`，只用于 session 关联与观测）
   → 每收到一个通过 Trial 的 finding：增量写分支 review.json；若分支有开放 MR，按 severity 发布
     → 高于阈值：line-level 行锚 →（失败）文件锚；file-level 直接文件锚
     →（锚点失败）无锚 Comment →（仍失败）回落汇总评论（forge.create_comment）
     → 等于或低于阈值：创建或更新本轮普通汇总评论
   → run_finished：用最终 summary/warnings 收口 review.json 和汇总评论
Board 读取分支 review.json，按当前会话投递 Review 事件
```

CCR 的 finding 按 `review.route_severity_below` 分流，默认 `medium`。发布器收到 `review_stats`（也接受旧版 `review_scope`）后，若选中的 diff 达到 20 个文件或增删 800 行，就将阈值上调一级，最高为 `critical`。`off` 关闭分流。高于有效阈值的 finding 即时尝试行内发布，其余即时添加到本轮同一条普通评论。汇总条目展示原始 severity 和 `ccr:fp`，评审结束时在同一评论补上总耗时、模型和 warnings。新的 review run 各自拥有一条汇总，既有 finding 仍按 Forge 历史指纹去重。

CCR 的 stdout JSONL 是调用方交付协议；Session JSONL 仍只是 CCR 内部可观测性事实源。devloop 不 tail
Session 猜测哪些中间结论可发布。`finding` 事件已经完成 Trial、定位和持久化，因此可以立即发布；若整轮
随后超时，已发布 finding 与 review.json 中的增量结果仍保留。OCR 没有流式协议时继续走原有批量适配。

Finding 判定与处理（异步、人/agent 触发，见 `skills/review`）：
```
review_details → forge.list_comments(n) → review_feedback.pending → 查询时构造的 review 视图
下一轮注入：`Review findings: N 条待判定`
agent：review findings <n> --pending → 逐条对照真实 diff 求证 → review label <n> <id> <verdict>
      → 真问题修复、验证并发布 / 误报附反证 → review resolve <n> <id> [--fixed]
后续集中采集：查 API join「ccr:fp 的 finding comment ← ccr:label 的回复」→ ground truth
```

**Verdict 与 Handling 是两件事**：Verdict 判断 Finding 是否成立及其严重度，不受当前
是否已修复影响；Handling 记录代码上如何处理。`review label` 只写 Verdict，不 resolve
thread；`review resolve` 是独立动作，`important` / `minor` 只有在修复已发布后才接受
`--fixed`。这样“真问题已判定但尚未修复”不会被误关闭，merge readiness 仍可根据未解决
discussion 独立反映处理进度。

**给引擎喂上下文以提准**（`--background`，注入到每个文件的 review prompt）：run_review 自动从
本次提交说明 + MR 标题/描述拼出。每段有上限
（`_BG_CAP`），因为它每文件都注、要控 token。AGENTS.md / 受影响 spec 等更多上下文是后续增量
（往同一个 background 里加）。

**连续 review 共享全部 PR comments**：PR/MR comments 是唯一持久事实源。devloop 每次经
`forge.list_comments(pr.number)` 拉取全部评论，用 RepoKit Python `Comment` dataclass 的字段直接序列化
为 JSON 数组，作为 CCR `--history` 输入，review 进程结束即删除临时文件。正文、作者、PR 编号、
公开 ID、`reply_to_id`、时间、URL、anchor 和 resolution 原样保留；不按作者、review 类型、
文件位置或 publisher marker 筛选，也不按 fingerprint 合并评论。
CCR 将这份 PR 级材料提供给 R1 和 R2，判断相关性、讨论内容及 novelty；无锚点的总评和嵌套回复同样可见。
平台 resolution 不代表认可或修复证明。读取评论或生成输入失败记录带 PR 身份的 warning，沿用现有降级行为。
尚未创建 PR/MR 时没有跨次评论输入；`.devloop/review-history.jsonl` 只保存运行历史，不恢复评论事实。

Verdict 关联和发布端 fingerprint 去重仍由 devloop 拥有，只处理自身 finding 的协议。
发布时跳过已有未解决评论与已标 `wrong` / `repeat` 的同一 finding；已解决且不属于这两类的问题
若重新出现，允许重新发布。这些规则不影响 CCR 能看到哪些 PR comments。

实现入口为 `scripts/review.py`。`scripts/run_review.py` 调用引擎并负责结果写入和评论发布，
`scripts/domain/review_engine.py` 定义 `ReviewEngine`、`ReviewResult` 与各引擎 adapter，
`scripts/domain/review_feedback.py` 负责关联 Finding 和 Verdict 及发布端去重。

## 审的是谁：启动时冻结，不在写盘时现问

评审期间 checkout 可能切走。启动时冻结分支和 SHA，将同一身份用于评审、结果存储和发布。

| 用处 | 用冻结值的原因 |
|---|---|
| `review.json` 落哪个 branch 段 | 现问 live 分支 → 结果落到**别人**名下：被审分支永远停在 `running`（注入读成 stale），当前分支凭空拿到一份别人的 findings |
| 引擎的 `--to` | 传字面量 `HEAD` → 引擎在**它自己**启动那刻才解析，审的是切换后的分支，而 `reviewed_sha` 记的是启动时的 → **记录撒谎** |
| `_open_mr` 找哪条 MR | 现问 → 可能把 A 的 findings 发到 B 的 PR 上 |

## 引擎配置

**切引擎**：默认 `ccr`，切回 ocr 在 `~/.devloop/config.json` 加 `"review": {"tool": "ocr"}`。
devloop 只依赖 **review tool 协议**（`scripts/domain/review_engine.py` 的 `ReviewEngine`：`available()` /
`configured()` / `review() → ReviewResult`）——ocr/ccr 各自独立 adapter（`CcrEngine` / `OcrEngine`，
**刻意不共享基类、接受重复**，好让它们自由演进）。**接一个非 ocr 系列的引擎 = 加个 adapter 实现协议，`run_review` 一行不动**。
引擎需自备 LLM（保留各自 key/endpoint，devloop 不接管）。未装引擎或未配 LLM → run_review 写
`status=skipped` 退出，**不报错、不挡任何东西**。

## `.devloop/branches/<branch>/review.json`

run_review 独占写入。`comments` 是引擎的原始评论（无优先级——分级是 agent 在 Execute 轮
做的）：

```jsonc
{
  "status": "running | success | completed_with_warnings | completed_with_errors | failed | skipped | error",
  "reviewed_sha": "…",
  "comments": [ { "path", "content", "start_line", "end_line", "ready_ms?", "suggestion_code?", "existing_code?", "thinking?" } ],
  "count": 3,
  "failed": 0,            // 已知未完成文件路径的去重数；不是 warning 条数或完整的失败 Unit 数
  "warnings": [ … ],      // 引擎原始 warnings（文件和阶段原因），供诊断
  "warning_counts": { … }, // 按 warning type 计数；review-history 同步保存
  "message": "…",         // 引擎的整体消息（如 "No comments generated. Looks good to me."）
  "session_id": "…",      // 引擎运行轨迹 identity；CCR 提供，其他引擎可为空
  "reviewed_range": "…",  // 审查范围："origin/<target>..HEAD"
  "mr_comment": "…",      // 发评论到 MR 的结果（"posted to MR !N" / "no open MR…" / 失败原因）
  "pull_request": {       // 找到开放 PR/MR 时的稳定外部 identity；否则为 null
    "source": "gitlab.example.com",
    "repository": "group/project",
    "number": 146
  },
  "generated_at": 1.0
}
```

## `.devloop/review-history.jsonl`（运行历史）

review.json 每次覆盖、只留最新一次；要统计"今天跑了几次 / 跟踪历史"需要 append-only 的痕迹。
故每次 review **终态**（success / skipped / error）再追加一行到 `.devloop/review-history.jsonl`：

```jsonc
{"ts": 1719300000.0, "secs": 42.0, "status": "success", "sha": "584d717", "pull_request": {"source": "gitlab.example.com", "repository": "group/project", "number": 146}, "count": 3, "failed": 0, "range": "origin/main..HEAD", "posted": "posted to MR !146"}
```

`pull_request` 是 review→fix→re-review 以及外部消费者关联 PR/MR 的 key；`source` 与
Repository 的 Forge host 一致，`repository` 是 origin 上的完整仓库路径。没有开放 PR/MR 的本地
review 不带该 identity。`ts` + `secs` 支持按天计数与时长统计；per-repo，跨仓聚合即遍历各
repo 此文件。`.devloop` 已 gitignore，不会被提交。

同一份外部 identity 还会投影成 CCR 的 opaque `biz_id`，写进 CCR session JSONL 并显示在
viewer 中，方便从 PR/MR 定位一次 review 的 prompt、耗时与工具轨迹。其格式由 devloop 定义；
CCR 不解析它，也不会把它注入模型上下文或改变 review 行为。

该 JSONL 只用于统计 / audit，不参与下一轮 review；删掉它不会改变行为。跨 revision 的
history 始终从 Forge comments 重新派生。

### CCR 错误兼容契约

CCR v1.13.56 的以下 warning 都表示评审未完成，adapter 将其归一为
`completed_with_errors`（保留原始 `failed` / `error` 终态），覆盖 CCR 同时输出 LGTM 的旧行为：

| warning type | 含义 |
|---|---|
| `unit_incomplete` / `unit_error` | Unit 超时、轮次耗尽、模型或工具执行异常、panic |
| `hypothesis_review_error` / `hypothesis_review_incomplete` | Hypothesis 复核执行失败或未完成 |
| `hypothesis_review_unavailable` / `hypothesis_unassessed` | 缺少复核配置或未获得 assessment |
| `scan_subtask_error` / `subtask_error` | 扫描失败 / 旧版文件失败 |
| `token_budget_reached` / `token_threshold_exceeded` | 扫描总预算耗尽或文件 prompt 超限，部分内容未审 |

`failed` 仅统计这些 warning 中非空 `file` 的去重路径；同一文件的
`unit_incomplete` + `unit_error` 只计一次。无文件归属的阶段错误不虚构失败文件数，
由状态和 `warning_counts` 呈现；跨文件 Unit 和预算中断也不推断未知受影响路径。
流式 warning 与最终汇总重复的记录只保留一次。已产出 finding 的已知失败文件在
history 中标记 `failed`，不抹去已接受的 finding。

进程超时、非正常退出或缺少 `run_finished` 时保留已有 finding、warning 和 session ID。
无 finding 时记录 `error`，已有 finding 时记录 `completed_with_errors`。
未知终态按 `error` 处理；未知 warning 保留类型及计数并显示警告。

只有无失败、无警告的 `success` 才能显示 clean；正常 `skipped` 单独记录跳过。
失败、未完成或警告状态即使 `failed=0`、finding 为零或全部去重，仍发布 MR 汇总；
汇总包含状态及 warning 类型计数，原始诊断保留在本地 `review.json`，不直接发布原始错误文本。
Board 与 `review status` 同步呈现异常；历史记录保存状态、计数、message 和 session ID。

回归 Case 位于 `scripts/tests/test_review.py`：覆盖 Unit 双 warning 去重、全部已知类型、阶段错误无文件、
未知 warning/状态、超时及缺失终态保留部分结果、零 finding 仍报告异常、正常 clean 不发评论。

## 结果回流（下一轮）：agent 怎么做

[Board](./board.md) 读取当前分支的 review 结果。结果仅供参考，不打断正在进行的工作。

- `Review: running …` → review 还在跑，避免重复启动。
- `Review: stale …` → 分支记录停在 `running` 超过 30 分钟。确认原进程是否仍在运行，已中断且仍需要评审时显式执行 `review.py run`。
- `Review: clean (no findings) …` → 无 findings、无失败，无需动作。
- `Review: … N file(s) failed …`、`review errored`、`review incomplete` 或 `review warnings` → 引擎有文件或阶段未完成，或返回警告（LLM 超时 / token
  超限等）。告知用户「review 未完整覆盖」，要细节读取该分支的 `review.json` 的 `warnings`；可
  重跑或缩小范围。**不是 clean**——别当没问题。
- `Review: N finding(s) …` → 值得通报时，读取该分支的 `review.json`，对照真实 diff / 代码求证后
  使用同一套 Verdict 词表：`important` / `minor` / `debatable` / `wrong` / `repeat`。
  本地结果与 Forge Finding 的交付 surface 不同，但不应再建一套 High/Medium/Low 真相分类。
  简明通报成立的 `important` / `minor` 与必要的 `debatable`，再把控制权交还；仅当用户
  明确要“review 并修”或“处理 findings”才修改代码。Review 从不代替人 merge。

Board 不重复投递未变化的 review 事件。`status=skipped` 不进入提示，可用 `review.py status` 查看原因。

## 规则积累（让 review 不靠运气）

引擎按 `--rule` > 项目级 > 全局 > 内置解析规则；**路径随引擎**：`ccr` 读 `<repo>/.casecodereview/rule.json`
（全局 `~/.casecodereview/rule.json`），`ocr` 读 `<repo>/.opencodereview/rule.json`。把本项目稳定的业务约定
（超时 / 连接池、SQL 可移植、分层、易错点）写进项目级 `rule.json`——它之于 review 就像 AGENTS.md
之于进项目的人。模板（schema 通用，按引擎放对应路径）见
[`config/opencodereview.rule.example.json`](../config/opencodereview.rule.example.json)。

## PR Comment 关联

Review 使用 RepoKit 平铺的 Comment CRUD，公开 Comment ID 同时用于读取、回复和 resolution；
平台 thread/discussion 句柄归 Forge adapter。独立 finding 通过 `ccr:fp` 的 subscript footer
识别；汇总里的条目按发布时的标题或列表行提取 fingerprint。锚点引用本轮冻结的 reviewed revision。

Verdict 评论保留 `ccr:label`，并以 `<!-- ccr:target=<base64url Comment ID> -->` 明确目标。汇总项的 Verdict 另带 `<!-- ccr:item=<fingerprint> -->`，只作用于该条目。
该关联优先于 `reply_to_id`，因为平台可能只保留所属会话的根评论。旧 Verdict 没有 target
时使用 Forge 返回的结构父 ID；无效或已删除的显式目标不会回落到另一个评论。
原生 reply 不受支持时，使用携带相同 target 的独立 PR comment。所有关联都能从远端重建，
Home 清理不应丢失打标。resolution 只表达平台状态。汇总项打标后共享评论保持打开。
