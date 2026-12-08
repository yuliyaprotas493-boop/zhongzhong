# 功能清单 — 2026-11-30

界面文件：19 个（`find src -name '*.vue' | wc -l` = 19）
功能：11 个 | 后端入口：0 个（纯前端单页应用，没有后端；存档在浏览器本地）

## 清单

### 核心循环：选方向 → AI 写正文
**结论：KEEP** — 可达 5，完成 5，易懂 5，值得 5（均分 5.0）

- **做什么（PROVEN）：** 每轮给 5–7 个方向，用户点一个或自己写一句，AI 接着把故事写下去，正文、五维、账本、图鉴一起更新。`src/wanshi/App.vue:1211`（叙事页）、`src/wanshi/core/engine.ts:463-473`（0 方向重生成与兜底）。
- **界面：** `src/wanshi/App.vue`、`src/wanshi/protocol/BlockRenderer.vue`
- **服务：** `src/wanshi/core/engine.ts`（发送、流式、工具轮、45 秒看门狗）、`src/wanshi/core/prompt.ts`（提示词组装与预算）
- **写入：** `state.messages`（新一轮正文）、`state.stats`（五维）、账本与图鉴（解析器与工具写入）— `src/wanshi/App.vue:650,669`
- **从哪进：** 默认就是叙事页（`activeTab` 默认 `'story'`，`src/wanshi/App.vue:114`）
- **未完成：** 无
- **判断：** 产品的心脏。1 个输入换一章故事，链路完整，失败各有各的文案。

### 创角（5 步 + 选题材 + 开场）
**结论：KEEP** — 可达 5，完成 4，易懂 4，值得 4（均分 4.3）

- **做什么（PROVEN）：** 选一个题材（64 个 + 3 个预设），看 3.25 秒水墨开场，按 5 步定人（出身起点、灵根天赋、姓名与形象、偏好方向、裁决方式），点“落笔定命”开始。`src/wanshi/text/steps.ts:2`（5 步）、`src/wanshi/ui/GenrePicker.vue:26`（选题材）、`src/wanshi/ui/InkOpening.vue:10-13`（3250ms）。
- **界面：** `src/wanshi/App.vue`（山门）、`src/wanshi/ui/GenrePicker.vue`、`src/wanshi/ui/InkOpening.vue`、`src/wanshi/protocol/BlockRenderer.vue`（创角表单）
- **服务：** `src/wanshi/core/engine.ts:276`（开局抽牌）、`src/wanshi/App.vue:771-776`（定案后注册主角与家人进图鉴）
- **写入：** `state.character`（创角答案）、图鉴主角条目与家人条目 — `src/wanshi/App.vue:773,775,776`
- **从哪进：** 山门“开始新的人生”（`src/wanshi/App.vue:1201`）
- **未完成：** 定命按钮在没有灵根标签时禁用（`BlockRenderer.vue:375`），禁用的原因没写出来；开场期间菜单点不了（`InkOpening.vue:396`）。
- **判断：** 创角本身完整，定案就注册主角。但 5 步 + 选题材 + 开场共 7 步才见到第一句故事，入局偏长，见 `02-FLOWS.md` 的入局流程。

### 世界反应：五维 / 账本 / 行囊 / 人物
**结论：KEEP** — 可达 4，完成 4，易懂 4，值得 4（均分 4.3）

- **做什么（PROVEN）：** 修行页展示人物卡、五维、账本、行囊、人物，仙侠题材能点“闭关”起一轮修行。`src/wanshi/ui/pages/XiuxianPage.vue:266`（闭关与行囊按钮）、`src/wanshi/ui/pages/XiuxianPage.vue:330`（五维条点开看说明）。
- **界面：** `src/wanshi/ui/pages/XiuxianPage.vue`
- **服务：** `src/wanshi/core/ledger.ts`（账目合计，只计算不持久化）、`src/wanshi/App.vue:909-916`（`onMeditate` 发起静默修行轮）
- **写入：** 无直接写入（展示页；闭关走核心循环写入）
- **从哪进：** 底部导航“修行”（`src/wanshi/App.vue:1368`）
- **未完成：** 账本只显示最近 6 条（算了 8 条，`XiuxianPage.vue:381`）；未知币种余额只显示“未知”，没解释（`XiuxianPage.vue:373`）；人物列表没有好感数值，只有名字、身份、备注（`XiuxianPage.vue:421`）。
- **判断：** 世界有反应的落点，页面本身完整。缺的两条账和没解释的“未知”是小缺口，不是缺功能。

