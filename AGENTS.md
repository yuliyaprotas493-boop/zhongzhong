# AGENTS.md — 《种种》(zhongzhong) 项目公共规范

本仓库所有 AI 助手（Antigravity / Claude Code / Codex / Cursor 等）在新对话开始时请直接遵守以下协作模式，并查阅详细文档：

- **协作方式**：**用户许愿，AI 全权自主实现、实测并超越**。用户用自然语言/结果导向表达需求，AI 自主做技术决策、写代码、跑 `npm run check` 并实机验证，只在涉及推送 GitHub 或重大架构分歧时确认。
- **必读索引**：
  - 自动工作流规则：[`.agents/rules/zhongzhong-workflow.md`](.agents/rules/zhongzhong-workflow.md)
  - 跨会话交接快照：[`AGENT_HANDOFF.md`](AGENT_HANDOFF.md)
  - 工程红线与避坑宪法：[`CONTRIBUTING_AI.md`](CONTRIBUTING_AI.md)
  - 前端壳重构规范（第一视觉权威）：[`docs/zz-shell-spec.md`](docs/zz-shell-spec.md)
  - 界面与正文排版规范 v2.1：[`docs/zz-spec-v2.md`](docs/zz-spec-v2.md)
  - 自由流式组件 + Rust WASM 架构：[`docs/FREE_WIDGET_ARCHITECTURE.md`](docs/FREE_WIDGET_ARCHITECTURE.md)
- **每次改动必跑门禁**：`npm run check`（`vue-tsc --noEmit` + `vite build` + 架构不变量自动校验）。
