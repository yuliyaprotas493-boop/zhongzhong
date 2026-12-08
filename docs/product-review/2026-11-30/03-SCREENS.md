# 逐屏打分 — 2026-11-30

最差的在前。覆盖 11 个评审单元（12 个文件，`TujianPage.vue` 是 13 行外壳，并进图鉴计）。7 个子组件没单审，见 `05-EVIDENCE.md`。

打分口径：6 个轴各 1–5 分，整数；总分是 6 轴均值，保留 1 位小数；任一轴 1 分，总分封顶 2.9；桌面与手机按较差的一端算。

| 界面 | 清晰 | 省力 | 反馈 | 贴合 | 信任 | 回报 | 总分 | 档位 |
|------|:----:|:----:|:----:|:----:|:----:|:----:|:----:|------|
| `src/wanshi/ui/TujianBoard.vue` | 3 | 3 | 2 | 2 | 3 | 3 | 2.7 | Rework |
| `src/wanshi/ui/pages/DirectorLogPage.vue` | 2 | 4 | 2 | 3 | 3 | 2 | 2.7 | Rework |
| `src/wanshi/ui/InkOpening.vue` | 2 | 4 | 2 | 3 | 3 | 2 | 2.7 | Rework |
| `src/wanshi/ui/pages/ReaderPage.vue` | 3 | 3 | 2 | 3 | 3 | 4 | 3.0 | Fix |
| `src/wanshi/protocol/BlockRenderer.vue` | 3 | 4 | 3 | 3 | 2 | 4 | 3.2 | Fix |
| `src/wanshi/ui/pages/XiuxianPage.vue` | 4 | 3 | 2 | 5 | 3 | 3 | 3.3 | Fix |
| `src/wanshi/ui/pages/SavesPage.vue` | 4 | 3 | 4 | 2 | 3 | 4 | 3.3 | Fix |
| `src/wanshi/ui/pages/MorePage.vue` | 3 | 4 | 3 | 4 | 3 | 3 | 3.3 | Fix |
| `src/wanshi/ui/SettingsPage.vue` | 3 | 3 | 4 | 3 | 3 | 4 | 3.3 | Fix |
| `src/wanshi/ui/GenrePicker.vue` | 4 | 4 | 3 | 4 | 3 | 4 | 3.7 | Fix |
| `src/wanshi/App.vue` | 4 | 4 | 4 | 5 | 4 | 4 | 4.2 | Ship |

## 详情（4.0 以下的每一屏）

### `src/wanshi/ui/TujianBoard.vue` — 2.7，Rework
- **职责：** 浏览、搜索、筛选图鉴条目，人物按品级成画廊，点开是翻卡详情、可缩放的图库。`src/wanshi/ui/TujianBoard.vue:186-218`
- **从哪进：** 底部导航“图鉴”（`src/wanshi/App.vue:1370`）
- **证据：**
  - 点按目标 30–38px，全线低于 iOS 44px / Android 48px：头部按钮 32px（`TujianBoard.vue:660`）、分类 chips 32px（`TujianBoard.vue:670`）、返回 32px（`TujianBoard.vue:565`）、缩放关闭 30px（`TujianBoard.vue:546`）、缩放步进 38px（`TujianBoard.vue:539`）。
  - 远程图片没有加载失败兜底：4 处 `img` 都是 `alt=""`，全文件没有 `@error`/`onerror`（`TujianBoard.vue:220,268,289,318`）。图片挂了就空白，没提示。
  - 空态没有动作：只有两行提示，没给按钮或链接（`TujianBoard.vue:416-420`）。
  - 卡片上的“已录 N 项”是整类的数，不是这张卡的数（`TujianBoard.vue:231`）；脚注“已录 N 项”还把已归档的排除在外，没说明（`TujianBoard.vue:245`）。
  - 文案用“主持”黑话：“等主持提到，自会入录。”（`TujianBoard.vue:242`）、“这一架还没注册条目，等主持提到再上”（`TujianBoard.vue:280`）。
  - 颜色写死两处：未立档行与后备品级色都是 `#a9a59b`（`TujianBoard.vue:61,172`）。
