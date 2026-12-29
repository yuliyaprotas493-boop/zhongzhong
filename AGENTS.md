# AGENTS.md — 《种种》(zhongzhong) 项目公共规范

## 长期研发指令

你正在开发一个长期维护的正式产品，而不是制作 Demo。每轮工作开始前，读取最新集成源码、产品总纲、现行接口契约及验收记录，确认新需求如何融入现有系统。优先复用和改进已有实现，不得无理由建立重复内核、平行数据源或临时替代方案。允许突破旧架构，但必须同步完成迁移、兼容性处理和受影响模块的回归验证。

以整个产品的可用性为交付标准。新增功能必须接入实际使用入口，使用真实数据，完成从输入到结果的全链路验证。保留所有仍有效的历史功能、约束和测试。独立审查后形成可复现的版本与证据，未通过验收不得冒充完成，也不得作为下一轮稳定基线。

目标与质量标准固定，技术路线自由。禁止为了让演示好看而伪造状态、跳过真实接线、削弱测试或留下无人接管的临时实现。

## 协作方式与必读索引

本仓库所有 AI 助手（Antigravity / Claude Code / Codex / Cursor 等）在新对话开始时请直接遵守以下协作模式，并查阅详细文档：

- **协作方式**：**用户许愿，AI 全权自主实现、实测并超越**。用户用自然语言/结果导向表达需求，AI 自主做技术决策、写代码、跑 `npm run check` 并实机验证，只在涉及推送 GitHub 或重大架构分歧时确认。
- **必读索引**：
  - 自动工作流规则：[`.agents/rules/zhongzhong-workflow.md`](.agents/rules/zhongzhong-workflow.md)
  - 跨会话交接快照：[`AGENT_HANDOFF.md`](AGENT_HANDOFF.md)
  - 工程红线与避坑宪法：[`CONTRIBUTING_AI.md`](CONTRIBUTING_AI.md)
  - **唯一视觉权威（必读）**：[`DESIGN.md`](DESIGN.md)
  - 前端骨架规范（唯一视觉与复用边界）：[`docs/FRONTEND_SKELETON.md`](docs/FRONTEND_SKELETON.md)
  - 前端壳重构规范（第一视觉权威）：[`docs/zz-shell-spec.md`](docs/zz-shell-spec.md)
  - 界面与正文排版规范 v2.1：[`docs/zz-spec-v2.md`](docs/zz-spec-v2.md)
  - 自由流式组件 + Rust WASM 架构：[`docs/FREE_WIDGET_ARCHITECTURE.md`](docs/FREE_WIDGET_ARCHITECTURE.md)
- **每次改动必跑门禁**：`npm run check`（`vue-tsc --noEmit` + `vite build` + 架构不变量自动校验）。
