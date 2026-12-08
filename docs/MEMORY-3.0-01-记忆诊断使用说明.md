# MEMORY-3.0-01 记忆诊断使用说明

统一诊断快照：把一次 AI 请求的召回、过滤、事实投影、人物摘要与分区预算汇成一份可导出的 JSON。**默认关闭，不改变召回算法、排序、AI 行为或剧情文本。**

## 一、实机开启（浏览器控制台）

打开开发者工具 Console，跑几局真实剧情前输入：

```js
__wanshiMemory.on()        // 开启（联动既有 setRecallDebug(true)：同时输出 console.debug）
```

正常游戏若干回合后，随时读取或导出：

```js
__wanshiMemory.report()    // 最近一轮快照（对象，控制台可展开）
copy(__wanshiMemory.export())  // 导出 JSON 字符串到剪贴板，粘贴保存为 .json
__wanshiMemory.off()       // 关闭（清空快照，恢复默认）
```

`on/off` 幂等；关闭后不再生成快照，不保留陈旧数据。Node 测试环境无 `window`，安装入口为空操作。

## 二、快照字段对照（10 项要求）

| 要求 | 字段 |
|---|---|
| 当前回合标识 | `reqId`（与 engine 请求标识一致）、`at` |
| 本轮识别实体 | `terms` |
| 参与检索事件数 | `events.total` / `events.usable` |
| 最终召回数 | `events.recalled` |
| 每条召回事件 ID/类型/重要性/层级 | `recalled[]`（`id`/`kind`/`importance`/`tier`/`reason`） |
| 未召回主要过滤原因 | `dropped[]`（预算整行丢弃）+ `events.voidFiltered`/`tierFiltered`/`budgetDropped` |
| 事实投影与冲突状态 | `facts`（`topics`/`injected`/`pendingConflicts`/`hints`/`anomalies`/`budgetDropped`/`chars`） |
| 人物摘要注入情况 | `digest`（`injected`/`chars`/`people`/`events`） |
| 各分区预算/使用/剩余 | `sections[]`（`name`/`budget`/`chars`/`remaining`/`over`） |
| 被预算排除内容及原因 | `excluded`（`rules`/`worlds`/`chronicle`/`clippedWorlds`/`events`），每条含 `name`+`reason` |

辅助字段：`injection.totalChars` 与 `injection.markers`（各分区标题是否真的出现在注入内容中的布尔校验）；`aborted`（本轮是否 abort/超时/异常未完成）。

## 三、隐私与安全

- 快照**不含** prompt 全文、世界设定正文、事件摘要、API Key、聊天原文；只含 ID、计数、枚举类型、召回/排除原因文本与实体名（游戏内人物/物品注册名）。
- 诊断旁路不影响请求体与召回排序：专项测试以开/关诊断构建同一状态，system prompt 与 RecallReport 均字节级一致。
- 多轮不串线：每轮 `begin` 用新 `reqId` 清空上一轮快照；Abort 轮标记 `aborted:true`，下一轮重建快照不继承。

## 四、数据来源与复用

- 事件召回：复用 `getLastRecallReport()`（RecallReport 增加 `usableEvents`/`totalEvents` 与结构化 `kind`/`importance`/`tier`）。
- 事实投影 / 人物摘要：`getLastFactDiagnostic()` / `getLastDigestDiagnostic()` 旁路报告，纯记录不改语义。
- 分区预算：复用 `getLastPromptReport()`（MEMORY-2.1-04 的 PromptBudgetReport）。
- 全部由 engine 在每轮构建 system prompt 后组装一次，默认关闭时 `record` 立即返回，零开销。

## 五、测试

`tests/memoryDiagnostic.test.ts`（28 项）覆盖：开启/关闭请求、数据与实际注入一致、JSON 重解析、诊断不改召回、多轮不串线、Abort 不污染下一轮、实机控制台入口、敏感信息不导出。全量 22 文件 689 项通过。