### 存档管理
**结论：KEEP** — 可达 4，完成 4，易懂 4，值得 5（均分 4.3）

- **做什么（PROVEN）：** 多槽存档：载入、新建、改名、导出、导入、删除、清空。`src/wanshi/ui/pages/SavesPage.vue:199-270`
- **界面：** `src/wanshi/ui/pages/SavesPage.vue`（嵌进设置抽屉的存档子页，`src/wanshi/ui/SettingsPage.vue:722`）
- **服务：** `src/wanshi/core/storage.ts`（多槽，存在 `wanshi.saves.v1` 一个键里）、`src/wanshi/core/saveIo.ts`（导入导出校验，20MB 上限，`saveIo.ts:16`）
- **写入：** `localStorage['wanshi.saves.v1']` — `src/wanshi/text/storageKeys.ts:2`
- **从哪进：** 更多页“存档”卡（`src/wanshi/ui/pages/MorePage.vue:56`）、设置抽屉存档子页（`src/wanshi/App.vue:386-388`）
- **未完成：** 卡片按钮 30px、底部操作 40px（`SavesPage.vue:327,338`）；删除离导出只有 6px（`SavesPage.vue:394`）；删了没有挽回路径（`SavesPage.vue:274-277` 只有确认框）。
- **判断：** 功能全，删末槽会变清空并兜底恢复（`SavesPage.vue:178-183`）。点按目标和删除间距是体验问题，不是缺功能。

### 正文阅读
**结论：FIX** — 可达 4，完成 3，易懂 3，值得 4（均分 3.5）

- **做什么（PROVEN）：** 按章读正文：上下章、章节下拉框、书签、大事记、阅读设置（字号、行距、亮度、单手模式）、沉浸模式。`src/wanshi/ui/pages/ReaderPage.vue:322`
- **界面：** `src/wanshi/ui/pages/ReaderPage.vue`
- **服务：** `src/wanshi/core/chapters.ts`（3000 字一章，`chapters.ts:6`）
- **写入：** 阅读位置（滚动停 180ms 后写 localStorage，`ReaderPage.vue:106`）、手动书签（与自动位置分开存，`ReaderPage.vue:55`）
- **从哪进：** 底部导航“正文”（`src/wanshi/App.vue:1369`）
- **未完成：** 章节下拉框只有“第 01 回”编号，没有标题（`ReaderPage.vue:408`）；进度条只显示本章百分比，不是整卷（`ReaderPage.vue:464`）；大事记浮层没有可见的关闭按钮（`ReaderPage.vue:22`）；空态没有动作（`ReaderPage.vue:350`）；1100px 以下目录和阅读工具全藏起来（`ReaderPage.vue:612`）。
- **判断：** 读的功能全，找章的路断了：没标题的下拉框认不出是哪一章，手机上目录又藏起来了。

### 图鉴
**结论：FIX** — 可达 4，完成 3，易懂 3，值得 4（均分 3.5）

- **做什么（PROVEN）：** 浏览、搜索、筛选图鉴条目，人物按品级成画廊，点开是翻卡详情、可缩放的图库。`src/wanshi/ui/TujianBoard.vue:186-218`
- **界面：** `src/wanshi/ui/TujianBoard.vue`、`src/wanshi/ui/pages/TujianPage.vue`（13 行外壳，只挂 TujianBoard）
- **服务：** `src/wanshi/core/tujian.ts`（图鉴数据层，上限 300 条，`tujian.ts:295`）、`src/wanshi/core/tools.ts`（`tj_upsert_entry` 注册工具）
- **写入：** 图鉴条目（模型调工具注册；程序侧每轮后从账本块提取注册，`src/wanshi/App.vue:648`）
- **从哪进：** 底部导航“图鉴”（`src/wanshi/App.vue:1370`）
- **未完成：** 远程图片没有加载失败兜底（`alt=""`，无 `@error`，`TujianBoard.vue:220,268,289,318`）；空态没有动作（`TujianBoard.vue:416-420`）；卡片上的“已录 N 项”是整类的数，不是这张卡的数（`TujianBoard.vue:231`）；手机上分类 chips 横向滚、无滚动提示（`TujianBoard.vue:730-740`）。
- **判断：** 浏览与详情都全。图片挂了没兜底、空态没动作、手机上 chips 藏起来了，这三处要修。

### 设置 / 接口配置
**结论：FIX** — 可达 4，完成 4，易懂 3，值得 4（均分 3.8）

