[English](./README.md) | [简体中文](./README.zh-CN.md)

# devloop

**为 AI 编码管理一条受控的 PR/MR 开发生命周期。** 本仓库是跨 CLI 的 plugin marketplace；主力 plugin `devloop` 引导 Claude Code、Codex、TRAE CLI 完成进入 repo、基于 branch 开发、按受影响 Component 验证、commit/push 与创建 PR/MR，最终 merge 始终留给人。**GitHub（PR）与 GitLab（MR）都支持**，按 repo 的 origin 自动识别；`code-taste` 作为独立 skill-only plugin 提供架构、边界、命名与可维护性判断，`quality` 提供基于执行证据的项目质量评估 skill，`example` 保留为占位示例。

> 当前支持 Claude Code、Codex、TRAE CLI、DeepSeek Harness、OpenCode V2 和 Antigravity CLI。设计理念 / 架构见 [AGENTS.md](./AGENTS.md)，各 plugin 细节见各自目录的 README。

## 开发生命周期

```
进入 repo → 基于 branch 开发 → 验证受影响的 Component → commit / push → 创建 PR/MR → 人工 merge
```

领域主链是 **PR/MR → Repo → Component**：每条 PR/MR 始终属于一个 repo，一个 repo 可以包含多个拥有独立 build/lint/test 工具链的 component。Workspace 是聚合多个 repo 的可选上下文，单仓库形态同样完整支持。

Branch 是开发主轴；面向多 session 并发时，worktree 是 branch 的一种特殊形态，用来提供隔离 checkout。devloop 的 managed-worktree 脚本统一管理它的创建、复用、依赖准备和清理。随后，devloop 将本次改动投影到受影响的 component，并以同一粒度记录验证结果。

## 要解决什么

用 AI agent 写代码时，真正吃掉时间的往往不是「AI 写得对不对」，而是三类**结构性损耗**：

1. **信息滞后**——AI 不知道当前 git / 工作区的真实状态，只能凭对话历史猜。典型翻车：AI 基于某个 feature 分支吭哧吭哧改了一通，结果这条分支的 MR 早在服务端被 merge 了、源分支也删了；AI 全程不知道，一直改到 commit 那一刻才被 preflight 拦下，被迫重新切分支、搬代码、重建 MR——这套「晚发现」的固定开销每次都在白交。
2. **软约定拦不住**——「别在 master 上直接 commit」「别 `git add -A`」写在 prompt / skill 里只是软引导。AI 决定不遵守时，你**没有任何执行级的拦截能力**。保护分支直接 commit、误带敏感文件进暂存区、在过期分支上继续改——这些都真实发生过。
3. **多 session 互相踩**——在同一个 workspace 上并行开多个 CLI session（或多个 agent）很常见，但它们共享 checkout 和状态：第二个 session 把分支切走、搅乱第一个 session 未提交的工作；A session 的无参命令静默解析到 B 刚碰过的仓。原生没有任何「谁占有谁」的仲裁。

## devloop 如何让生命周期受控

- **状态总线消除信息滞后**：把当前子项目的 branch / 工作区 / 近期 MR / 验证状态，实时注入**每一轮** prompt，AI 改第一行代码前就掌握现状。
- **硬拦截把软约定变成执行级边界**：`PreToolUse` hook 直接 `deny`，AI 绕不过去。

两个杠杆共享同一个枢纽：一个 `.devloop/` 结构化状态总线。`git commit` / `cd` / 后台轮询时刷新一次的状态，可被后续 N 轮 prompt 注入、M 次保护分支判定复用，零额外成本。

损耗 3 由骑在同两根杠杆上的 **session 级状态**回答：每个 checkout 一把 owner 锁（guest 的切分支 / 编辑被硬拦，再引导到 branch 的隔离 worktree 形态）+ 每 session 一份 repo 绑定（A 的兜底解析永远不会落到 B 的仓）。

## 几个值得一看的设计

**什么该硬拦、什么只软提示**——准则：*没有任何合法编辑场景的，硬拦；有合法例外的，软提示。* 当前分支永远处于四态之一：

| 态 | 含义 | 处理 |
|----|------|------|
| protected | main / master / release* | **硬拦** commit/push |
| healthy | 普通 feature 分支，还在开发 | 正常放行 |
| in-flight | 已建 PR/MR、等人工 merge | **软提示**（注入一行 `IN-FLIGHT`） |
| inactive | PR/MR 已 merged / closed | **硬拦** Edit/Write |

