# 《种种》前端骨架规范（唯一执行边界）

> 本文把「内容阅读型 + 极简纸墨壳」收口为明确规则，防止不同 AI 或会话各自发明风格、重复手写控件。

## 1. 整体设计风格
- **定位**：内容阅读型 + 极简纸墨工具壳（外圈暖灰框架 + 圆角暖白画布 + 墨色字）。
- **气质**：安静、克制、可读性强。
- **严禁**：毛玻璃气泡顶栏、蓝色主色、渐变背景、发光/光晕、彩色阴影、框套框、左侧竖彩条、旧创角兜底大按钮堆叠。

## 2. 技术方案与 UI 原语
- **技术栈**：Vue 3 + TypeScript + Vite + Rust WASM 流式组件内核（`rust-widget-core/`）。
- **基础原语**：所有页面必须复用现有原语，禁止另造平行控件：
  - 壳与布局：`src/wanshi/ui/edition/StorySurface.vue`、`ChatHeader.vue`、`StoryComposer.vue`
  - 弹窗/确认：`src/wanshi/ui/ConfirmDialog.vue`
  - 图标：`src/wanshi/ui/icons/`（基于 `lucide-vue-next`）
  - 自由交互组件：`src/wanshi/protocol/WidgetBlock.vue`
- **复用规则**：同类 UI 结构出现超过 2 次，必须抽成复用组件，禁止复制粘贴。

## 3. 目录与模块边界
- `src/wanshi/core/`：纯业务逻辑、存档、人物线、上下文检索（不碰 DOM）。
- `src/wanshi/protocol/`：流式协议解析与沙箱交互组件。
- `src/wanshi/ui/edition/`：核心阅读/对话壳组件。
- `src/wanshi/ui/pages/`：独立页面（阅读、图鉴、存档、更多等）。
- `src/wanshi/ui/theme/`：样式系统。**禁止**新增平行 Token 文件，新样式统一走 `skeleton.css` 暴露的 `--zz-*` 变量。

## 4. 统一 Design Token 与主题规则
唯一权威入口：`src/wanshi/ui/theme/skeleton.css`（在 `src/runtime.ts` 最后导入，确保最终生效）。
- 色彩：`--zz-chrome`、`--zz-canvas`、`--zz-ink`、`--zz-ink-soft`、`--zz-ink-faint`、`--zz-wash`、`--zz-wash-strong`、`--zz-line`、`--zz-line-strong`（自动跟随素纸 / 夜读 / 雾面主题）。
- 圆角阶梯：`--zz-r-xs (8)` / `--zz-r-sm (12)` / `--zz-r-md (16)` / `--zz-r-lg (20)` / `--zz-r-xl (24)` / `--zz-r-pill (999)`。
- 动效：`--zz-ease: cubic-bezier(.4, 0, .2, 1)`，时长 `150ms / 200ms / 300ms`。
- 阴影：`--zz-shadow-float`（仅用于浮起的操作物）。

## 5. 交互与验收门禁
- 阅读/对话中「回到底部/跳转文末」必须位于输入框右上方（拇指可达区），**严禁**放回右上角顶栏。
- 每次改动必跑 `npm run check`（`vue-tsc --noEmit` + `vite build` + 架构不变量 + `102` 项故事测试全部通过）。
