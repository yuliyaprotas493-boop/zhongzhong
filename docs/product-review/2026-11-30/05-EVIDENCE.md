# 证据与覆盖 — 2026-11-30

## 跑过的命令

```
find src -name '*.vue' | wc -l
19

find src -name '*.ts' | wc -l
81

wc -l src/wanshi/App.vue src/wanshi/ui/pages/*.vue src/wanshi/ui/*.vue src/wanshi/protocol/*.vue
7139 total

python3 -c "import re, glob; ids=[m.group(1) for f in glob.glob('src/wanshi/text/catalog/*.ts') for m in re.finditer(r\"entry\(\s*['\\\"]([^'\\\"]+)['\\\"]\", open(f,encoding='utf-8').read())]; print(len(ids), len(set(ids)))"
catalog entry() ids: 61 unique: 61
original hardcoded: 3 (xianxia, wuxia, palace)
total: 64 unique total: 64

grep -rn "EVENT_INJECT" src/wanshi/core/eventLog.ts src/wanshi/core/factCheck.ts
eventLog.ts:182 EVENT_INJECT_MAX_IMPORTANT = 60
eventLog.ts:184 EVENT_INJECT_RECENT = 12
eventLog.ts:186 EVENT_INJECT_RELATED = 12
eventLog.ts:188 EVENT_INJECT_MAX_CHARS = 4000
factCheck.ts:328 EVENT_INJECT_MAX_CHARS = 4000
factCheck.ts:329 EVENT_INJECT_MAX_IMPORTANT = 60
factCheck.ts:330 EVENT_INJECT_RECENT = 12
factCheck.ts:331 EVENT_INJECT_RELATED = 16

grep -rn "min-width\|max-width" src/wanshi/styles.css src/wanshi/ui/theme/*.css | grep -oE "(min|max)-width: ?[0-9]+px" | sort | uniq -c | sort -rn
15 min-width: 900px
14 max-width: 899px
4 max-width: 700px
3 min-width: 1100px
3 max-width: 1199px
3 max-width: 1099px
2 min-width: 760px

grep -rn "88vh" src/ --include='*.vue' --include='*.css'
src/wanshi/ui/theme/paper-ink.css:2360: height: 88vh;
src/wanshi/ui/theme/paper-ink.css:2361: max-height: 88vh;

grep -rn ":hover" src/wanshi/styles.css src/wanshi/ui/theme/*.css | grep -c ":hover"
53

head -5 README.md
<h1 align="center">万世修真 · Second Chance</h1>
```

## 覆盖清单

| 表面 | 总数 | 覆盖 | 通读全文 | 没查 |
|------|-----:|-----:|---------:|------|
| 界面 | 19 个 `.vue` | 12 个文件（11 个评审单元） | 12 个 | 7 个子组件：`ConfirmDialog.vue`、`ModelSwitchChip.vue`、`SpiritStone.vue`、`StatRadar.vue`、`ThemeCard.vue`、`Tooltip.vue`、`UStack.vue` |
| 服务 | 81 个 `.ts` | 约 20 个（grep + 读关键段） | 1 个（`engine.ts` 全文 538 行） | 其余 60 个只按需 grep，没逐行读 |
| 后端入口 | 0 个 | 0 个 | — | 纯前端，无后端 |
| 流程 | 5 条 | 5 条 | — | — |

评审单元与行数（通读全文的 12 个文件）：

| 文件 | 行数 |
|------|-----:|
| `src/wanshi/App.vue` | 1415 |
| `src/wanshi/protocol/BlockRenderer.vue` | 454 |
| `src/wanshi/ui/pages/ReaderPage.vue` | 791 |
| `src/wanshi/ui/pages/XiuxianPage.vue` | 441 |
| `src/wanshi/ui/TujianBoard.vue` | 753 |
| `src/wanshi/ui/pages/TujianPage.vue` | 13 |
| `src/wanshi/ui/pages/SavesPage.vue` | 410 |
| `src/wanshi/ui/pages/MorePage.vue` | 89 |
| `src/wanshi/ui/SettingsPage.vue` | 741 |
| `src/wanshi/ui/pages/DirectorLogPage.vue` | 56 |
| `src/wanshi/ui/GenrePicker.vue` | 43 |
| `src/wanshi/ui/InkOpening.vue` | 452 |

## 核验

提交行数：32 · 首轮确认：27（84.4%）· 行号错：3（已修正）· 表述澄清：1 · 表述收窄：1 · 修正后复核：5/5 确认 · 最终：32/32（100%）· 删除：0

