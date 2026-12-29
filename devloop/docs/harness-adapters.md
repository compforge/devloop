# Harness adapter

devloop 的共享运行时使用 TypeScript。Claude Code、Codex、TRAE CLI、DeepSeek Harness、OpenCode V2 与 Antigravity CLI 只在事件输入和输出协议上分化，领域模型与规则不随 CLI 复制。

## Core 与操作入口

Plugin adapter 注册宿主操作，把本次调用转换为 core 的概念，再将决策或上下文返回给宿主。
各宿主通过 [core.ts](../core.ts) 调用同一套 API，npm 使用 `@compforge/devloop/core`。

| 操作 | Plugin adapter 提供 | Core API 与行为 |
|---|---|---|
| 打开会话 | `CodingSession` 中的身份、位置和 writer PID 语义 | `initializeBoard` 刷新工作区并返回 Board 和可观察路径 |
| 读取上下文 | 宿主保存历史的方式、当前目录和触发时机 | `BoardRuntime.forSession(session)` 按显式身份定位 Board，`text()` 读取完整视图，`deliverPrompt()` 投递增量，`afterCompact()` 恢复上下文 |
| 工具准入 | 原生工具名与参数转换成 `ToolCall`，包含会话身份、调用 ID 和 `Change` | `beginTool` 记录开始，调用 `evaluateChange` 得到 `Decision` |
| 工具结束 | 解析宿主返回值或失败事件，仍在后台运行的调用仅保留开始记录 | `finishTool` 记录成功或失败，成功后刷新相关 checkout 状态 |
| 释放资源 | 区分空闲与会话关闭 | `releaseSessionOwners` 释放 writer，`endSession` 还会清理 Board 和活动仓库绑定 |

一次工具操作只在入口解释宿主字段。以 shell 为例，adapter 确定命令与有效执行目录，
core 的 `commandTargets` 解析 `cd`、`git -C` 等作用域并生成目标。新宿主也可以直接提交
类型化目标。准入、记账和 checkout 跟踪共用同一个 `Change`。进程 hook 的前后回调各自从输入重建调用。

