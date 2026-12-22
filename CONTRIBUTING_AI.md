# CONTRIBUTING_AI — 《种种》AI 工程师协作宪法

> **任何刚接手本仓库的 AI（Claude / Gemini / GPT / Codex）在写第一行代码前，必须先读完本文件与 `AGENT_HANDOFF.md`。**
> 每次改动完成后，必须运行 `npm run check` 且全部 `[PASS]` 才能交付。

## 1. 铁律（绝不可踩的 6 条历史深坑）
1. **绝不在模块顶层对提示词做硬编码字符串切片并 `throw`**
   - 教训：`fallbackPrompt.ts` 曾经因为 `CORE_CONTRACT` 改了标题就在模块加载时同步 `throw`，瞬间炸毁设置页和书写引擎。
   - 规矩：任何提示词裁剪必须安全降级（返回空串或默认短句），绝不抛未捕获异常。
2. **绝不让后台协议字在流式或终态露进小说正文**
   - `ledger`（账目）只在后台静默记账，不在叙事正文流显示（`App.vue` `showStoryBlock`）。
   - `pendingProse.ts` 与 `App.vue` 双重拦截 `[`、`［`、`【`、`::`、`#1`、`<<<`、```` ``` ````，保证流式期间零闪现。
   - `parser.ts` 必须接住多行 `[卷宗]` 续行（`名称：描述`、`#1 钩子`）与残缺 `:: ` 计划行。
3. **自由流式组件必须宽容解析 + 节点级 DOM Morphing**
   - 模型会手滑把 `<<<widget title="...">>>` 写成 `<<widget ...>>` 或带中文引号 `“”`；`parser.ts` 必须兼容 `<{2,3}` 与 `>{2,3}` 及 ```` ```widget ```` 围栏。
   - `WidgetBlock.vue` 必须使用持久化隔离 `iframe` + Rust WASM（`public/wasm/wanshi_widget_core.wasm`）清洗 + `morphNode` 节点级增量更新，严禁流式期间重载 `iframe` 或整块重建 `innerHTML`。
4. **审美方向：现代 ChatGPT / Apple 极简高级感，绝不按题材强行古风/纸墨/土黄**
   - 全题材统一采用现代无衬线排版、干净纯白/深灰层次、极轻阴影与克制语义色；
   - 鼓励模型按场景自由创作多样化动态组件（SVG 折线图/面积图/雷达图、交互关系网、空间简图、实时滑块模拟器），拒绝每轮只出按钮列表。
5. **修改创角阶段逻辑时，必须同时检查 `creationRequestContract.ts`、`App.vue` 的 `onBlockSend` 与 `creationRecoveryVisible`**
   - 任何时候都必须允许自由流式组件 `widget` 在创角阶段通过 `window.zzSend` 直接推进进入第一章。
6. **密钥与推送纪律**
   - 推送 GitHub 前必须确认 `src/wanshi/text/defaultCfg.ts` 中无真实 `sk-` 密钥。
   - 未经用户明确要求，只在本地完成并验证，不主动 `git push`。

## 2. 一键验收命令
```powershell
# 全仓类型检查 + 生产打包 + 架构不变量门禁（每次改动必跑）
npm run check

# 重新编译 Rust WASM 自由组件内核（仅改动 rust-widget-core/ 时需要）
cd rust-widget-core && cargo build --release --target wasm32-unknown-unknown
Copy-Item target\wasm32-unknown-unknown\release\wanshi_widget_core.wasm ..\public\wasm\wanshi_widget_core.wasm -Force
```