- **桌面 vs 手机：** 断点 900px（三栏、标题 26px，`TujianBoard.vue:715-721`）、899px（chips 横向滚、搜索提示藏掉，`TujianBoard.vue:727-740`）、380px（单栏，`TujianBoard.vue:722-725`）。手机是较差的一端：chips 横向滚且滚动条藏起来、没提示后面还有；搜索提示被藏掉。桌面 chips 换行全露、搜索提示可见。
- **要改的（按顺序）：**
  1. 点按目标放大到 44px：头部按钮、chips、返回、缩放关闭、缩放步进（`TujianBoard.vue:539,546,565,660,670`）。
  2. 远程图片加 `@error` 兜底（占位图或文字），别留空白（`TujianBoard.vue:220,268,289,318`）。
  3. 空态给一个动作：“回去继续写，提到的人物会登上图鉴。”（`TujianBoard.vue:416-420`）。
  4. 卡片上的数改成这张卡自己的数，或改文案说明是整类的数（`TujianBoard.vue:231,245`）。
  5. 文案里的“主持”改成“故事里”（`TujianBoard.vue:242,280,420`）。
  6. `#a9a59b` 换成主题色变量（`TujianBoard.vue:61,172`）。
- **没查的：** 320px 宽、2.0 倍字号、长条目名、真实图片加载失败、真实滚轮/触摸滚动。

### `src/wanshi/ui/pages/DirectorLogPage.vue` — 2.7，Rework
- **职责：** 只读的导演审计日志列表：总数、通过率、`wouldBlock` 数。`src/wanshi/ui/pages/DirectorLogPage.vue:29-32`
- **从哪进：** 设置 → 导演审计 → 审计日志（`src/wanshi/ui/SettingsPage.vue:662`）
- **证据：**
  - `wouldBlock` 没翻译，中英文混在一句里：汇总行（`DirectorLogPage.vue:30`）和每条标题（`DirectorLogPage.vue:34`）。
  - 日志只在 setup 时读一次，进页不重读，只有点“刷新”才更新（`DirectorLogPage.vue:5,27`）。
  - 刷新是静默重读，没给确认；读数没有 `try/catch`，抛错就没显示（`DirectorLogPage.vue:9-11,5`）。
  - 条目全量渲染，没分页没上限（`DirectorLogPage.vue:33`）。
  - “温度 默认”看不懂：工具轮请求没带温度，文案就写“温度 默认”（`DirectorLogPage.vue:18-19`）。
  - “刷新”按钮只有 30px 高，低于 iOS 44px / Android 48px（`src/wanshi/styles.css:7`）；`.log-entry` 固定 12px 内边距，没做响应式（`DirectorLogPage.vue:51`）。
- **桌面 vs 手机：** 本文件没断点。桌面：全屏设置面板里一层滚动（`styles.css:22,52-54`）。手机：88vh 底部抽屉里再套一个滚动区，两层滚动（`paper-ink.css:2360-2361`、`styles.css:52-54`）。“刷新”在两端都在右上角，手机上在拇指区之外。
- **要改的（按顺序）：**
  1. 决定这页去留：建议从设置里下掉，后台审计继续跑（见 `01-FEATURES.md` 的 CUT）。如果留着，再做下面几条。
  2. `wouldBlock` 译成“应拦截”（`DirectorLogPage.vue:30,34`）；“温度 默认”改成“温度：接口默认”（`DirectorLogPage.vue:19`）。
  3. 进页重读，别只靠“刷新”（`DirectorLogPage.vue:5`）。
  4. 条目加分页或上限，别全量渲染（`DirectorLogPage.vue:33`）。
  5. “刷新”按钮放大到 44px（`src/wanshi/styles.css:7`）。
- **没查的：** 长条目列表、40 字检查名、2.0 倍字号、320px 宽、空账号首次进入之外的状态。

