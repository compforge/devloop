# Contributing — 新增 plugin

## 目录约定

每个 plugin 是仓库根的一个子目录（不嵌 `plugins/` 一层）：

```
<plugin-name>/
├── .claude-plugin/plugin.json     # Claude manifest（支持 Claude 时必需）
├── .codex-plugin/plugin.json      # Codex manifest（支持 Codex 时必需）
├── skills/                        # 可选：SKILL.md 子目录
├── commands/                      # 可选：slash 命令
├── adapters/                      # 可选：按宿主组织的操作入口
├── domain/                        # 可选：领域模型、状态变化与生命周期规则
├── lib/                           # 可选：CLI-agnostic 技术能力与外部适配
├── hooks/                         # 可选：hook 脚本 + hooks.json
├── scripts/                       # 可选：shell/python 工具脚本
├── config/                        # 可选：plugin 默认配置
├── README.md                      # 必需：用户文档
└── .version-bump.json             # 可选：多 manifest 同步版本号
```

## 跨 CLI 设计

从用户要完成的操作出发，为每个 plugin 选择接入方式。

- **纯 skill**。在 `skills/` 维护一份内容。按宿主设置 manifest、slash command 或原生 skill 注册，安装路径在入口解析。
- **带运行时的 plugin**。由自己的 core 定义概念、规则、状态和 API。各宿主 adapter 订阅事件、读取参数、调用 core，再把结果转换成宿主响应。业务行为由 core 统一实现。参考 [devloop 的操作 API](devloop/core.ts) 和 [各宿主入口](devloop/docs/harness-adapters.md)。
- **验收**。用实际分发的入口验证支持的操作。对同一操作，检查不同宿主得到一致的业务结果。宿主提供的信号不同，按能力说明差异和降级方式。

## 注册到 marketplace

新 plugin 加好后：
1. 支持 Claude 时，在 `.claude-plugin/marketplace.json` 的 `plugins` 数组追加一项
2. 支持 Codex 时，在 Codex 标准索引 `.agents/plugins/marketplace.json` 的 `plugins` 数组追加一项
3. OpenCode V2 通过 npm `./server` export 与 `plugins` 配置分发，无需额外的 marketplace 索引。仅支持 OpenCode 的 plugin（如 `model-router`）不注册到 Claude/Codex 索引。本地目录同时提供 `server.js` 入口。
4. 更新仓库根 `README.md` 的 plugin 清单

## Hook 编写规范

在对应宿主的 manifest 或原生 plugin API 中注册事件。使用共享 manifest 时，逐一核对各宿主的事件、matcher 和输出协议。测试从注册命令或原生回调进入，覆盖准入决定、成功与失败终态、会话释放。devloop 的进程 hook 采用 fail-open，协议和本地状态异常时返回空 JSON，明确的拒绝按宿主协议返回。