protected 和 inactive 能干净地硬拦——在它们上面编辑没有任何合法理由。in-flight 只能软提示，因为它有一个机器无法可靠区分的合法例外（你可能就是想 amend 自己这条 PR/MR），于是把「这条分支在途」的事实喂给 AI，让它自己选。

**结构性保证，不只靠提示**——新分支的基点**由意图决定，不由 HEAD 当前停在哪决定**：只要是开新工作（`--branch`），就**永远**从 `origin/<target>` 切，且新分支在 push / 建 PR 前会被自检只带本轮提交。所以哪怕 AI 完全没看那行 `IN-FLIGHT` 提示，从在途分支 fork 也不会把它的提交夹带进新 PR。

代码结构也遵循这条边界：`devloop/domain/` 持有 Workspace / Repo / Component、branch/PR 状态及合法变化，`devloop/lib/` 提供 Git/forge/ecosystem/config 等技术能力；`devloop/hooks/` 和 `devloop/scripts/` 分别把工具事件与工作流动作驱动到领域层，让 LLM 对 workspace/repo 的修改经过可控入口。

**native-first**——每个能力都坐在最原生的事件原语上，而不是绕路：

| 能力 | 旧机制（绕路） | devloop 原生 |
|------|---------------|-------------|
| 进项目感知 | 正则解析 `cd` | **`CwdChanged`** 自动 enter |
| 防 compaction 丢状态 | TTL 安全网（定时猜） | **`PostCompact`** → 重注入 |
| `AGENTS.md` 变更 | mtime 轮询 | **`FileChanged`** + `watchPaths` |
| PR/MR 感知 / 分支失活 | hook 心跳 scheduler | 原生 RepoKit 按需查询；AI 显式执行 repocli 清理 |

Git 和 Forge 程序调用使用原生 RepoKit toolkit，连接配置由 `lib/config` 装配；AI 按 skill 直接执行 repocli 的验证、PR 和清理命令。每个 guard 一律 **fail-open**——护栏坏了最坏是没拦住，但绝不堵死你的路。

## 与需求级闭环的边界