### `src/wanshi/ui/InkOpening.vue` — 2.7，Rework
- **职责：** 山门水墨开场动画，3.25 秒后自动结束。`src/wanshi/ui/InkOpening.vue:10-13`（2400 + 500 + 350 = 3250ms）
- **从哪进：** 山门（`src/wanshi/App.vue:1194`，`screen === 'home'` 时挂载）
- **证据：**
  - 跳过按钮全屏透明，只有 `aria-label="跳过开场"`，没给可见文字（`InkOpening.vue:397`）；按钮盖住全屏（`inset: 0`，`InkOpening.vue:424-426`），点任意处都跳过。
  - 开场期间山门菜单点不了：“开始新的人生”和“续接前缘” 3.25 秒内没法点，只能通过跳过按钮（`InkOpening.vue:396`）。
  - 画布或图片失败时静默结束，没给任何提示（`InkOpening.vue:286-290,360-364`）。
  - 颜色写死三处：水面 `#fbfcfc`（`InkOpening.vue:134`）、墨色渐变 RGB 数组（`InkOpening.vue:86-90`）、纸面兜底 rgba 243,240,232（`InkOpening.vue:416-422`）。
  - 减分项之外的优点：减动效用户直接跳过动画、立即结束（`InkOpening.vue:344-345,367`）。
- **桌面 vs 手机：** 断点 760px（`InkOpening.vue:435`）。桌面：山门图右中铺底、左右纸洗渐变、菜单宽 `min(100%, 24rem)`（900px 以上 26rem，`InkOpening.vue:407-434`、`paper-ink.css:112`）。手机 760px 以下：山门图移到 66% 底部、上下纸洗渐变、菜单收窄到 19rem、安全区内边距（`InkOpening.vue:436-449`）。跳过按钮两端都是全屏透明，手机上误触一下就跳过，桌面点一下也跳过。Escape 只在跳过按钮拿到焦点时有效，手机没 Escape，只能点那个看不见的按钮。
- **要改的（按顺序）：**
  1. 跳过按钮给可见文字“跳过”，别只留 `aria-label`（`InkOpening.vue:397`）。
  2. 开场期间菜单可点，或者把总时长从 3250ms 缩到 2000ms 左右（`InkOpening.vue:10-13,396`）。
  3. 画布/图片失败时给一句提示，别静默结束（`InkOpening.vue:286-290`）。
  4. 三处写死的颜色换成主题变量（`InkOpening.vue:86-90,134,416-422`）。
- **没查的：** 320px 宽、2.0 倍字号、图片慢加载、真机上的减动效表现。

### `src/wanshi/ui/pages/ReaderPage.vue` — 3.0，Fix
- **职责：** 按章读正文：上下章、章节下拉框、书签、大事记、阅读设置、沉浸模式。`src/wanshi/ui/pages/ReaderPage.vue:322`
- **从哪进：** 底部导航“正文”（`src/wanshi/App.vue:1369`）
- **证据：**
  - 手机端 6 个主控全在屏幕顶部，拇指够不着；单手模式能移到底部，但默认是关的（`ReaderPage.vue:405,518`）。
  - 1100px 以下目录和阅读工具全藏起来，只能用章节下拉框（`ReaderPage.vue:612`）；下拉框只有“第 01 回”编号，没有标题（`ReaderPage.vue:408`）。
  - 进度条只显示本章百分比，不是整卷（`ReaderPage.vue:464`）。
  - 大事记浮层没有可见的关闭按钮，靠点外面或按 Escape 关（`ReaderPage.vue:22`）。
  - 空态没有动作：“尚未成卷 / 故事尚在生长。”（`ReaderPage.vue:350`）。
  - 颜色写死两处：纸色 `#f4f1e9`（`ReaderPage.vue:477`）、强调色 `#9b3a2e`（`ReaderPage.vue:482`）；点按目标偏小：字号步进 34px（`ReaderPage.vue:681`）、大事记跳转 36px（`ReaderPage.vue:563`）、头部幽灵按钮 38px（`ReaderPage.vue:633`）。
  - 优点：阅读位置滚动停 180ms 后自动写 localStorage（`ReaderPage.vue:106`）；点正文切换沉浸模式，移动超过 10px 或选中文字时不触发（`ReaderPage.vue:241`）；桌面 Enter 切沉浸、左右方向键换章（`ReaderPage.vue:324`）。
