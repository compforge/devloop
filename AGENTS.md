# devloop

devloop 是跨 CLI 的 plugin marketplace，根目录下每个 plugin 独立交付和演进。`devloop/devloop`
是首个 Plugin，承载开发闭环；`code-taste` 提供设计判断 skill，`quality` 提供基于执行证据的质量
评估 skill，`example` 是占位示例。

---

## 项目定位与边界

devloop 托管聚焦开发者效率的 plugin 集合。本仓库**根层**只负责：

- 多 plugin marketplace 的索引（`.claude-plugin/marketplace.json` 等）
- 跨 plugin / 跨 CLI 的共用约定（`<PLUGIN_ROOT>` 占位、CLI-agnostic 共享路径布局）
- 多 CLI 接入位置约定（Claude / Codex / DeepSeek Harness / opencode / Antigravity）

明确**不在本文档展开**的内容：

- 具体 plugin 的设计动机、内部架构、hook 列表、状态文件、配置项 → 见对应 `<plugin>/README.md`
- 整个工作流落地的方案记录（feature 矩阵、版本规划等）→ 见 plan 文档

当前实施范围：`devloop` 支持 Claude Code、Codex、TRAE CLI、DeepSeek Harness、OpenCode V2 与 Antigravity CLI。Claude、Codex、TRAE 和 Antigravity 通过进程 hook adapter 接入（TRAE 复用 `.codex-plugin` manifest 与 Claude 风格协议，靠 `__PLUGIN_DIR__` 替换在运行时识别为独立 `trae` 身份，详见 `devloop/docs/harness-adapters.md#trae-cli`）；DSH bundle 同时挂载原生 Cordis adapter 并暴露包内 skills。各宿主共用 TypeScript Board、state、tool projection 与 policy。skill 调用的 Git/review 脚本继续使用 Python。OpenCode V2 通过 npm `./server` 入口加载原生 adapter，并注册同一组 skills；不依赖 marketplace 索引。

---

## 代码地图与核心模块

```
devloop/                              # ← 仓库根（marketplace）
│
├── .claude-plugin/marketplace.json   # Claude marketplace 索引
├── .agents/plugins/marketplace.json  # Codex marketplace 索引（Codex 标准路径）
│
├── devloop/                          # plugin: 开发者日常工作流（Claude + Codex + DSH + OpenCode V2）
│   │                                 #   git / MR / lint / test / cwd-aware context / Board / 执行守卫
│   │                                 #   Claude 用 CwdChanged / FileChanged；Codex 用 SessionEnd
│   ├── .claude-plugin/plugin.json    #     Claude manifest
│   ├── .codex-plugin/plugin.json     #     Codex manifest（hooks 指向 hooks.codex.json）
│   ├── cordis.patch.yml              #     DSH bundle layer（挂载 adapter + 暴露 skills）
│   ├── skills/                       #     共享 skill（包括显式查询和清理指导）
│   ├── commands/                     #     slash commands（Claude 端）
│   ├── adapters/                     #     Claude/Codex hook dialect + DSH/OpenCode 原生 adapter
│   ├── domain/                       #     TS 共享领域模型与状态
│   ├── lib/                          #     TS 共享技术 seam
│   ├── hooks/                        #     TS policy/runtime 与 hook manifests
│   ├── scripts/                      #     skill-owned Python workflow 及其私有 domain
│   ├── config/                       #     用户配置模板（config.json：workspaces / lifecycle / review）
│   └── README.md / AGENTS.md / CONCEPTS.md
│
├── code-taste/                       # plugin: 架构、边界、命名与可维护性判断（skill-only）
│   ├── .claude-plugin/plugin.json    #     Claude manifest
│   ├── .codex-plugin/plugin.json     #     Codex manifest
│   ├── skills/code-taste/            #     共享 skill 与分层 references
│   └── README.md
│
├── quality/                          # plugin: 基于项目真实测试资产的质量评估（skill-only）
│   ├── .claude-plugin/plugin.json    #     Claude manifest
│   ├── .codex-plugin/plugin.json     #     Codex manifest
│   ├── Makefile                      #     skill 资产 lint/test 入口
│   ├── scripts/ 与 tests/             #     静态资产校验器及回归用例
│   ├── references/environment.md     #     E2E / Perf 共用的 Target、Runner、连接与准备契约
│   ├── skills/e2e/                   #     操作项目已有 E2E 能力，并渐进补充项目自有覆盖
│   ├── skills/perf/                  #     操作项目已有压力/容量能力，并解释或比较运行证据
│   ├── skills/trajectory/            #     评估 Agent 轨迹并组织效果/成本调优
│   └── README.md
│
├── example/                          # plugin: 占位演示，证明这是多 plugin marketplace
│   ├── .claude-plugin/plugin.json    #     Claude ✅
│   ├── .codex-plugin/plugin.json     #     Codex  ✅
│   └── commands/hello.md
│
├── scripts/                          # 仓库级工具脚本（跨 plugin），如版本号 bump
│   ├── bump_plugin_version.py        #   被 `make bump-version` 调用
│   ├── check_marketplace.py           #   marketplace 索引校验
│   └── tests/                         #   仓库级校验器回归用例
├── Makefile                          # marketplace 校验与 check-all 聚合入口
├── AGENTS.md                         # 本文档（仓库级）
├── README.md                         # 用户向 marketplace 总览（安装方式）
└── CONTRIBUTING.md                   # 新 plugin 接入规范
```