devloop 拥有 coding harness 内部的开发小闭环：分支开发、验证、commit/push、创建 PR/MR、
按需[运行 review](./devloop/skills/review/SKILL.md) 以及执行级护栏。提交、推送和 PR/MR 操作不会自动启动 review。
devloop 会留下可持续观察的开发事实，但不拥有 Requirement 身份、跨仓
编排、长期调度或会话唤醒；这些职责属于 Baton 及其
[ReqLoop Marketplace](https://github.com/compforge/reqloop)。ReqLoop 可以观察 devloop 的产出，
但 devloop 不再为需求级闭环建立第二套控制面。

---

## 安装（Claude Code）

运行时要求：**Python 3.10+**。devloop launcher 会从 PATH 自动选择首个满足版本的 `python3`、
`python` 或带版本号的 `python3.x`；需要固定解释器时设置 `DEVLOOP_PYTHON`。

```
/plugin marketplace add https://github.com/compforge/devloop.git
/plugin install devloop@devloop
```

可选地跑一次 init（不跑也行，hook 首次 `cd` 进 repo 时会自动初始化）：

```
# 形态 A：聚合工作区（一个根目录下挂多个 git 子项目）
"${CLAUDE_PLUGIN_ROOT}/scripts/python" "${CLAUDE_PLUGIN_ROOT}/scripts/init_workspace.py" <your-aggregate-workspace>

# 形态 B：单 git 仓库
"${CLAUDE_PLUGIN_ROOT}/scripts/python" "${CLAUDE_PLUGIN_ROOT}/scripts/init_repo.py"
```

Forge 相关功能（PR/MR 创建 / 状态注入）需要对应平台的 token（环境变量 `GITHUB_TOKEN` / `GITLAB_TOKEN`，或 `forges` 配置块）——统一配置在 `~/.devloop/config.json`，见 [devloop/README.md](./devloop/README.md)。

### Codex / opencode

Codex 支持通过 `.agents/plugins/marketplace.json` 和 `devloop/.codex-plugin/plugin.json` 发布。

```
codex plugin marketplace add https://github.com/compforge/devloop.git
codex plugin add devloop@devloop
```

也可以添加 marketplace 后，在 `/plugins` 里安装 `devloop`。安装后建议新开一个 Codex session；如果 Codex 提示需要审核 hook，打开 `/hooks` 并信任 devloop hooks。

Codex manifest 指向 `devloop/hooks/hooks.codex.json`，其 `SessionEnd` 会立即释放当前 session 的 owner lock；`PostToolUse` 补足尚未暴露的 `CwdChanged` / `FileChanged` 刷新路径。查询与清理由 `$devloop:monitor` 指导 AI 直接执行 repocli；插件不注册周期任务。Codex 下手动运行命令时，用 `${PLUGIN_ROOT}` 替代 `${CLAUDE_PLUGIN_ROOT}`。

### TRAE CLI

TRAE CLI 使用与 Codex 同构的 marketplace 与插件布局（`.agents/plugins/marketplace.json` + `.codex-plugin/plugin.json`），直接复用 Codex 安装链路：

```
traecli plugin marketplace add https://github.com/compforge/devloop.git
traecli plugin install devloop@devloop
```

安装后新开 session，并在 `/hooks` 中信任 devloop hooks。TRAE 与 Codex 共用 `devloop/hooks/hooks.codex.json`：TRAE 会替换命令中的 `__PLUGIN_DIR__` 占位符为 hooks 目录绝对路径，runtime 据此判别宿主；会话身份使用 TRAE 自己的 thread id。实测契约与限制见 [TRAE CLI adapter](./devloop/docs/harness-adapters.md#trae-cli)。

### DeepSeek Harness

在 marketplace 仓库根目录执行，按需保留要安装的目录。以下命令使用 DSH `0.3.0-rc.4` 和 pnpm。第一步只在安装 `devloop` 时需要。

```sh
npm ci --prefix devloop --omit=dev
dsh plugin --profile headless add ./devloop ./code-taste ./quality ./aide
```

DSH 链接这些目录，请保留它们并重启对应 profile。每个包独立注册 skills，`devloop` 还提供 Board 和工具守卫。`aide` 通过 `aidecli` 提供 `context` 查询，并记录人的提问与 DSH 的最终答复，配置要求见 [Aide](./aide/README.md)。卸载时指定包名，例如 `dsh plugin --profile headless remove @compforge/quality`。

桌面版首次启动后请完全退出，使用应用自带的 CLI（macOS 为 `"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"`）将上述安装命令中的 profile 改为 `desktop`，安装后重新打开应用。若 Electron 与命令行 Node.js 的 ABI 不同，请单独准备一份 `devloop`，按桌面版的 Electron 版本重新编译 `fs-ext` 后再链接。运行 `make test-dsh` 可用临时 profile 验证命令行版，无需模型密钥。

### 更新 devloop

Claude Code：

```
/plugin marketplace update devloop
/plugin update devloop
```

Codex：

```
codex plugin marketplace upgrade devloop
codex plugin remove devloop@devloop
codex plugin add devloop@devloop
```

TRAE CLI：

```
traecli plugin marketplace update devloop
traecli plugin uninstall devloop@devloop
traecli plugin install devloop@devloop
```

更新后建议新开一个 session，让运行时重新加载最新 hooks 和 skills。用户级 devloop 配置仍在 `~/.devloop/`，不会被 plugin 更新删掉。

opencode 仍是占位，等其 plugin / hook 协议接入后再启用。

## Plugin 列表

| Plugin | 简介 | README |
|--------|------|--------|
| `devloop` | 面向 AI 编码的受控 PR/MR 生命周期：repo/branch 入口、受影响 Component 验证、commit/push/PR、实时状态与执行级护栏（Claude + Codex + TRAE CLI；GitHub + GitLab） | [devloop/README.md](./devloop/README.md) |
| `code-taste` | 架构、边界、命名、可维护性、文档与 Code Review 判断 | [code-taste/README.md](./code-taste/README.md) |
| `quality` | 执行项目已有的 E2E 与 Agent 轨迹质量能力 | [quality/README.md](./quality/README.md) |
| `aide` | 在 Codex 和 DSH 中按需查阅 Aide 上下文，记录人的提问与最终答复 | [README](./aide/README.md) |
| `example` | 占位 plugin，演示多 plugin marketplace 结构 | [example/README.md](./example/README.md) |

## 新增 plugin

见 [CONTRIBUTING.md](./CONTRIBUTING.md)。

## Model router

[model-router](./model-router/README.md) 是独立的 OpenCode V2 插件，通过 OpenAI Decisions API 按任务复杂度选择 Terra、Sol、Astra。选择 Auto 后启用路由，配置与验证方式见插件文档。
