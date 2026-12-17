# devloop plugin

**devloop 为 AI 编码 agent 提供一条受控的 PR/MR 开发闭环**：进入仓库、在正确分支开发、验证受影响的 Component、提交并推送、创建或复用 PR/MR，最终由人完成 merge。

```text
enter repo → start branch → develop → explicit validate → commit → push → PR/MR → human merge
```

它支持 GitHub PR 与 GitLab MR，Repository 身份和平台访问配置统一由 RepoKit 解析。当前可运行在 Claude Code、Codex、TRAE CLI、DeepSeek Harness（DSH）、OpenCode V2 与 Antigravity CLI。

## 为什么需要 devloop

AI agent 写代码时，很多损耗不来自代码本身，而来自开发流程缺少可靠边界：

- **上下文滞后**：agent 不知道当前仓库、分支、PR/MR 和验证状态，只能从对话历史猜测。
- **约定无法执行**：保护分支不能提交、不能 `git add -A`、提交前要验证等规则，如果只写在 prompt 里，仍可能被绕过。
- **并发 session 冲突**：多个 session 共用 checkout 时，切分支和编辑会互相覆盖，聚合工作区下还容易操作错仓库。

devloop 用状态投递让 agent 看到当前事实，用受控 Git 事务和执行级守卫约束副作用，并用 managed worktree 隔离并发开发。

## 核心保证

- **Git/PR 事务**：独立的 branch-create 事务在编辑前从目标分支建立干净基线；`gcam`、`gcamp`、`gcampr` 分别完成 commit、commit + push、commit + push + PR/MR。已有 PR/MR 可安全追加提交或进行可恢复 rebase。
- **Component 感知验证**：一个仓库可包含多个独立 Component，例如 `server/`、`cli/` 或 `packages/*`。repocli 根据本次改动选择 Component，并分别记录 lint、test、build 结果，不会用一个 Component 的通过状态覆盖另一个。
- **运行态上下文**：Board 向当前 session 投递相关仓库的 branch、working tree、PR/MR 和验证状态；进入项目或上下文压缩后会自动刷新。
- **执行级守卫**：在原生 PreToolUse 路径上拒绝保护分支 commit/push、过期分支编辑、`git add -A`、绕过 managed worktree 等高置信风险操作。
- **并发隔离**：checkout 被一个 session 占用后，其它 session 的分支切换和源码编辑会被引导到独立 worktree。
- **PR/MR 生命周期观察**：按需通过 RepoKit 关联 branch、checkout 与 PR 状态。显式 `repocli clean` 或 PR 写入后的维护由 RepoKit 执行，devloop 不启动周期清理。

领域主链是 **`PR/MR → Repo → Component`**。Repo 是 git、branch 和 forge 状态的边界；Component 是验证单位；workspace 只是可选的多仓聚合上下文，单仓库同样完整支持。

## 快速开始