- **做什么（PROVEN）：** 设置抽屉，子页导航：接口、模型、主题、背景、图片、关于、版本、导演审计、导演日志。接口可增删改、测连接、设为当前。`src/wanshi/ui/SettingsPage.vue:35`
- **界面：** `src/wanshi/ui/SettingsPage.vue`
- **服务：** `src/wanshi/core/storage.ts`（接口档 `wanshi.apis.v1`、主题 `wanshi.theme.v1`）、`src/wanshi/core/engine.ts:190-193`（未配接口的硬门）
- **写入：** `localStorage['wanshi.apis.v1']`、`localStorage['wanshi.theme.v1']`、`localStorage['wanshi.background.v1']` — `src/wanshi/text/storageKeys.ts:2`
- **从哪进：** 山门“设置”（`src/wanshi/App.vue:1205`）、叙事页设置工具（`src/wanshi/App.vue:1236`）、更多页“设置”卡
- **未完成：** 模型占位文案是已下架的 `gpt-6.1-terra`（`SettingsPage.vue:511`）；世界设定入口被藏起来（`SettingsPage.vue:70`）；手机上 88vh 抽屉里再套一个滚动区，两层滚动（`paper-ink.css:2360-2361`、`styles.css:52-54`）；删接口、清空存档没有挽回路径（`SettingsPage.vue:587,724`）。
- **判断：** 配置链路完整，测连接给耗时，主题即时生效。文案过期、世界设定被藏、手机双层滚动是三处要修的。

### 更多（枢纽）
**结论：FIX** — 可达 5，完成 3，易懂 3，值得 3（均分 3.5）

- **做什么（PROVEN）：** 5 张卡片：存档、设置、导出、世界设定、关于，外加清空存档的说明块。`src/wanshi/ui/pages/MorePage.vue:56-61`
- **界面：** `src/wanshi/ui/pages/MorePage.vue`
- **服务：** 无（纯导航页，动作走 `src/wanshi/App.vue:1371-1376` 的事件）
- **写入：** 无（清空走 App 级确认框，`src/wanshi/App.vue:1120`）
- **从哪进：** 底部导航“更多”（`src/wanshi/App.vue:1400`）
- **未完成：** “关于”卡片打开的是设置根列表，不是关于子页（`MorePage.vue:60`）；“世界设定”卡片打开的是死功能（`MorePage.vue:59`）；清空按钮贴在导出指引文字旁边（`MorePage.vue:83-86`）；存档数取数失败时静默归零（`MorePage.vue:38-40`）。
- **判断：** 5 张卡 2 张走错地方。枢纽页的活就是指路，指错路就是功能没做完。

### 图片生成 / 附图
**结论：FIX** — 可达 4，完成 3，易懂 3，值得 3（均分 3.3）

- **做什么（PROVEN）：** 每轮最多附 9 张图，压缩到 800px JPEG（`src/wanshi/App.vue:850,875,876`）；模型能调 `tj_generate_image` 给图鉴条目生图；人物头像加载失败 fallback 成图标（`src/wanshi/ui/pages/XiuxianPage.vue:290`）。
- **界面：** `src/wanshi/App.vue`（输入框旁的加号菜单与相机）、`src/wanshi/ui/pages/XiuxianPage.vue`（头像）
- **服务：** `src/wanshi/core/imageEligibility.ts`（生图门槛：5 个事件、每项 ≥8 字，`imageEligibility.ts:6,14`）、`src/wanshi/core/tools.ts`（`tj_generate_image`）
- **写入：** 图片以 `data:image/` 存进消息（`src/wanshi/App.vue:875`）
- **从哪进：** 输入框旁的加号（`src/wanshi/App.vue:1336`）
- **未完成：** 内嵌浏览器里选图打不开时，只给一句“请用系统浏览器打开本页再附图”（`src/wanshi/App.vue:893-895`）；只附图不写字时，图片静默并入上一条消息，不起新轮（`src/wanshi/App.vue:816-831`）；生图门槛对用户不可见。
- **判断：** 附图链路通，生图有门槛。内嵌浏览器打不开选图、纯附图静默合并，这两处用户会摸不着头脑。

### 导演审计 / 日志
**结论：CUT** — 可达 2，完成 2，易懂 2，值得 2（均分 2.0）