- **桌面 vs 手机：** 断点 1100px（`ReaderPage.vue:612,750`）和 1280px（`ReaderPage.vue:789`）。1100px 以上是三栏（目录/正文/工具）；以下只剩顶部工具条和正文。手机是较差的一端：6 个主控在顶部、目录藏起来、章节下拉框没标题。桌面是较好的一端，但沉浸模式藏起“下一章”和工具栏（`ReaderPage.vue:609,516`），退出靠点正文、Enter 或 Escape。
- **要改的（按顺序）：**
  1. 手机端默认开单手模式，工具栏到底部（`ReaderPage.vue:405,518`）。
  2. 章节下拉框加上标题（`ReaderPage.vue:408`）。
  3. 进度条改成整卷百分比，或同时显示本章和整卷（`ReaderPage.vue:464`）。
  4. 大事记浮层加可见的关闭按钮（`ReaderPage.vue:22`）。
  5. 空态加一个动作：“回去继续写”（`ReaderPage.vue:350`）。
  6. 两处写死的颜色换成主题变量；三个偏小的按钮放大到 44px（`ReaderPage.vue:477,482,563,633,681`）。
- **没查的：** 长章节标题、2.0 倍字号、320px 宽、没网、空账号零章节。

### `src/wanshi/protocol/BlockRenderer.vue` — 3.2，Fix
- **职责：** 一次渲染一个内容块：正文、章节、卡片、账本、错误、终局、提议、选项、表格、表单。`src/wanshi/protocol/BlockRenderer.vue:188`
- **从哪进：** 叙事页 feed（`src/wanshi/App.vue:1287`）
- **证据：**
  - 选项块多选，标题用“；”拼成一句发出去（`BlockRenderer.vue:107,115`）；“下一步”在生命阶段里、非当前选项时禁用，没写为什么禁用（`BlockRenderer.vue:295`）。
  - “打开选项”按钮只聚焦自由输入框，不提交（`BlockRenderer.vue:279`）；自由输入框的占位文案只在选项标题正好是“另作打算”时才变（`BlockRenderer.vue:92`）。
  - 提议的“采纳”和“驳回”一点就定，没给后果说明、没法撤销（`BlockRenderer.vue:255`）；终局的“重新开始”在本文件里没确认（`BlockRenderer.vue:244`，App 层有确认）。
  - 定命按钮在没有灵根标签时禁用（`BlockRenderer.vue:375`）；未知表单类型只显示“暂不支持此表单类型 · {{ block.kind }}”（`BlockRenderer.vue:436`）。
  - 选项详情只放在 `title` 属性里：桌面悬停能看到，手机没悬停就看不到；每条选项标题下面那行可见详情是两端共有的唯一文字（`BlockRenderer.vue:266,270`）。
  - 注册提示用 `nowrap` 加省略号，窄屏手机上长名字会被截断（`BlockRenderer.vue:449`）。
  - 本文件里没法定点按目标尺寸：样式在 `styles.css` 里，每个按钮的 44/48px 下限都没法核对（`BlockRenderer.vue:448`）。
  - 样式里写死三处：字号 `.85rem`（`BlockRenderer.vue:452`）、`.82rem`（`BlockRenderer.vue:453`）、描边 `2px solid rgba(var(--accent-rgb),.5)`（`BlockRenderer.vue:451`）。
- **桌面 vs 手机：** 本文件没断点、没 `@media`，宽度继承 App 的 feed。手机是较差的一端：`title` 属性里的选项详情看不到、长注册名被截断。桌面：Enter 提交输入行表单（`BlockRenderer.vue:352`）；两端表单控件都是原生控件（`BlockRenderer.vue:339`）。
- **要改的（按顺序）：**
  1. “下一步”禁用时写一句为什么（比如“先选一个方向”）（`BlockRenderer.vue:295`）。
  2. 提议的“采纳/驳回”给一句后果说明（`BlockRenderer.vue:255`）。
  3. 选项详情别只放 `title` 属性里，写进可见的详情行（`BlockRenderer.vue:266,270`）。
  4. 注册提示别用 `nowrap` 截断，长名字换行显示（`BlockRenderer.vue:449`）。
  5. 定命按钮禁用时写一句缺什么（`BlockRenderer.vue:375`）。
  6. 三处写死的字号和描边换成主题变量（`BlockRenderer.vue:451-453`）。