首轮确认率 84.4%，低于 90% 的线。原因不是事实错了，是引用不准：3 处行号错、1 处拆解没讲清、1 处表述说得太满。修正后 5 项全部复核确认，最终 32/32。

行号错的 3 项（内容属实，只改行号）：
- `allowRetry` 条件在 `App.vue:834`，不是 837。
- 45 秒看门狗在 `engine.ts:210`，不是 212–214。
- 工具循环上限在 `engine.ts:280`，不是 285。

表述澄清的 1 项：
- 题材数：catalog 里 `entry(` 是 61 个唯一 id，再加 original 硬编码的 3 个（仙侠、武侠、后宫），合计 64 个唯一题材，0 重复。首轮表述没讲清拆解。

表述收窄的 1 项：
- 空发送：不是一律发“继续”。只有生命阶段有消息时，空框点发送箭头才静默发“继续”；无消息时提示先载入/开始，已终局时提示，非生命阶段发当前提示句（`App.vue:907-922`）。

复核说明：修正后的 5 项由协调人直接读原文复核（`App.vue:834`、`engine.ts:210`、`engine.ts:280`、`App.vue:907-922`、题材 python 计数），5/5 确认。原因是复核员派不出去（spawn 被拒：`subagent bootstrap is no longer authorized`），没法派 fresh agent 做第二轮。首轮两名核验员是独立派出的（A 组 19 项杠杆/服务层，B 组 13 项逐屏）。

## 被删的结论

没有。5 项否认全是引用不准或表述过宽，修正后全部复核确认，0 条删除。

## 假设

| 假设 | 为什么需要它 | 能定夺它的指标 |
|------|-------------|---------------|
| 桌面/手机的结论来自断点与代码，没在真机和真浏览器上渲染 | 没跑真实浏览器，只能读 CSS 断点和 JS 分支 | 两端实测截图：同一屏在 390px 和 1280px 下各截一张 |
| 预设接口让多数用户碰不到“没配接口”的硬门 | 预设 `defaultCfg` 已配好，只有清掉或换掉接口的用户才会撞上 | 没配接口的用户占比 |
| 题材数 64 来自静态分析 | 没跑应用，只能数 catalog 文件 | 应用里选题材对话框实际列出的题材数 |
| 反馈轴的打分：本地数据屏的 loading / success 不适用 | 读正文、修行、图鉴的数据都在本地，没有网络加载，loading 和 success 没有对应的异步操作 | 无（打分口径问题，不是数据问题） |

## 用到的人手

| 角色 | 数量 | 分片 | 完整返回 |
|------|-----:|------|---------|
| 逐屏 finder | 4 | A：App.vue、BlockRenderer.vue；B：ReaderPage.vue、XiuxianPage.vue；C：TujianBoard.vue、TujianPage.vue、SavesPage.vue；D：MorePage.vue、SettingsPage.vue、DirectorLogPage.vue、GenrePicker.vue、InkOpening.vue | 4/4 |
| 核验员（首轮） | 2 | A：19 项杠杆/服务层；B：13 项逐屏 | 2/2 |
| 复核（修正后 5 项） | 1（协调人直核） | 5 项 | 5/5 |
| 打分 | 协调人（主上下文统一做） | 11 屏 + 11 功能 | — |

## 没查的，和为什么

- 7 个子组件没单审：`ConfirmDialog.vue`、`ModelSwitchChip.vue`、`SpiritStone.vue`、`StatRadar.vue`、`ThemeCard.vue`、`Tooltip.vue`、`UStack.vue`。只在父屏里顺带看到，没逐行读。
- 81 个 `.ts` 服务文件只通读了 `engine.ts`（538 行），其余按需 grep，没逐行读。`tools.ts`、`tujian.ts`、`ledger.ts`、`prompt.ts`、`storage.ts`、`saveIo.ts`、`factCheck.ts`、`eventLog.ts` 只读了关键段和常量定义。
- 没在真机和真浏览器上渲染，没跑真实接口。桌面/手机的结论来自断点（900px / 1100px / 760px）与代码分支，不是实测截图。压力测试（320px 宽、2.0 倍字号、40 字标题、没网、慢网）都没跑。
- 图片生成工具（`tj_generate_image`）和危机系统没端到端跑过，只读了调用点和门槛常量。
- 评审只读代码，没读生产数据、没碰真用户记录、没登入。