Shell 投影用 unbash 解析 Bash AST，不执行命令或读取宿主环境来展开变量。子 Shell、管道和命令替换继承当前目录，各自的 `cd` 不改变外层目录。重定向目标的静态判断与准入策略分开，见 [checkout 占有](../CONCEPTS.md#owner--guest-sessioncheckout-占有)。Claude、Codex 和 TRAE 的进程 hook 通过 `PreToolUse` 的 `hookSpecificOutput.additionalContext` 传递警告，保留宿主的权限决定。其他 Shell 方言和运行时生成的脚本只能尽力识别。

包根的 `BoardRuntime.resolve` 保留旧版 shell 身份回退，core 不从环境推断会话。包根保留 `projectTool`、`evaluateTool`、`deniedReason` 供已有调用方使用。

## 稳定边界

- `domain/`：Workspace、Repo、Component、Board、session/state 与 forge 中立模型。
- `hooks/core/`、`hooks/rules/`：命令与补丁解析、策略上下文、规则评估、工具和会话生命周期。
- `adapters/<cli>/`：各 CLI 的操作入口。`adapters/tools.ts` 负责工具字段转换，`adapters/process-hooks.ts`、`adapters/hook-payload.ts` 处理共享进程协议。构建产物 `dist/adapters/` 镜像源码目录，不手工维护。
- `adapters/claude/index.ts`、`adapters/codex/index.ts`、`adapters/trae/index.ts`：stdin/stdout hook dialect。TRAE 复用 Claude 风格的 payload/输出协议，只保留独立 harness 身份。
- `hooks/hooks.codex.json`：Codex 与 TRAE 共用的进程 hook manifest。TRAE 固定优先发现 `.codex-plugin/plugin.json`（0.222 实测 `.trae-plugin/`、`.claude-plugin/` 不优先），并在执行前把命令里的 `__PLUGIN_DIR__` 替换为绝对 hooks 目录；命令把它作为 `DEVLOOP_HOOKS_DIR` 传入，`resolveProcessHarness()` 据此把「codex manifest + 绝对路径」识别为 `trae`。Codex 不替换该 token，仍按 codex 运行。
- `adapters/dsh/index.ts`：原生 Cordis plugin，导出 `name`、`inject`、`Config`、`apply`，直接监听 DSH lifecycle/tool events。
- `cordis.patch.yml`：可安装 DSH bundle layer；profile 安装包后由 `dsh.bundle.patch` 自动挂载 adapter。
- `scripts/`：由 skill 调用的 Git、release、validation、review Python workflow，包含其私有辅助包；Harness runtime 不得导入该子树，也不得在其中新增另一份 Board 或 policy 语义。

Claude/Codex 作为已安装 CLI plugin 时，使用官方 manifest 与 command hooks 即是原生接入；`@anthropic-ai/claude-agent-sdk` 和 `@openai/codex-sdk` 面向“应用内创建/控制 agent session”，不是 plugin hook 的运行时依赖。只有以后提供 embedded-agent adapter 或 SDK 级集成测试时才引入。

## 事件映射

| Shared behavior | Claude Code / Codex / TRAE CLI | DSH Cordis |
|---|---|---|
| Session Board seed | `SessionStart` | `agent/created` |
| Turn Board delivery | `UserPromptSubmit` | `agent/pre-step` |
| Tool admission | `PreToolUse` | `tools/pre-execute` |
| Git/session activity | `PostToolUse`，Claude 与 TRAE 另有 `PostToolUseFailure` | `tools/post-execute` |
| Compact replay | `PostCompact` / compact start | `agent/created` with `compact` |
| Session cleanup | `SessionEnd` | `agent/disposed` |

工具调用记录必须按 Harness 的结果协议判断失败：Claude 与 TRAE 使用 `PostToolUseFailure`，Codex 的
`PostToolUse` 也包含非零退出的执行。Codex adapter 从 shell / unified-exec 的结果头读取退出码，
从 MCP `CallToolResult.isError` 读取工具错误；不根据命令输出正文中的错误字样判断，也不把输出
正文写入工具调用账本。TRAE 虽与 Codex 共用 manifest，但失败语义走原生 `PostToolUseFailure`，
不套用 Codex 的结果头解析。没有这些失败信号的完成事件保持原有记录语义。

Adapter 应 fail-open：协议解析或本地派生状态失败不能卡死 Harness。明确命中的 deny 由共享 Decision 翻译为各端阻断结果；command hook 超时、缺失或 Harness 未覆盖路径仍可能放行，因此这些规则是工作流护栏，不是完整安全边界。DSH 的进程内 Cordis 决策可提供更强的一致性，但也复用同一 fail-open policy core。

## 会话事件与资源维护

Harness 事件更新 session、checkout owner 和 Board，不启动 PR 扫描或清理进程。
PR 状态通过原生 RepoKit toolkit 按需读取；验证、PR 写操作与 worktree 清理由 skill
指导 AI 直接执行 repocli。用户需要定期执行时，可自行配置 Harness 的 Scheduled task 调用 monitor skill。

## 构建与验证

```console
npm --prefix devloop run check
npm --prefix devloop run build
```

构建先生成公共 ESM/types，再将进程 hook 与其 repocli 依赖打包到 `dist/hooks/runtime.js`。
Git marketplace 直接执行这个已提交产物，不要求安装 `node_modules`，运行时不下载依赖；npm 消费方通过 package exports 加载 `@compforge/devloop` 或 `@compforge/devloop/dsh`，DSH profile 通过包内声明的 bundle layer 自动加载后者。

原生仓库识别是异步操作，`inspectCatalog`、`defaultComponent`、`discoverComponents`、
`resolveRepo`、`BoardRuntime.resolve` 和 `evaluateTool` 返回 Promise，调用方必须等待结果。
`owningComponent` / `enclosingComponent` 接受显式 `ComponentCatalog`，只做同步投影。
PolicyContext 在一次评估内复用识别；新事件创建新上下文。识别失败仍按规则的 fail-open /
fail-closed 策略产生 warning / deny，Board 保留 Git/review 状态并显示识别缺口。

## Antigravity

Antigravity CLI 通过 `.antigravity-plugin/plugin.json` 和根目录的 `hooks.json` 加载共享 skills 和进程 hook。
`adapters/antigravity/index.ts` 按 [原生 hook 协议](https://antigravity.google/docs/hooks/) 处理 JSON。

- `SessionStart` 初始化 Board，`PreInvocation` 投递 Board delta。输出使用 `injectSteps`，宿主保留注入历史。
- `PreToolUse` 把 `run_command`、`write_file` 和 `edit_file` 投影到共享 guard。仓库位置来自 payload 的 `cwd` 和工具目标，hook 进程在插件目录执行。显式拒绝使用原生 `decision: "deny"`。
- `PostToolUse` 用原生 call ID 关联记录，宿主的 `error` 表示工具失败。已知 daemon 不登记成功终态，其他调用的完成记录表示 hook 所见的工具结果。
- Hook 使用 `conversationId`，命令侧读取 `ANTIGRAVITY_CONVERSATION_ID`。owner 使用 devloop 的 30 分钟过期时间。完全空闲的 `Stop` 释放已定位 checkout 的 writer，并保留当前会话的 Board 状态。

用 `agy plugin validate ./devloop` 检查插件加载结构。测试套件用官方字段构造的 payload 执行打包产物。
验收真实宿主时，检查 `/hooks` 和 skill 加载、命令侧会话身份、Board 增量、实际工具拒绝和后台工具完成语义。
当前适配范围为本机 Antigravity CLI。

## TRAE CLI

TRAE CLI（`traecli` / `traex`，实测 0.222.0）通过 `.agents/plugins/marketplace.json` + 插件内
`.codex-plugin/plugin.json` 接入，与 Codex 共用 `hooks/hooks.codex.json`、`skills/` 和
`${PLUGIN_ROOT}` / `${CLAUDE_PLUGIN_ROOT}` 占位。

实测确认的宿主契约（隔离 `TRAECLI_HOME` 安装本地 marketplace + `traecli exec` 抓真实 payload）：

- **Manifest 发现优先级**：插件根同时存在 `.codex-plugin/`、`.claude-plugin/`、`.trae-plugin/`
  时，TRAE 注册的是 `.codex-plugin/plugin.json` 声明的 hooks（trust 键形如
  `<plugin>@<market>:hooks/hooks.codex.json:session_start:0:0`）。0.222 的二进制虽含
  `.trae-plugin/plugin.json` 发现字符串，但只放该 manifest 的插件根无法通过
  `traecli plugin validate --path`；因此不新增并行 TRAE manifest。
- **宿主判别**：TRAE 在执行 hook 命令前把命令字符串里的 `__PLUGIN_DIR__` 替换为当前 hooks 文件
  所在目录的绝对路径（Codex 不替换）。`hooks.codex.json` 在每条命令前置
  `DEVLOOP_HOOKS_DIR="__PLUGIN_DIR__"`，`resolveProcessHarness()` 据此把
  「`DEVLOOP_HARNESS=codex` + 绝对 `DEVLOOP_HOOKS_DIR`」改判为 `trae`；Codex 得到字面 token，
  仍走 codex adapter。其他进程入口显式传入的 `DEVLOOP_HARNESS`（claude / antigravity / trae）优先。
- **协议形状**：stdin 是 Claude Code 风格 JSON（`session_id` / `cwd` / `hook_event_name` /
  `tool_name` / `tool_input`），拒绝输出同样用
  `hookSpecificOutput.permissionDecision=deny` + `permissionDecisionReason`；Shell 工具名
  `Bash`（`tool_input.command`），文件补丁匹配 `apply_patch`（兼容 `Edit` / `Write`）。
  事件覆盖 `SessionStart`（共享 matcher 为 `startup|resume|clear|compact`，另注册 `PostCompact`）、
  `UserPromptSubmit`、`PreToolUse`、`PostToolUse`、`PostToolUseFailure`、`SessionEnd`。
- **会话身份**：hook 进程以 payload `session_id` 为权威身份并打 `trae` 标签；模型执行的 Bash
  环境另导出 `TRAECLI_THREAD_ID`（兼容 `TRAECLI_SESSION_ID`），Python workflow 的
  `scripts/host.py` 中的 `current_identity()` 读它，保证 TS hook 与 skill 脚本写出同一个 `trae:<thread>` owner。
  干净启动的 hook 子进程**不保证**自带 `TRAECLI_THREAD_ID`（在 TRAE shell 内嵌套 `traecli exec`
  时还会继承外层线程，而 payload 是新 exec 线程），所以 hook 身份绝不从该环境变量反推。
- **信任与验收**：插件启用后仍需在 `/hooks` 审查并 trust（自动化可用
  `traecli exec --dangerously-bypass-hook-trust`，仅限已审计来源）。真机验收至少覆盖
  `/hooks` 中 hook 已信任、SessionStart Board 注入、保护分支 PreToolUse deny、
  `TRAECLI_THREAD_ID` 下 Python 脚本 repo 解析与 owner 一致、`PostToolUseFailure` 记账。
- 回归用例：`tests/trae.spec.ts`（宿主判定、共享 manifest 的实际命令、失败记账和保护分支拒绝）、
  `tests/session.spec.ts`（TRAE 环境身份与原生失败事件）、
  `scripts/tests/test_session.py`（Python `trae` 身份）。

## OpenCode V2

`adapters/opencode/index.ts` default-exports the native V2 definition; npm `./server` and the local
`server.js` entrypoint load it without changing the public library entrypoint. The supported
baseline is `@opencode/plugin` / OpenCode `2.1.2`; V1 hooks are a different protocol.

- `skill.transform` registers the bundled Markdown assets with namespaced IDs, real file paths,
  and resolved `<PLUGIN_ROOT>` paths. YAML frontmatter is parsed once during setup.
- `session.context` renders `BoardRuntime.text()` for each rebuilt request. It does not consume pending Note updates
  or keep adapter-owned diff state. Every request contains one current Board
  view; compaction/resume naturally reconstructs it from facts. Retained-history hosts instead use
  the Board delta path, which emits unchanged revisions only after an explicit baseline reset.
- Tool admission uses the session's current location/subpath, not the plugin's loading location.
  Board initialization, checkout tracking, and tool-ledger failures are isolated from admission;
  they cannot bypass policy evaluation or replace an explicit deny.
  Native `shell`, `edit`, `write`, and `patch(patchText)` project to shared policy. CodeMode child
  calls pass through the same hooks. Explicit deny throws a tool error outside the fail-open catch.
- The native shell executor is wrapped with invocation-local AsyncLocalStorage. `shell.create.before`
  supplies `DEVLOOP_HARNESS=opencode`, `DEVLOOP_SESSION_ID`, and `PLUGIN_ROOT` to that child only.
  TypeScript and Python identity readers honor this explicit pair before inherited Harness variables.
- `execute.after` distinguishes native errors from completed shells with nonzero `output.exit`,
  timeout or signal. CodeMode `execute` results with `output.error=true` are failures even when
  the outer native event is completed. Invocation-local ledger IDs distinguish CodeMode children
  that share the Harness call ID. A background shell's `running` return stays a start record,
  not success evidence;
  this adapter does not currently reconcile its later terminal result into the timing ledger.
- Execution terminal events release touched checkout owners without clearing Board reminder budgets.
  Cleanup isolates failures per checkout, so a removed directory cannot terminate the event
  subscription or prevent other sessions from releasing ownership.
  Session deletion and plugin unload clear session state and ownership. Restored sessions initialize
  lazily on their first observed request or tool. Activity updates session context and ownership;
  it does not launch repository cleanup tasks.

Regression cases live in `tests/opencode.spec.ts`; live host checks must additionally cover the
Promise/Effect bridge, native tool denial, CodeMode child calls, and model-visible context.

Run `make test-opencode` for the opt-in installed-host integration test. Override
`DEVLOOP_OPENCODE_BIN` when the executable is not on PATH. The native `fs-ext` dependency must match the ABI of the installed OpenCode runtime. Use a separate installation for this check when Node and OpenCode require different ABIs. The fixture uses isolated config/state,
a local scripted HTTP model (no provider credentials or paid model calls), native CodeMode child
tools, and the real Python launcher. Its temporary evidence directory contains `summary.json`
and the native server log; ordinary `make test` does not require an installed OpenCode CLI.
