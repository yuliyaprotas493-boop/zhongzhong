# AGENT_HANDOFF — 《种种》(zhongzhong v1.3.165+)

> 本文件用于跨会话持久化项目记忆。每次新会话开始时先读本文件与 `docs/FREE_WIDGET_ARCHITECTURE.md`，即可立即掌握全仓脉络、用户目标与当前进度。

## 1. 用户核心愿景（北极星）
- **通用模型自由流式交互组件**：无论接入什么通用大模型（Claude / GPT / Gemini / DeepSeek / Qwen 等），都能像甚至超越 ChatGPT 一样，**自由创作任意交互组件**，并且像吐字一样**边生成边流式渲染（零闪烁）**。
- **极简系统提示词、效果不降反升**：把冗长的 JSON 原语词典与重复约束砍到极致，降低首字延迟（TTFT），同时保持叙事质量、账目/存档准确性和玩家自主权。
- **高性能内核（Rust → WebAssembly）**：热路径（流式 HTML/CSS/JS 清洗、半截标签闭合、FNV-1a 变更哈希）由零依赖 Rust 编译为 `.wasm` 承担，避免后期推倒重写。
- **交付纪律**：所有开发与验证先在本地 `C:\Users\雷\.gemini\antigravity\scratch\zhongzhong` 完成并实测通过，**未经用户明确同意不推送到 GitHub**，且**绝不提交任何真实 API 密钥**。
- **审美与壳规范（永久基准：`docs/zz-shell-spec.md` > `docs/zz-spec-v2.md`）**：**Lovable 实测壳（外圈暖灰框架 `--chrome: #F2EFE9` + 内嵌圆角 16px 白画布 `--canvas: #FFFEFB`）× ChatGPT 自由交互组件**——全站胶囊按钮（28/32/36）、圆角阶梯 `8/12/16/20/24/999`、动效统一 `150/200/300/500ms + cubic-bezier(.4,0,.2,1)`（无弹簧）、玩家气泡圆角 18px、桌面 Toast 右下角白卡、**严禁蓝色/渐变/光晕/彩色阴影/左竖彩边**。
- **界面洁癖（永久偏好）**：`ledger`（账目折叠组/单条账目）只在后台静默记账与存档，**不在叙事正文流中显示**；`pendingProse.ts` 与 `App.vue` 双重拦截 `[`、`::`、`#1`、`<<<` 等协议前缀，确保流式期间也零闪现。

## 2. 仓库与版本基线
- **主开发仓库**：`yuliyaprotas493-boop/zhongzhong`（本地路径：`C:\Users\雷\.gemini\antigravity\scratch\zhongzhong`）
- **基线版本**：`v1.3.165`（`9fd1af2`，2026-12-19 00:42 +0800）
- **注意**：私有仓库 `second-chance` 停留在 `v1.3.133`（2026-12-09），**不要在 `second-chance` 上继续开发**。

## 3. 关键架构与文件地图
- **Rust WASM 内核**：
  - 源码：`rust-widget-core/src/lib.rs`（`cargo build --release --target wasm32-unknown-unknown`）
  - 产物：`public/wasm/wanshi_widget_core.wasm`（~17.7 KB，零第三方 crate 依赖）
  - 前端桥接：`src/wanshi/protocol/widgetWasm.ts`（带等价 TS 兜底）
- **自由流式组件渲染**：
  - 组件：`src/wanshi/protocol/WidgetBlock.vue`（v3：持久化隔离 `iframe` + `postMessage` + `rAF` 增量热更新 + 实时注入只读存档 `window.zzState` + 自动继承《种种》主题变量与内置 `.zz-card`/`.zz-btn-primary` 高审美基底 + 一键全屏 + `window.zzSend(text)` 单次提交回执防重）
  - 解析：`src/wanshi/protocol/parser.ts`（支持 `<<<widget title="...">>>...<<<end>>>` 与 ```` ```widget ```` / ```` ```html-ui ```` / ```` ```ui ```` 围栏）
  - 类型与分发：`src/wanshi/types.ts`（`WidgetBlock`）、`src/wanshi/protocol/BlockRenderer.vue`
- **提示词与 GenUI 注入**：
  - 主组装：`src/wanshi/core/prompt.ts`（`genui` 通道）
  - 旧 JSON 原语词典：`src/wanshi/text/egiProtocol.ts`（23,580 字符，已由极简自由组件协议替代供给，但渲染/回放层保留旧 `wanshi-composition` 兼容）
  - 本地测试预设：`src/wanshi/text/defaultCfg.ts`（仅本地测试用，推送前须清空密钥！）

## 4. 验证命令
- 编译 Rust WASM：`cd rust-widget-core && cargo build --release --target wasm32-unknown-unknown`
- 类型检查与生产构建：`npm run build`（`vue-tsc --noEmit && vite build`）
- 本地开发预览：`npm run dev -- --port 5173 --strictPort`
