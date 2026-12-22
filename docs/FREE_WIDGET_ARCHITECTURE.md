# 自由流式交互组件架构设计（Free Streaming Widget + Rust WASM）

## 1. 为什么采用双轨架构
- `zhongzhong v1.3.165` 原有的 `src/wanshi/genui/`（`wanshi-composition`）依赖 23,580 字符的 JSON Schema 词典（`egiProtocol.ts`），对通用模型负担重且限制创意表达。
- 新架构保留 `wanshi-composition` 的历史回放与渲染能力，同时将**自由流式交互组件**（`<<<widget title="...">>> ... <<<end>>>`）作为默认的一等公民供给给模型，提示词从 23,580 字符压至 ~350 字符（降幅 98.5%）。

## 2. 流式零闪烁渲染管线
1. **流式解析（`parser.ts`）**：收到开头围栏立即创建 `WidgetBlock { streaming: true }`，后续逐行原样追加 `code`，闭合或中断时置 `streaming = false`。
2. **Rust WASM 实时清洗（`rust-widget-core/src/lib.rs`）**：
   - `streaming = 1` 时：剥离未闭合 `<script>`、裁掉末尾半截 `<...` 标签、自动闭合未结束的 `<style>`，输出稳定可渲染的 HTML 片段 + 32 位 FNV-1a 哈希。
   - `streaming = 0` 时：原样放行完整 HTML/CSS/SVG/JS。
3. **持久化隔离 `iframe` 增量热更新（`WidgetBlock.vue`）**：
   - `iframe` 只初始化一次壳文档（`sandbox="allow-scripts"`），流式期间按 `requestAnimationFrame` + FNV-1a 哈希去重，通过 `postMessage` 增量更新 `#zz-root`，彻底消除重载闪烁。
   - 自动读取宿主根元素的 CSS 变量（`--ink`、`--paper`、`--line`、`--muted`、`--accent` 等）同步进 `iframe`，让模型画出的任意组件天然融入《种种》纸墨/暗黑主题。
   - 流式结束后自动激活 `<script>`，并提供 `window.zzSend(text)` 双向回传，点击提交后锁定并展示回执摘要，防止重复触发。