- **没查的：** 40 字标题、长用户名、2.0 倍字号、320px 宽、没网、慢网、空账号。

### `src/wanshi/ui/pages/XiuxianPage.vue` — 3.3，Fix
- **职责：** 人物卡、五维、账本、行囊、人物，仙侠题材能点“闭关”起一轮修行。`src/wanshi/ui/pages/XiuxianPage.vue:266`
- **从哪进：** 底部导航“修行”（`src/wanshi/App.vue:1368`）
- **证据：**
  - “闭关”只在仙侠题材、有消息、生命阶段、没终局时才显示，其他情况直接消失，没给替代动作（`XiuxianPage.vue:244`）。
  - 账本算了 8 条，只显示最近 6 条（`XiuxianPage.vue:381`）。
  - 未知币种余额只显示“未知”，没解释（`XiuxianPage.vue:373`）。
  - 人物列表没有好感数值，只有名字、身份、备注（`XiuxianPage.vue:421`）。
  - 文案用黑话：“名籍由主持在剧情中录入后在此点亮”（`XiuxianPage.vue:280`）；“结余由账目计算得出，不另行记账。”（`XiuxianPage.vue:379`）。
  - 优点：五维值钳制在 0–100，缺失或非数字时回落到基础值（`XiuxianPage.vue:27`）；头像加载失败 fallback 成图标（`XiuxianPage.vue:290`）；每条五维都是按钮，点开看说明（`XiuxianPage.vue:330`）。
- **桌面 vs 手机：** 断点 900px（单栏变两栏，`paper-ink.css:1378,1681`）和 1440px（`paper-ink.css:1980`）。手机是较差的一端：账本、行囊、人物在单栏里排在人物卡和五维下面，要滚过整张卡才看到；“行囊”按钮能滚动定位到行囊（`XiuxianPage.vue:252`）。桌面：账本、行囊、人物在侧栏里与人物卡并排。两端都没有悬停才出现的内容，没有长按、右键、拖拽、键盘操作。
- **要改的（按顺序）：**
  1. 账本显示 8 条，别藏 2 条（`XiuxianPage.vue:381`）。
  2. “未知”余额给一句解释（比如“这种货币还没定汇率”）（`XiuxianPage.vue:373`）。
  3. 非仙侠题材时“闭关”给替代动作（比如“打坐”或藏起来时留一句话说明）（`XiuxianPage.vue:244`）。
  4. 人物列表加上好感数，或写明为什么不显示（`XiuxianPage.vue:421`）。
  5. 两句黑话文案改成人话（`XiuxianPage.vue:280,379`）。
  6. 账本和人物也加锚点跳转，像“行囊”按钮那样（`XiuxianPage.vue:252`）。
- **没查的：** 长名字和物品描述、2.0 倍字号、320px 宽、没网、空账号无人物数据。

### `src/wanshi/ui/pages/SavesPage.vue` — 3.3，Fix
- **职责：** 管存档槽：看数量和卡片、载入、新建、改名、导出、导入、删除。`src/wanshi/ui/pages/SavesPage.vue:199-270`
- **从哪进：** 设置抽屉存档子页（`src/wanshi/ui/SettingsPage.vue:722`）、更多页“存档”卡、山门
- **证据：**
  - 卡片按钮最小高 30px、底部操作按钮 40px，全线低于 iOS 44px / Android 48px；全局操作按钮最小高本是 48px，设置视图里被覆盖成 40px（`SavesPage.vue:327,338`）。
  - 删除按钮离导出、改名、载入只有 6px（`SavesPage.vue:394`）。
  - 删了之后没有挽回路径：只有确认框和“此操作不可恢复。”（`SavesPage.vue:165-166,274-277`）。
  - 导出空槽被拦住，只报失败，没给成功提示（`SavesPage.vue:118-120`）。
  - 文案用词生硬：“导入卷宗”（`SavesPage.vue:268`）、“多段人生存于本机浏览器，游戏进度自动存入当前槽。”（`SavesPage.vue:199`）。
  - 优点：删末槽变成清空、写盘失败会恢复（`SavesPage.vue:178-183`）；删非末槽失败会报“删除失败，存档已恢复”（`SavesPage.vue:189`）；生成中载入、新建、导入、删除全被拦住并提示（`SavesPage.vue:72`）；缺身份或境界显示“未记录”，不编数据（`SavesPage.vue:231`）。
