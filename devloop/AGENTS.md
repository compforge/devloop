# devloop plugin — 设计与开发指南

面向二次开发者。使用向（装 / 配 / 跑）见 [`README.md`](./README.md)；共享术语见 [`CONCEPTS.md`](./CONCEPTS.md)。

---

## 项目定位与边界

**devloop 的领域职责是管理 PR/MR 的创建、开发与验证生命周期**：

```
enter repo → 基于 branch 开发 → 按 Component 验证 → commit / push → 创建 PR/MR → 人工 merge
```

**领域主链是 `PR/MR → Repo → Component`**：PR/MR 始终锚定一个 repo；repo 是 git、branch、forge 状态和提交历史的边界；component 是 repo 内 build/lint/test 的验证单位。Branch 是本地开发上下文；worktree 是 branch 的可选 checkout，detached checkout 没有 branch 关联。
Repository 信息获取和操作实现由 RepoKit 拥有，包括 Git/checkout、commit/push、PR 创建与观察。
AI 通过 skill 消费 repocli 的命令结果（outcome、diagnostics、data 与 cost），负责领域验收和失败恢复；
程序内的 Git/Forge 操作同样优先使用已有 CLI 契约；CLI 未覆盖的操作及本地结构化分析消费 toolkit。
结果未知先观察，部分失败保留已确认动作。devloop 不保存 Repository 访问配置，不拼装平台请求。CLI 消费契约见 [repocli](references/repocli.md)。

**Workspace 是运行上下文，不是 PR/MR 的归属边界**：它可以聚合多个 repo，为项目知识和多 session 协作提供共同根；单仓库模式同样完整支持。跨 repo Requirement 与长期编排由 Baton/reqloop 拥有，devloop 不维护需求状态机。

**目录按 owner 表达这个模型**：TypeScript `domain/` 承载 Workspace / Repo / Component、Board、branch/PR 状态与合法变化；`lib/` 提供 Git、forge、config、parser 等技术能力；`core.ts` 公开会话、Board、工具调用与策略 API；`adapters/` 注册各宿主操作入口并调用 core。skill 调用的 Git/review workflow 保留在 `scripts/` 的 Python 子树中，其辅助 `domain` 也是 script-private，不得被 Harness runtime 依赖或复制 TypeScript Board/policy 语义。

AGENTS.md 是项目边界与 References 的**文字知识源**；`.devloop/*.json` 是由 hooks、scripts 从 git、forge、验证命令和文字源派生的**结构化运行态**。Board 在两者之上组织当前 session 相关的紧凑视图并投递给 prompt。三者共同服务于同一个目标：让 LLM 对 workspace/repo 的作用可控、可观测、可验证。一轮循环的端到端时序见 [`docs/loop.md`](./docs/loop.md)。

**两个控制杠杆**：

1. **Board 消除信息滞后**：状态源持续提供当前 subproject 的 branch / 工作区 / PR / review，加上 workspace 级的子项目清单与 AGENTS.md References；生产方按相关性提交 Note，Board 按 id upsert 并维护最新 full 与待消费 queue，Harness 按 context 生命周期选择 text 或 delta——AI 改第一行前就掌握现状，长历史又不浪费 prompt token。
2. **执行守卫提前拒绝高置信风险**：PreToolUse `deny` 覆盖保护分支、过期分支改文件和误带文件等常见路径；command hook 超时、异常或 Harness 未覆盖的执行路径会 fail-open，因此它是护栏而非安全边界。

**实现取向**：native-first——控制能力优先坐到 CLI 原生事件和统一技术 seam 上；独立 `.devloop/` 命名空间，状态与其它工具互不干扰。Lifecycle hook 尽量跨 Harness 共用；PR、验证和清理由 skill 指导 AI 直接调用 repocli。

**边界**：
- 聚合 workspace 与单 repo 都是运行形态，workspace 可选；子项目从文件系统发现，手工 init 不是前置。
- 只管 PR/MR 生命周期内的 repo/branch、开发入口和验证控制；**不做**问题发现与 trace、部署、通用 git 教学。
- 当前支持 **Claude Code + Codex + TRAE CLI + DeepSeek Harness + OpenCode V2 + Antigravity CLI**。Claude、Codex、TRAE 和 Antigravity 使用进程 hook adapter（TRAE 与 Codex 共用 `.codex-plugin`/`hooks.codex.json`，运行时按 `__PLUGIN_DIR__` 替换区分 dialect）；DSH bundle 暴露包内 skills，并挂载原生 Cordis adapter。各宿主共用 TypeScript Board、状态、投影与 policy。各 Harness 不启动仓库清理扫描；用户请求定时任务时，由 Harness 调度 AI 调用 skill。