- **做什么（PROVEN）：** 只读的导演审计日志列表：总数、通过率、`wouldBlock` 数，每条有状态、检查项、原因、证据。`src/wanshi/ui/pages/DirectorLogPage.vue:29-32`
- **界面：** `src/wanshi/ui/pages/DirectorLogPage.vue`（嵌进设置抽屉，`src/wanshi/ui/SettingsPage.vue:669`）
- **服务：** `src/wanshi/core/directorCompliance.ts`（审计）、`src/wanshi/core/directorLog.ts`（日志读写）
- **写入：** 无（只读）
- **从哪进：** 设置 → 导演审计 → 审计日志（`src/wanshi/ui/SettingsPage.vue:662`），3 层深
- **未完成：** `wouldBlock` 没翻译，中英文混在一句里（`DirectorLogPage.vue:30,34`）；进页不重读，只有“刷新”才更新（`DirectorLogPage.vue:5,27`）；条目全量渲染，没分页没上限（`DirectorLogPage.vue:33`）；看了没法处理，没有下一步。
- **判断：** 这是内部诊断，不是给用户看的功能。审计可以在后台继续跑，但这个查看页不该放在用户设置里。
- **如果 CUT，要清掉的税：** `src/wanshi/ui/pages/DirectorLogPage.vue`（56 行）+ 设置里“审计日志”一行（`SettingsPage.vue:662,669`）+ `Page` 类型里的 `'director-log'`（`SettingsPage.vue:35`）。后台审计（`directorCompliance.ts`、`directorLog.ts`、每轮的 `auditDirectorTurn` 调用）不动，继续跑。

### 世界设定
**结论：CUT** — 可达 2，完成 1，易懂 1，值得 1（均分 1.3）

- **做什么（PROVEN）：** 本该是给 AI 加世界设定（山川、人物、规矩）。实际上：入口从设置根列表藏起来了（`src/wanshi/ui/SettingsPage.vue:70`），引擎收到的世界设定被写死成空数组（`src/wanshi/App.vue:704`），但更多页还留着一张“世界设定”卡能直达设定页（`src/wanshi/ui/pages/MorePage.vue:59`）。
- **界面：** `src/wanshi/ui/SettingsPage.vue`（world、world-detail、world-add 三个子页，`SettingsPage.vue:35`）
- **服务：** `src/wanshi/core/storage.ts`（`getWorlds`，存 `wanshi.worlds.v1`）
- **写入：** `localStorage['wanshi.worlds.v1']` — `src/wanshi/text/storageKeys.ts:2`（写了，但引擎不读）
- **从哪进：** 只有更多页“世界设定”卡（`src/wanshi/ui/pages/MorePage.vue:59`）；设置根列表里没有入口
- **未完成：** 全部。UI 能建设定，引擎永远收不到，等于没做。
- **判断：** 典型的半接线功能：界面接受输入，另一头没接。用户建了设定，以为生效了，实际什么都没发生。接通要补一整条生效链，删掉只动入口和卡片。
- **如果 CUT，要清掉的税：** 设置页的 world / world-detail / world-add 三个子页（`SettingsPage.vue:35` 的类型、`:593` 的模板、`:219-220` 的 `worldSummary`）、更多页“世界设定”卡（`MorePage.vue:59`）、存储键 `wanshi.worlds.v1`（`storageKeys.ts:2`）、`storage.ts` 里的 `getWorlds`。`App.vue:704` 那行 `engine.getWorlds = () => []` 随之一并清掉。

## 孤儿

没有完全没入口的界面。11 个评审单元都有路由（`App.vue` 的 `screen` / `activeTab` 状态机，或设置抽屉的子页导航）。但有两个半孤儿：

- **世界设定页**：设置根列表里没有入口，只有更多页一张卡能进（`MorePage.vue:59` 对 `SettingsPage.vue:70`）。入口藏了一半。
- **导演日志页**：藏在设置三层深处（`SettingsPage.vue:662`），没有别的路能进。

## 重叠

- **“关于”与设置根列表重叠**：更多页“关于”卡打开的是设置根列表（`MorePage.vue:60`），和“设置”卡去的是同一个地方。两张卡，一个目的地。“关于”该有自己的子页，或者这张卡就该下掉。
- **修行页人物栏与图鉴人物重叠**：修行页有人物列表（名字、身份、备注，`XiuxianPage.vue:421`），图鉴也有人物画廊（`TujianBoard.vue:186-218`）。两处都是“认识的人”，但修行页不显示好感数，图鉴不显示关系备注。建议：人物只留一处详情（图鉴），修行页只留名字和一句话近况，点名字跳图鉴。
- **存档入口重叠（三处指同一页）**：山门、更多页、设置抽屉都能进存档页。这是按规矩来的（一功能一容器，入口可以多），不算问题，留着。