运行时要求：共享核心与 Harness adapter 使用 **Node.js 22.19+**；Python 工作流使用 **uv 与 Python 3.11+**。`scripts/python` 通过 uv 准备隔离的 Python 环境和锁定依赖，首次准备需要联网；`DEVLOOP_PYTHON` 可指定兼容解释器。两种 runtime 的组件识别都直接使用原生 RepoKit SDK。AI 执行变更分析、验证与 PR 操作前须安装符合 [repocli 接入基线](references/repocli.md#installation-and-compatibility) 的 CLI。

### Claude Code

```text
/plugin marketplace add https://github.com/compforge/devloop.git
/plugin install devloop@devloop
```

### Codex

```console
codex plugin marketplace add https://github.com/compforge/devloop.git
codex plugin add devloop@devloop
```

Codex 如果要求审核 hook，可在 `/hooks` 中信任 devloop hooks。

### TRAE CLI

TRAE CLI 使用与 Codex 同构的 `.agents/plugins/marketplace.json` + `.codex-plugin/plugin.json` 插件布局，直接复用同一套 marketplace 安装：

```console
traecli plugin marketplace add https://github.com/compforge/devloop.git
traecli plugin install devloop@devloop
```

安装后在新会话的 `/hooks` 中信任 devloop hooks。TRAE 与 Codex 共用 `hooks/hooks.codex.json`，运行时通过 TRAE 对命令中 `__PLUGIN_DIR__` 占位符的替换来区分宿主；会话身份使用 TRAE 自己的 thread id。宿主契约、判别方式与实测范围见 [TRAE CLI adapter](docs/harness-adapters.md#trae-cli)。

### DeepSeek Harness

原生 Cordis bundle 的适配基线为 DSH `0.1.6-alpha.1`。把它安装到需要启用 devloop 的 profile；下面使用内置的 `headless` profile，需要时替换成实际使用的其他 profile 名：

```console
npx --yes @deepseek-ai/dsh@0.1.6-alpha.1 plugin --profile headless add @compforge/devloop
```

包内声明的 DSH bundle layer 会自动暴露 devloop skills，并挂载 `@compforge/devloop/dsh`，直接注册 session、step 与 tool lifecycle event。DSH 接入不经过 Claude/Codex 的 stdin/stdout hook 协议；各端只在 adapter 层分化。卸载使用 `npx --yes @deepseek-ai/dsh@0.1.6-alpha.1 plugin --profile headless remove @compforge/devloop`。如果已全局安装对应版本的 DSH，也可以使用较短的 `dsh` 命令。

### OpenCode V2

适配基线为 OpenCode `2.1.2`，不兼容 V1 Plugin API。在 `opencode.json(c)` 中添加：

```json
{
  "plugins": ["@compforge/devloop@0.4.61"]
}
```

源码试用：在本仓 `devloop/` 目录执行 `npm ci && npm run build`，再把该目录的绝对路径写入 `plugins`。原生 server adapter 自动注册共享 skills、Board 与工具守卫，支持 CodeMode 内部的工具调用；直接以自然语言或 skill 名触发 `gcampr`、`validate` 等流程。

Board 在同一用户轮次的每次模型请求中保持可见。工具与脚本共用 opencode session 身份；执行终态释放 checkout owner，session 删除或 plugin 卸载清理 session 状态。前台 shell 按结构化退出码记录结果，后台 shell 的初次返回仅表示已启动。活动触发共享的一次性 PR/MR 对账，不保证空闲期间持续运行。

### Antigravity CLI

从仓库根目录校验并安装原生插件，然后在新会话运行 `/validate` 或 `/gcampr`。

```console
agy plugin validate ./devloop
agy plugin install ./devloop
```

`/hooks` 可查看已加载的 hook。源码变更通过 `npm --prefix devloop run build` 更新插件使用的运行产物。
接口映射和宿主验证范围见 [Antigravity adapter](docs/harness-adapters.md#antigravity)。

安装后新开一个 session。

通常不需要手工初始化：第一次进入 Git 仓库时，runtime 会自动创建所需的 `.devloop/` 运行态。之后直接告诉 agent：

```text
验证改动
gcampr
```

devloop 会选择当前仓库和受影响的 Component，完成验证、提交、推送并返回 PR/MR 地址。创建 PR/MR 和状态刷新使用 RepoKit 的 `~/.repokit/config.json` 访问配置；devloop 不读取 token 环境变量。

## Component 验证

AI 按 validate skill 直接执行 repocli，由 RepoKit 选择 Component、规划检查、执行并记录历史：

```console
repocli validate --repo <repo> --timeout 10m --json
```

RepoKit 0.113.0 起默认按组件执行 lint、test 和 build。需要先格式化时传 `--check format,lint,test,build`，完成后重新规划。
AI 在提交代码和提交 PR 前检查命令 outcome、diagnostics 与 `data` 中的范围、判定和各检查结果，
并报告本次墙钟耗时、慢检查与复用情况；复用结果的历史耗时不计入本轮成本。
commit/push 脚本不自动执行验证，也不以历史记录作为门禁。

组件需要验证交付产物时，在自己的 Makefile 声明 `build`。只有命令需要依赖时才按组件准备 Depot。
可选的 `LINT_FILES` / `TEST_FILES` 用于 focused checks，空值必须保持全量语义。
默认增量选择，`--full` 执行全量检查。缺少检查入口显示 skipped，无法解析的入口显示 unavailable。

完整契约见 [spec.md](./skills/validate/references/spec.md)，语言示例见
[Python](./skills/validate/references/python.md)、[Go](./skills/validate/references/go.md)
或 [Node.js](./skills/validate/references/node.md)。devloop 不擅自新增项目工具、依赖或 Make target。
CLI 最低版本与安装说明见 [repocli](./references/repocli.md)。

## 日常操作

这些名称表达事务结果，不要求用户记住底层脚本。Claude Code 同时提供同名 slash command；Codex 可直接通过自然语言或 skill 名触发。

| 操作 | 结果 |
|---|---|
| “新建分支 `<name>`” | 刷新目标分支并在编辑前创建、占有新的开发分支 |
| `validate` / “验证改动” | normalize 后并发运行 lint 与 test，报告完整验证结果 |
| “修下 lint” / “跑下测试” | 只执行指定检查，并标记为部分验证 |
| `gcam` | commit，不 push |
| `gcamp` | commit + push，不创建新的 PR/MR |
| `gcampr` | commit + push + 创建或复用 PR/MR |

创建 PR 时源仓固定为当前仓，可传 `--target-repository <forge/path>` 指定目标 Repository ID，
例如 `github/odvcencio/gotreesitter`；省略则投当前仓。AI 根据上下文与 `forked_from` 等仓库信息
确定具体目标，意图不明确时询问。`--target` 指定目标分支，该选择仅用于本次创建/复用 PR，
push 始终发往 origin；branch、worktree、commit、review 和巡检仍以当前仓为边界。

新工作优先在编辑前通过 branch-create 事务建立分支。它默认要求 clean working tree；已有改动确实属于新分支时才显式使用 `--carry-changes`。Git 提交事务默认处理本次相关改动，也可以通过可重复的 `--file <path>` 精确限定提交范围；兼容的 commit-time `--branch` 同样从 `origin/<target>` 建立基线，不从当前 HEAD 偷带提交。

这些操作不依赖 session 当前停在哪个目录：优先解析显式 `--repo`，其次使用 cwd 所在仓库，再使用当前 session 最近绑定的仓库；无法唯一确定时会拒绝猜测。

并发 checkout、rebase 和 PR/MR 管理的详细流程见：

- [managed worktree](./skills/git-ops/references/worktree.md)
- [safe rebase](./skills/git-ops/references/rebase.md)
- [PR/MR management](./skills/git-ops/references/pr-management.md)

## 配置

用户级配置位于 `~/.devloop/config.json`。仓库或 workspace 可在自己的 `.devloop/config.json` 中提供局部覆盖。
普通配置遵循 **全局默认 < 主仓库 < 当前 worktree**：逐字段就近取值，缺失才向上补全，显式的
`[]`、`false` 不回退。worktree 放在主仓库目录外也能继承；来源顺序和明确例外见[配置继承](./docs/configuration.md)。

所有 lifecycle hook 默认关闭。验证由 skill 提醒 AI 显式执行；可选的提交后 review 配置如下：

```jsonc
{
  "lifecycle": {
    "default": {
      "pre_commit": [],
      "post_commit": ["review"]
    },
    "repos": {}
  },
  "review": { "tool": "ccr" }
}
```

`review` 是异步 signal hook，不阻塞 commit 或 PR/MR；默认引擎是 [CCR](https://github.com/compforge/case-code-review)，也可以配置为 `ocr`。结果会在后续 session 中浮现；已有开放 PR/MR 时还会尝试发布 review comment。

Worktree 的保留数量、依赖环境与清理保护由 RepoKit 管理。AI 直接执行原生 PR 写操作或显式 clean，RepoKit 自行维护本地资源。RepoKit 以 merged 为终态，保留 branch refs；超出数量时清理旧 checkout 或环境，未知创建时间视为最旧。配置与手工 `repocli worktree clean` 见 RepoKit 文档。

工作流配置见 [`config/config.example.json`](./config/config.example.json)；Forge 访问配置独立存放在 RepoKit home，见[配置边界](docs/configuration.md#repository-访问边界)。

## PR/MR 查询与清理

PR 和 worktree 清理由 skill 指导 AI 直接执行 `repocli pr` 与 `repocli worktree clean`。
PR 写操作成功后的维护由 RepoKit 执行；devloop 不安装定期扫描任务，也不在会话/工具事件后启动清理进程。
需要周期检查时，用户可让 Harness 原生调度能力按指定频率调用 monitor skill。


## 更新与手工初始化

更新插件：

```text
# Claude Code
/plugin marketplace update devloop
/plugin update devloop

# Codex
codex plugin marketplace upgrade devloop
codex plugin remove devloop@devloop
codex plugin add devloop@devloop

# TRAE CLI
traecli plugin marketplace update devloop
traecli plugin uninstall devloop@devloop
traecli plugin install devloop@devloop
```

更新后新开一个 session，使运行时重新加载 hooks 和 skills。用户级配置保存在 `~/.devloop/`，不会被插件更新删除。

如果需要提前注册单仓库或聚合工作区，可以手工运行：

```console
# Claude Code: 将 <PLUGIN_ROOT> 替换为 ${CLAUDE_PLUGIN_ROOT}
# Codex / TRAE CLI: 将 <PLUGIN_ROOT> 替换为 ${PLUGIN_ROOT}（TRAE 也接受 ${CLAUDE_PLUGIN_ROOT}）
<PLUGIN_ROOT>/scripts/python <PLUGIN_ROOT>/scripts/init_repo.py
<PLUGIN_ROOT>/scripts/python <PLUGIN_ROOT>/scripts/init_workspace.py <workspace>
```

## 边界与兼容性

- Claude/Codex/TRAE 的 command hooks 是 fail-open 工作流护栏，不是安全沙箱：hook 超时、异常或 Harness 未覆盖的执行路径可能放行。真正的组织级强制策略应由 CLI 权限、managed policy 或外部 sandbox 承担。
- Claude Code、Codex 与 TRAE CLI 都使用 native `SessionEnd`（TRAE 为 `SessionEnd` 事件）。Codex 与 TRAE 没有 `CwdChanged` / `FileChanged`，当前仅通过已识别的 Git 操作更新活动 repo，并在 `SessionStart` 刷新 workspace；不提供等价的目录与文件监听。
- devloop 负责单个开发闭环中的 repo/branch、验证、commit/push、PR/MR、review 和执行守卫；不负责跨仓需求编排、部署或长期调度。
- 多 Component 可以独立验证，但跨 Repo 的 fan-out 和发包依赖顺序不由 devloop 编排。
- merge 始终由人完成；test 和 AI review 提供决策依据，不替代 CI 与人工判断。

## 深入阅读

- [`CONCEPTS.md`](./CONCEPTS.md)：Workspace、Repo、Component、PR/MR 等稳定术语
- [`docs/loop.md`](./docs/loop.md)：完整开发生命周期
- [`docs/lifecycle-hooks.md`](./docs/lifecycle-hooks.md)：显式验证与 lifecycle action
- [`docs/code-review.md`](./docs/code-review.md)：异步 review 与 comment 交付
- [`docs/board.md`](./docs/board.md)：状态组织和上下文投递
- [`AGENTS.md`](./AGENTS.md)：架构边界与开发约定

仓库组织、内容身份和 Git/Forge 操作由 repocli 原生工具包提供；devloop 负责验证与 PR/MR 开发流程。
验证入口在对应 Component 内声明，无可用入口会明确报告，不视为检查通过。