---

## 代码地图与核心模块

```
devloop/
├── .claude-plugin/plugin.json     # Claude manifest（靠目录约定自动发现）
├── .codex-plugin/plugin.json      # Codex/TRAE 共用 manifest（显式选择 codex hooks）
├── cordis.patch.yml               # DSH bundle layer：挂载 adapter + 暴露 skills
├── index.ts                        # npm 公共 API 与旧工具调用入口
├── core.ts                         # @compforge/devloop/core，宿主无关的概念与操作 API
├── adapters/                       # Harness 薄适配层
│   ├── claude/index.ts             #   Claude stdin/stdout hook dialect
│   ├── codex/index.ts              #   Codex stdin/stdout hook dialect
│   ├── trae/index.ts               #   TRAE CLI dialect（Claude 风格协议 + trae 身份）
│   ├── opencode/index.ts           #   OpenCode V2 hooks、skills 与调用级身份桥接
│   ├── dsh/index.ts                #   原生 Cordis plugin（ctx.on）
│   ├── tools.ts                   #   原生工具名和参数 → Change / ToolCall
│   ├── process-hooks.ts           #   共享进程 hook 协议 → core API
│   └── hook-payload.ts            #   共享进程 hook payload 与输出契约
├── domain/                         # TypeScript 领域 owner
│   ├── repo.ts                    #   ★Repository 名称匹配
│   ├── workspace.ts               #   ★Workspace 注册、发现与归属
│   ├── repo-layout.ts             #   ★Component 模型 + repo/component 路径边界
│   ├── context/                   #   ★状态源：workspace/session/gate/store
│   ├── board/                     #   ★Board Note/merge/text/queue/store 与来源投影、Harness runtime
│   └── forge.ts                   #   ★Review window 与展示策略；对象来自 repocli
├── lib/                            # TypeScript 技术能力：被 domain/adapters 消费
│   ├── process.ts  git-state.ts   #   ★项目命令与 Git 策略；仓库事实来自 repocli
│   └── config.ts  parsers.ts      #   ★配置持久化与文字源解析
├── hooks/                          # 共享 policy engine + 进程 hook 入口
│   ├── hooks.json                 # Claude 事件注册
│   ├── hooks.codex.json           # Codex/TRAE 事件注册（含 SessionEnd + PostToolUse 刷新）
│   ├── runtime.ts                 # Claude/Codex/TRAE stdin/stdout executable（按 resolveProcessHarness 选 adapter）
│   ├── core/                      # runtime.ts 承接会话与工具操作，policy.ts 执行规则
│   ├── rules/index.ts             # 保护分支、owner、layer 等规则
│   └── friction.ts                # guard deny → friction ledger adapter
├── scripts/                        # skill-owned Python workflow，不进入 Harness runtime
│   ├── python / _python.py[.lock]  #   uv 锁定的 Python 3.11+ 脚本环境入口
│   ├── host.py                     #   skill shell 会话身份与 writer PID
│   ├── *.py                        #   git / review CLI 入口
│   ├── domain/             #   workflow-private 策略与依赖准备编排
│   └── tests/                      #   Python workflow 回归测试
├── commands/                       # slash：enter / gcam / gcamp / gcampr（validation 由 skill 指导显式执行）
├── skills/                         # 各宿主共享：git-ops / gcam* / validate / review + 显式查询和清理指导
└── config/                         # config.example.json 模板；全局配置在 ~/.devloop/config.json，repo/workspace 可在 .devloop/config.json 就近覆盖
```

---

## 关键约定

