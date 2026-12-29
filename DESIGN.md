---
version: 1.0
name: zhongzhong-paper-ink
description: 《种种》唯一视觉权威契约。内容阅读型 + 极简纸墨工具壳：外圈暖灰框架 + 圆角暖白画布 + 墨色字。安静、克制、零废话、零 ChatGPT 玻璃泡。
---

# DESIGN.md — 《种种》设计系统规范

> 本文件是《种种》面向所有 AI 助手与开发者的**唯一视觉权威**（配合样式入口 [`src/wanshi/ui/theme/skeleton.css`](src/wanshi/ui/theme/skeleton.css) 与骨架规则 [`docs/FRONTEND_SKELETON.md`](docs/FRONTEND_SKELETON.md)）。新增或修改任何界面前，必须先遵守本文件。

---

## 1. Visual Theme & Atmosphere（视觉气质）

- **定位**：内容阅读型 + 极简纸墨工具壳。
- **气质**：暖纸、墨字、留白克制、像一册安静可翻阅的书，而不是聊天机器人后台。
- **差异化**：明确区别于 ChatGPT / 通用 AI 模板——**不用**毛玻璃气泡顶栏、**不用**蓝色主色、**不用**渐变背景、**不用**发光与彩色阴影。

---

## 2. Color Palette & Roles（色板与语义令牌）

所有新组件一律只引用 `skeleton.css` 暴露的 `--zz-*` 令牌，自动适配 `素纸`、`夜读`、`雾面` 三套主题：

| Token | 素纸默认参考 | 角色 |
|---|---|---|
| `--zz-chrome` | `var(--chrome, #EBE5DA)` | 桌面外圈暖灰框架 / 侧栏底色 |
| `--zz-canvas` | `var(--canvas, #FCFBF8)` | 主阅读画布 / 弹出卡片 / 浮钮底色 |
| `--zz-ink` | `var(--ink, #161513)` | 主文字、图标、主按钮墨色 |
| `--zz-accent` | `var(--chat-leaf, #B4532A)` | 唯一赭石点缀色（夜读 `#D48262`） |
| `--zz-ink-soft` | `64% --zz-ink` | 次级标题、辅助信息 |
| `--zz-ink-faint` | `42% --zz-ink` | 占位符、禁用文字、极弱元数据 |
| `--zz-wash` | `5% --zz-ink` | 玩家消息气泡底色、hover 轻底 |
| `--zz-wash-strong` | `9% --zz-ink` | active 按下态底色 |
| `--zz-line` | `12% --zz-ink` | 极细描边与分隔线（hairline） |
| `--zz-line-strong` | `22% --zz-ink` | 聚焦态 / 悬停态描边 |

---

## 3. Typography Rules（字体阶梯）

- **双字族分工**：
  - **正文与章节标题**：衬线宋体族（`var(--serif)` / `var(--reading-font)`），保障长文沉浸阅读。
  - **界面壳与控件**：无衬线黑体族（`var(--sans)`），保持工具区利落清晰。
- **核心字号参考**：
  - 章节标题：`clamp(22px, 5vw, 26px)` / `font-weight: 560` / `line-height: 1.5`
  - 故事正文：`var(--reading-size, 17px)` / `font-weight: 400` / `line-height: var(--reading-leading, 1.94)`
  - 界面标题 / 顶栏：`15px–16px` / `font-weight: 560`
  - 控件与按钮：`14px` / `font-weight: 500`
  - 极短状态标签：`12px` / `font-weight: 500`（`tabular-nums`）

---

## 4. Component Stylings（核心组件样式）

- **壳与画布（`StorySurface.vue`）**：桌面外圈 `--zz-chrome`，内嵌圆角 `16px`（`--zz-r-md`）的 `--zz-canvas` 画布；侧栏固定在框架上，不画多余面板边框。
- **顶栏（`ChatHeader.vue`）**：**平贴纸面**，按钮无 `backdrop-filter` 毛玻璃、无胶囊气泡阴影，仅保留悬停/按下微 tint。
- **输入栏（`StoryComposer.vue`）**：
  - 统一为一体化编辑托盘（桌面与移动端同构，**取消**手机端孤立悬浮圆 `+` 按钮），圆角 `14px`，`1px solid var(--zz-line)` 细描边，无阴影，聚焦切换 `--zz-ink` 描边。
  - 发送 / 暂停 / 停止按钮为 `36×36` 圆角方砖（`border-radius: 10px`），**非** ChatGPT 圆形按钮。
  - 工具弹出菜单 `.chat-menu` 为纸墨卡片（`--zz-canvas` + `1px solid --zz-line` + `12px` 圆角 + `--zz-shadow-float`），禁用毛玻璃。
  - `+` 号展开时顺滑旋转 `45deg`（桌面与移动端一致）。
  - 对话与创角输入框默认**不写**啰嗦占位符（禁止「给种种发消息」）。
