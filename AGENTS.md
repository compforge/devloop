# devloop

devloop 是跨 CLI 的 plugin marketplace，根目录下每个 plugin 独立交付和演进。`devloop/devloop`
是首个 Plugin，承载开发闭环；`code-taste` 提供设计判断 skill，`quality` 提供基于执行证据的质量
评估 skill，`example` 是占位示例。

---

## 项目定位与边界

devloop 托管聚焦开发者效率的 plugin 集合。本仓库**根层**只负责：

- 多 plugin marketplace 的索引（`.claude-plugin/marketplace.json` 等）
- 跨 plugin / 跨 CLI 的共用约定（`<PLUGIN_ROOT>` 占位、CLI-agnostic 共享路径布局）
- 各 coding CLI 的安装与接入约定

明确**不在本文档展开**的内容：

- 具体 plugin 的设计动机、内部架构、hook 列表、状态文件、配置项 → 见对应 `<plugin>/README.md`
- 整个工作流落地的方案记录（feature 矩阵、版本规划等）→ 见 plan 文档

每个 plugin 独立提供能力和操作入口。纯 skill plugin 共享一份内容，按宿主提供安装入口。
带运行时的 plugin 由自己的 core 定义概念、行为与 API，各 coding CLI 的 plugin adapter
注册宿主操作并调用这些 API。支持范围按实际接入的能力声明，详见 [新增 plugin](CONTRIBUTING.md)。

---

## 代码地图与核心模块

```
devloop/                              # ← 仓库根（marketplace）
│
├── .claude-plugin/marketplace.json   # Claude marketplace 索引
├── .agents/plugins/marketplace.json  # Codex marketplace 索引（Codex 标准路径）
│
├── devloop/                          # plugin: 开发者日常工作流
│   │                                 #   git / MR / lint / test / cwd-aware context / Board / 执行守卫
│   │                                 #   Claude 用 CwdChanged / FileChanged；Codex 用 SessionEnd
│   ├── .claude-plugin/plugin.json    #     Claude manifest
│   ├── .codex-plugin/plugin.json     #     Codex 与 TRAE 共用的 manifest
│   ├── cordis.patch.yml              #     DSH bundle layer（挂载 adapter + 暴露 skills）
│   ├── skills/                       #     共享 skill（包括显式查询和清理指导）
│   ├── commands/                     #     slash commands（Claude、TRAE）
│   ├── core.ts                       #     会话、Board、工具调用和策略 API
│   ├── adapters/                     #     各 coding CLI 的操作入口与协议转换
│   ├── domain/                       #     TS 共享领域模型与状态
│   ├── lib/                          #     TS 共享技术 seam
│   ├── hooks/                        #     command hook 注册、启动入口与 core 策略实现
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

各宿主的接入方式和能力差异见 [devloop adapter](devloop/docs/harness-adapters.md)。

详细：[`devloop/README.md`](./devloop/README.md)（使用向） · [`devloop/AGENTS.md`](./devloop/AGENTS.md)（开发向）。

---

## 关键约定

### 多 CLI 接入

- 带运行时的 plugin 独立拥有自己的 core。业务概念、状态和规则随需求演进，同一能力的所有操作入口调用同一套 API。
- `adapters/<cli>/` 负责注册操作、解释事件与会话身份、转换输入和返回结果。相同协议可以共享转换代码。共享 manifest 时，按每个宿主验证事件注册和执行结果。
- 纯 skill plugin 用 `skills/` 维护同一份内容，按宿主提供 manifest、命令或原生 skill 注册。文档用 `<PLUGIN_ROOT>` 表示安装根，实际路径由 CLI 环境或 adapter 提供。
- 新增 CLI 时，从宿主入口验证工作流。对已有能力，改动应集中在分发、adapter 和契约测试；新增领域能力时先明确 core API。

### 加新 plugin 的流程

1. 新建 `<plugin>/` 子目录
2. 写需要支持的 CLI 的 manifest（`.claude-plugin/plugin.json` 等）
3. 按宿主分发方式注册 marketplace 索引或原生包入口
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