- **桌面 vs 手机：** 本文件只有 380px 一个断点（改名输入框变全宽，`SavesPage.vue:407-408`）。两端一样：卡片按钮和底部操作都在流动列表里、不在底部三分之一，删除离导出 6px，主操作 30px。手机是较差的一端：主操作在列表中间、30px 目标、没做 sticky。桌面：改名用 Enter 提交、Esc 取消（`SavesPage.vue:230-236`），导入用文件选择器（`SavesPage.vue:269`）。
- **要改的（按顺序）：**
  1. 卡片按钮和底部操作放大到 44px，别覆盖全局 48px 的规则（`SavesPage.vue:327,338`）。
  2. 删除和导出、改名、载入拉开间距（`SavesPage.vue:394`）。
  3. 删了之后给一条挽回路径（比如 10 秒内可撤销）（`SavesPage.vue:274-277`）。
  4. “导入卷宗”改成“导入存档”，“空存档无可导出”改成“这个存档是空的，没有东西可导出。”（`SavesPage.vue:268,118`）。
- **没查的：** 真实滚轮/触摸滚动、真实文件导入、真实导出下载、320px 宽、2.0 倍字号、localStorage 失败。

### `src/wanshi/ui/pages/MorePage.vue` — 3.3，Fix
- **职责：** 枢纽页：5 张卡片（存档、设置、导出、世界设定、关于）+ 清空存档的说明块。`src/wanshi/ui/pages/MorePage.vue:56-61`
- **从哪进：** 底部导航“更多”（`src/wanshi/App.vue:1400`）
- **证据：**
  - “关于”卡片打开的是设置根列表，不是关于子页（`MorePage.vue:60`）。
  - “世界设定”卡片打开的是死功能（设置根列表里藏了入口，但这张卡还能直达世界设定页，`MorePage.vue:59` 对 `SettingsPage.vue:70`）。
  - 清空按钮贴在说明块右下角，紧挨着导出指引文字（`MorePage.vue:83-86`）。
  - 存档数取数失败时静默归零，没提示（`MorePage.vue:38-40`）。
  - 文案含糊：“收拢行囊，也收拢此间记忆”（`MorePage.vue:68`）、“带走这一世的故事。”（`MorePage.vue:58`）。
  - `.mp-card:hover` 的上浮和 `.mp-clear:hover` 的下划线都没加 `@media (hover: hover)`，触摸点按时只闪一下（`paper-ink.css:1114,1170`）；`.mp-clear` 是文字按钮，内边距只有 2px 0，没写最小高（`paper-ink.css:1157`）。
  - 优点：信任文案写明了“此卷数据仅存于你的设备。”和“需要迁移时，请先导出备份。”（`MorePage.vue:84,85`）。
- **桌面 vs 手机：** 断点 899px（`paper-ink.css:1171`）。桌面：两栏网格、卡片最小高 132px、左侧 78px 竖导航（`paper-ink.css:1098-1112,956`）。手机：单栏网格、卡片最小高 96px、底部胶囊导航（`paper-ink.css:1171-1174`、`styles.css:322`）。两端一样：卡片在滚动页里、清空按钮钉在说明块右下角、一个滚动容器（`styles.css:285`）。
- **要改的（按顺序）：**
  1. “关于”卡片指向关于子页，别指设置根列表（`MorePage.vue:60`）。
  2. “世界设定”卡片随世界设定功能一起下掉（`MorePage.vue:59`）。
  3. 清空按钮别贴着导出指引放，挪到说明块外面、单独一行（`MorePage.vue:83-86`）。
  4. 存档数取数失败时给一句提示，别静默归零（`MorePage.vue:38-40`）。
  5. 两处没加 `hover: hover` 限定的悬停样式加上限定；`.mp-clear` 给最小高 44px（`paper-ink.css:1114,1157,1170`）。