**CLI 范围差异**：`devloop` 当前支持 Claude Code、Codex、TRAE CLI、DSH、OpenCode V2 与 Antigravity CLI。`skills/` 共享；`commands/` 仍是 Claude 风格 slash command 入口（TRAE 复用同一插件布局，也能加载这些 markdown 命令），Codex 无同构 slash command，主要由 skill 名 + bundled hooks 作为入口；TRAE 与 Codex 共用 `.codex-plugin` manifest 和 `hooks.codex.json`，运行时靠 `__PLUGIN_DIR__` 替换判别宿主；DSH bundle 暴露同一组 skills，并加载 `@compforge/devloop/dsh`。仓库操作由共享 skill 指导 AI 直接执行 repocli，plugin 不启动定期对账进程。OpenCode V2 通过 npm `./server` 入口和 `plugins` 配置接入，adapter 注册共享 skills。

详细：[`devloop/README.md`](./devloop/README.md)（使用向） · [`devloop/AGENTS.md`](./devloop/AGENTS.md)（开发向）。

---

## 关键约定

### `<PLUGIN_ROOT>` 占位符（跨 plugin 通用）

按"谁来解析"分两层处理，两层都不需要为新 CLI 做 sed：

**(1) 配置文件层（CLI 解析）**——`hooks/hooks.json` / `plugin.json` 这种由 CLI 直接读取的配置文件：

- 命令字符串里**统一写 `${CLAUDE_PLUGIN_ROOT}`**（`hooks/hooks.codex.json` 例外：Codex/TRAE 共用，命令前缀用 `__PLUGIN_DIR__` 向 runtime 传递 hooks 目录，见下）。
- Claude Code 原生认这个占位符；Codex 提供 `PLUGIN_ROOT` 作为标准名，同时保留 `CLAUDE_PLUGIN_ROOT` / `CLAUDE_PLUGIN_DATA` 作为兼容别名；TRAE CLI 与 Codex 同构，也认 `${PLUGIN_ROOT}` / `${CLAUDE_PLUGIN_ROOT}`，并额外在 hook 命令执行前把裸 token `__PLUGIN_DIR__` 替换为 hooks 文件所在目录的绝对路径（Codex 不替换）。
- Codex 还额外提供 `PLUGIN_DATA`（可写数据目录）供插件持久化状态。
- Claude 使用 `hooks/hooks.json`，Codex 与 TRAE 共用 `hooks/hooks.codex.json`；两个 manifest 显式选择 Harness 身份，并进入同一套 TypeScript runtime/core。codex manifest 每条命令带 `DEVLOOP_HARNESS=codex DEVLOOP_HOOKS_DIR="__PLUGIN_DIR__"`，runtime 据「codex + 绝对路径 HOOKS_DIR」把 TRAE 改判为 `trae`（见 `devloop/adapters/hook-payload.ts` 的 `resolveProcessHarness`）。

**(2) 文档/SKILL.md 层（AI 解析）**——人写给 AI 看的 markdown：

- 写 `<PLUGIN_ROOT>` 占位，AI 执行时按当前 CLI 映射到实际 env 变量值。
- Claude → `${CLAUDE_PLUGIN_ROOT}`；Codex / TRAE → `${PLUGIN_ROOT}`（`CLAUDE_PLUGIN_ROOT` 亦可用，为兼容别名）。

加新 CLI 时：配置文件层多半零改动（如果新 CLI 也兼容 `CLAUDE_PLUGIN_ROOT`），文档层在 AI 提示词里多列一行映射即可。

### CLI-agnostic 共享路径布局

每个 plugin 内部建议以下目录跨 CLI 共享：

- `<plugin>/skills/`、`<plugin>/commands/`：内容 CLI 无关
- `<plugin>/domain/`：TypeScript 领域模型、状态变化与生命周期规则；归属看领域事实的 owner
- `<plugin>/lib/`：TypeScript 跨入口技术能力和外部适配，不放领域对象
- `<plugin>/hooks/`：TypeScript 事件 adapter，依赖 `domain/lib`
- `<plugin>/scripts/`：skill-owned workflow；允许保留 Python 及其私有辅助包，但 Harness runtime 不得依赖它

Codex 与 Claude 的 command hook 都使用 stdin/stdout JSON，但支持事件和 payload 细节不能靠猜测合并；manifest 显式设置 Harness 身份，adapter 再映射到共享 TypeScript core。OpenCode V2 使用 `adapters/opencode/index.ts` 隔离原生 hooks 与请求级上下文协议。

### 加新 plugin 的流程

1. 新建 `<plugin>/` 子目录
2. 写需要支持的 CLI 的 manifest（`.claude-plugin/plugin.json` 等）
3. 在每个 CLI 的 `marketplace.json` 追加一项
4. 写 `<plugin>/README.md`，至少包含：能做什么、安装、配置、限制
5. 遵守 `<PLUGIN_ROOT>` 与共享路径布局约定

### 改动 plugin 后：bump 版本号

影响用户体验的 plugin 改动，跑 `make bump-version PLUGIN=<name>`（详见 `make help`）——否则 `/plugin update` 拉不到新版。

---

## References

- `model-router/`：独立的 OpenCode V2 模型路由插件；Decisions 分类与三档模型映射，入口和边界见 `model-router/AGENTS.md`。
- 各 plugin 使用 / 安装 / 配置：`<plugin>/README.md`
- 各 plugin 设计与开发：`<plugin>/AGENTS.md`
- 各 plugin 内跨 skill 共享术语：`<plugin>/CONCEPTS.md`（若有）