1. **领域归属沿 `PR/MR → Repo → Component`**：PR/MR 与 branch 生命周期归 Repo，验证范围与验证结果归 Component；Component 粒度确定执行目录与 Makefile，不等于组件全量：组件内的检查范围按 RepoKit 文件列表和项目 `LINT_FILES` / `TEST_FILES` 契约选择，局部通过不授予全量标记；Workspace 只聚合上下文。不得重新引入“一个 repo 只有一个代码目录”的假设，具体选择与身份语义见 [`CONCEPTS.md`](./CONCEPTS.md)。 Component 目录、language、tools 与 depot 由 RepoKit 提供：TypeScript runtime 直接调用 `@compforge/repokit` 的 `inspect` / `owner`，Python workflow 调用 `compforge-repokit` 的对应 API；RepoKit Go/CLI 负责验证基线、Makefile 检查范围、执行与复用；devloop 负责依赖准备时机（在使用目标 Component 前按需准备其 Depot）；skill 指导 AI 验证并判断结果，两套 runtime 不维护独立 manifest 扫描器。
2. **依赖方向为 `adapters → core → domain/lib`**。Plugin adapter 提供操作入口，负责注册、身份与协议转换。Core 按 `CodingSession`、`ToolCall`、`Change` 和 `Decision` 执行业务规则，宿主名仅作为身份与记录字段。新增 CLI 的既有能力应通过 `core.ts` 接入。Harness runtime 只走 TypeScript，skill 的 Python workflow 通过 `scripts/host.py` 识别 shell 会话。
3. **状态源提供事实，Board 决定组织和投递，guard 读取 live truth**：AGENTS.md 是文字知识源，`.devloop/` 是结构化运行态；Repo、Branch、WorkingTree 与 Session 状态按归属和写入者隔离，验证执行与历史归 RepoKit，devloop 不保存或读取旧验证戳。Board 按 Harness/session 保存派生的 Note 文本快照与待消费更新，不作为业务事实源，也不参与硬门禁判定。详见 [`docs/board.md`](./docs/board.md) 与 [`CONCEPTS.md`](./CONCEPTS.md)。
4. **生命周期动作走唯一入口，合法例外才软提示**：新工作在编辑前走 `branch.py create`，`domain.branch` 保留 owner/基线策略，创建与携带改动调用 `repocli git branch create`；commit/push 走 `commit_flow`/smart 脚本，普通分支发布调用 `repocli git push` 并核验冻结 commit；rebase 的开发策略由 `rebase.py` 检查，Git 恢复与发布调用 `repocli git rebase`；PR 操作由 skill 指导 AI 直接执行 repocli；checkout 的任务名称、branch 与基线由 `checkout.py` / `domain.worktree` 决定，目标路径由 RepoKit 解析，创建/复用及登记调用 `repocli worktree ensure`；PR 写操作由 AI 直接执行原生 `repocli pr`；全局 `clean` 和单 clone `worktree clean` 的资源维护规则、登记、数量配置和删除动作归 RepoKit，devloop 不传清理回调、不执行删除策略。保护分支、失活分支、guest session 等无合法编辑路径的情况硬拦截，有合法例外的 in-flight PR/MR 只注入提示。具体流程见 [`docs/loop.md`](./docs/loop.md) 与 [`docs/lifecycle-hooks.md`](./docs/lifecycle-hooks.md)。
5. **devloop 产出开发事实，不拥有长期业务 loop 或会话唤醒**：RepoKit 拥有仓库资源维护；devloop 不提供定期扫描、清理 task 或 runner。跨系统持久观察、调度和后续工作仍归 Baton/reqloop；不要在 Plugin 内重建通知 transport、waiter 或 re-arm 流程。

---

## References

- PR 观察、请求协调与回收前置证据：[`docs/pr-observation.md`](./docs/pr-observation.md)

- 一轮循环端到端流程（事件 → hook/script → 状态）：[`docs/loop.md`](./docs/loop.md)
- Board 上下文读模型（事实源 → Board/View → channel/scope/replay policy）：[`docs/board.md`](./docs/board.md)
- devops 生命周期 hook（pre_commit/post_commit，统一工作流 action 与 review 的触发；hook 皆阻塞，异步结果写结构化状态供下一轮或外部控制面观察）：[`docs/lifecycle-hooks.md`](./docs/lifecycle-hooks.md)
- Worktree 操作与依赖准备：[worktree](./skills/git-ops/references/worktree.md)
- 提交期 code-review（signal hook `review`，任意相位由 config 决定：detach 起、审全量 diff、不挡 commit、结果经 Board pull 投递；分支有开放 MR 时机会性发评论到 MR 做历史）：[`docs/code-review.md`](./docs/code-review.md)
- 使用 / 安装 / 配置：[`README.md`](./README.md)
- 共享术语（repo_dir / **component** + default component / 保护分支 / PR 模型 / 验证状态 / `<PLUGIN_ROOT>`）：[`CONCEPTS.md`](./CONCEPTS.md)
- 仓库级（marketplace / 多 CLI）：[`../AGENTS.md`](../AGENTS.md)
- 完整方案与设计决策：plan 文档（开发者本地 `~/.claude/plans/devloop-plugin-0.1.md`）
- Harness adapter 边界与事件映射：[`docs/harness-adapters.md`](./docs/harness-adapters.md)

- [Repository](docs/repository.md)：Component 资源、工具包与开发流程的职责边界。