- **没查的：** 40 字标题、2.0 倍字号、320px 宽、没网、空账号首次进入。

### `src/wanshi/ui/SettingsPage.vue` — 3.3，Fix
- **职责：** 全屏设置抽屉（手机是底部抽屉），子页栈导航：根列表、接口、模型、世界设定、存档、主题、背景、图片、关于、版本、导演审计、导演日志、接口详情、世界设定详情、世界设定新增。`src/wanshi/ui/SettingsPage.vue:35`
- **从哪进：** 山门“设置”（`src/wanshi/App.vue:1205`）、叙事页设置工具（`src/wanshi/App.vue:1236`）、更多页
- **证据：**
  - 根列表首屏 13 个元素：返回、4 行、2 个开关、导出、清空、3 张卡片、收起（`SettingsPage.vue:430,440,448,453,463,464,470,475,480,488`）。
  - 模型占位文案是已下架的 `gpt-6.1-terra`（`SettingsPage.vue:511`）。
  - 世界设定入口被藏起来（`SettingsPage.vue:70`），但世界设定子页模板还在，`startPage='world'` 时能打开（`SettingsPage.vue:593`）。
  - 删接口、清空存档没有挽回路径（`SettingsPage.vue:587,724`）。
  - 颜色写死：主题色板每主题三组 hex（`SettingsPage.vue:90-94`）、`.world-switch` 选中态 `#416b4c`（`src/wanshi/styles.css:100`）；悬停样式没加 `hover: hover` 限定：`.sd-row:hover`（`paper-ink.css:2098`）、`.sd-card:hover`（`paper-ink.css:2222`）。
  - 优点：隐私文案写明了“剧情与存档默认留在本机。接口请求仅用于你主动发起的对话。”（`SettingsPage.vue:461`）；测连接给耗时（`SettingsPage.vue:387`）；主题切换立即生效（`SettingsPage.vue:646`）；只剩一个接口时删除被禁用（`SettingsPage.vue:587`）。
- **桌面 vs 手机：** 断点 899px（`paper-ink.css:2352`）。桌面：全屏面板、一层滚动（`.settings-body`，`styles.css:22,52-54`）。手机：88vh 底部抽屉、里面再套一个滚动区，两层滚动（`paper-ink.css:2360-2361`、`styles.css:52-54`）；返回在左上角、“收起”在根列表最下面，关抽屉要么够到顶、要么滚到底（`SettingsPage.vue:430,488`）。加模型有 Enter 快捷键（`SettingsPage.vue:511`），手机没键盘只能点按钮。
- **要改的（按顺序）：**
  1. 模型占位文案改成 `gpt-6.2-sol`（`SettingsPage.vue:511`）。
  2. 世界设定要么接通要么删掉，别留一个能填不能用的页（`SettingsPage.vue:70,593`）。
  3. 手机上去掉一层滚动：88vh 抽屉和 `.settings-body` 只留一个滚动容器（`paper-ink.css:2360-2361`、`styles.css:52-54`）。
  4. 根列表“收起”按钮挪到顶部，和返回放一起，别让用户滚到底才关得掉（`SettingsPage.vue:488`）。
  5. 两处没加 `hover: hover` 限定的悬停样式加上限定；两处写死的颜色换成主题变量（`paper-ink.css:2098,2222`、`SettingsPage.vue:90-94`、`styles.css:100`）。
  6. 删接口、清空存档给事后挽回路径（`SettingsPage.vue:587,724`）。
- **没查的：** 40 字接口名、2.0 倍字号、320px 宽、没网时测连接、空账号零接口档。