- **回到底部浮钮（`.story-jump-dock .ed-jump`）**：固定在输入框**右上方**（拇指单手可达区），`40×40` 圆形纸墨浮钮（`--zz-r-pill` + `--zz-shadow-float`），禁止放回右上角顶栏。
- **玩家消息气泡（`.user-message`）**：右对齐，圆角 `18px`，底色 `--zz-wash`，无阴影、无边框。
- **胶囊按钮原语（`.u-btn`）**：全圆角 `--zz-r-pill`，细描边 `--zz-line`，克制 hover/active 反馈。
- **自由流式交互组件（`WidgetBlock.vue`）**：基于 Rust WASM 清洗内核 + 隔离 `iframe` + 节点级 DOM Morphing，不局限为按钮列表。

---

## 5. Layout Principles（布局与留白）

- **桌面端**：左侧栏 `256px` + 右侧圆角白画布（内缩 `8px`），阅读版心 `680px–696px` 居中。
- **移动端**：单列沉浸，顶栏、正文、输入栏三段分离，滚动容器绝不钻到固定控件背后遮挡文字。
- **信息密度**：低噪声、高可读；宁可留白，不用多余说明文案填满屏幕。

---

## 6. Depth & Elevation（圆角阶梯与动效）

- **唯一圆角阶梯**（全站仅用这 6 档）：
  - `--zz-r-xs`: `8px`（侧栏项）
  - `--zz-r-sm`: `12px`（图标按钮、下拉菜单、小卡片）
  - `--zz-r-md`: `16px`（主画布、工具弹层、面板）
  - `--zz-r-lg`: `20px`（弹窗、大卡片）
  - `--zz-r-xl`: `24px`（输入栏外框）
  - `--zz-r-pill`: `999px`（胶囊按钮、圆形浮钮）
- **统一动效与角色化反馈**：仅用 `--zz-ease: cubic-bezier(.4, 0, .2, 1)`，时长 `--zz-dur-fast (150ms)` / `--zz-dur-base (200ms)` / `--zz-dur-slow (300ms)`，**无弹簧曲线**；遵守 `prefers-reduced-motion: reduce`。禁止所有按钮共用同一套 `scale()` 橡皮泥缩放——导航/顶栏只做安静墨洗，发送/主按钮用轻压 `translateY(1px)`，`+` 按钮旋转 `45deg`，回到底部浮钮做向下轻探 `translateY(2px/3px)`。
- **阴影**：仅浮起的操作物使用 `--zz-shadow-float`。

---

## 7. Do's and Don'ts（明确红线）

### Do
- 复用 `StorySurface.vue`、`ChatHeader.vue`、`StoryComposer.vue`、`ConfirmDialog.vue`、`WidgetBlock.vue`。
- 只使用 `--zz-*` 设计令牌，自动兼容素纸 / 夜读 / 雾面三套皮肤。
- 界面文字极简、自明；标签说清的事不再补解释。

### Don't（严禁回退）
- ❌ **严禁**给输入框写「给种种发消息」等 ChatGPT 式占位废话。
- ❌ **严禁**在表单字段下堆砌 AI 啰嗦备注（`<small>` / 解释段落 / 扣费说教）。
- ❌ **严禁**在界面底部堆叠旧创角兜底大按钮（如「重新生成创角表单」「手动创角」）。
- ❌ **严禁**把「回到底部 / 跳转文末」按钮放回右上角顶栏。
- ❌ **严禁**给顶栏或弹出菜单加毛玻璃气泡（`backdrop-filter`）、渐变、光晕、彩色阴影或左竖彩边。
- ❌ **严禁**在正文/阅读页显示滚动进度条或百分比。
- ❌ **严禁**在 `src/wanshi/ui/theme/` 下新增平行 Token 文件。

---

## 8. Responsive Behavior（响应式行为）

- **移动端（`< 960px`）**：单列布局，顶栏精简，导航收进抽屉；回到底部按钮与输入栏底部工具均位于拇指可达区；`+` 工具条锚定在输入栏上方，不遮挡正文最后一行。
- **桌面端（`>= 1024px`）**：外圈暖灰框架 + 固定侧栏 + 圆角白画布双栏结构。

---

## 9. Agent Prompt Guide（给后续 AI 的复用提示）

```text
请严格遵循项目根目录 DESIGN.md 与 src/wanshi/ui/theme/skeleton.css 中的 --zz-* 令牌进行 UI 改动：
1. 风格为「内容阅读型 + 极简纸墨工具壳」，禁止毛玻璃气泡、渐变、光晕、彩色阴影与蓝色主色。
2. 禁止在表单或输入框里添加解释性废话备注与「给种种发消息」占位符。
3. 回到底部/跳转文末必须位于输入框右上方，禁止放回右上角顶栏。
4. 改完必须跑 npm run check 并确保 100% 通过。
```