### `src/wanshi/ui/GenrePicker.vue` — 3.7，Fix
- **职责：** 开始新的人生之前选一个题材。`src/wanshi/ui/GenrePicker.vue:21`
- **从哪进：** 点“开始新的人生”且没选题材时（`src/wanshi/App.vue:1062`）
- **证据：**
  - 取消按钮文案是“返回山门”，但处理函数只关对话框，不回山门（`GenrePicker.vue:31`，`src/wanshi/App.vue:1412`）。
  - 对话框 `max-height: 90vh`，本文件里没有 `overflow` 规则，题材列表长了滚不滚动没法确认（`GenrePicker.vue:36`）。
  - 选一个题材就直接开始新的人生，对话框里没写后果；确认只在 App 层、且只有已有消息时才问（`GenrePicker.vue:26`，`src/wanshi/App.vue:1062`）。
  - 分组小结只有“标签 · N”，没写“个题材”（`GenrePicker.vue:25`）；占位文案和无障碍标签一字不差（`GenrePicker.vue:22`）。
  - 取消按钮最小高 44px，够 iOS 底线、不到 Android 48px（`GenrePicker.vue:42`）；`.genre-option:hover` 的边框变色没加 `hover: hover` 限定（`GenrePicker.vue:40`）。
  - 优点：每个题材都带一句取舍说明（`GenrePicker.vue:26-29`）；输入查询或分组 ≤4 个时自动展开（`GenrePicker.vue:24`）；Escape 能关（`GenrePicker.vue:20`）。
- **桌面 vs 手机：** 本文件没断点。桌面：对话框最宽 460px、居中；手机：90vw 宽、同样 460px 封顶（`GenrePicker.vue:36`）。搜索框在上、取消按钮在下，两端一样；手机上取消按钮只有内容短时才落在拇指区，位置随内容高度走（对话框垂直居中）。Escape 桌面能关（`GenrePicker.vue:20`），手机没 Escape，只能点那个写着“返回山门”的按钮。
- **要改的（按顺序）：**
  1. 取消按钮文案改成“取消”（`GenrePicker.vue:31`）。
  2. 对话框加 `overflow-y: auto`，题材列表长了能滚（`GenrePicker.vue:36`）。
  3. 选了题材先给一句后果（“将开始新的人生”），再进开场（`GenrePicker.vue:26`）。
  4. 分组小结改成“标签 · N 个题材”（`GenrePicker.vue:25`）。
  5. 取消按钮最小高做到 48px；悬停样式加 `hover: hover` 限定（`GenrePicker.vue:40,42`）。
- **没查的：** 40 字题材名、2.0 倍字号、320px 宽、题材列表长到超 90vh、没网。

## 4.0 分以上的屏

### `src/wanshi/App.vue` — 4.2，Ship
- **职责：** 根壳：山门 + 五 tab 游戏，叙事 feed 和输入框是主循环。`src/wanshi/App.vue:1194`
- **从哪进：** 应用入口（`src/wanshi/main.ts:7`）
- **证据：** 叙事页首屏 13 个可交互元素（模型胶囊、4 个顶栏工具、回到底部、加号菜单、发送、5 个底栏，`App.vue:1213,1384`）；山门 4 个（开始、续接、存档管理、设置，`App.vue:1201`）；失败轮给错误块和“重试本轮”按钮（`App.vue:1298`）；重试确认框写明可能再次计费（`App.vue:789`）；已有进度时点“开始新的人生”先问一句（`App.vue:1068`）；清空确认框写明“此操作不可恢复。”（`App.vue:1120`）；空输入框点发送箭头，生命阶段静默发“继续”（`App.vue:918`）。
- **桌面 vs 手机：** 断点只用来算动画（导航 900px、轨道 1100px/760px，`App.vue:255-257`），实际位置在 `styles.css` 里。手机：发送按钮和底栏在底部三分之一（拇指区），顶栏工具和模型胶囊在顶部、够不着（`App.vue:1361,1382,1213,1229`）；复制要长按 480ms（`App.vue:289`）。桌面：Tab 填入提示句（`App.vue:966`）、Enter 发送、Escape 关加号菜单、右键出复制菜单（`App.vue:1332,977,278`）。两端共有的死角：读正文沉浸模式时底栏消失（`App.vue:1382`）；卷首折叠后只剩折叠条（`App.vue:1244`）。
- **能打磨的两处：** ① “续接前缘”禁用时写一句为什么没得续（`App.vue:1202`）；② 失败提示别 2.4 秒自动消失，常驻到用户关掉（`App.vue:418`）。
