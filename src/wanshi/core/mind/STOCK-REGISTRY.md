# MIND 目录与存量登记决策（REPORT-063，隔离副本首批）

## 目录决策（最小耦合）

- MIND 引擎单独建 `src/wanshi/core/mind/`（types/migrate/wordTables/
  stockGuard/index），**零豁免**：新代码零题材词，实验室 grepGuardV45
  实扫本目录须 pass（证据见 REPORT-063）。理由：新代码零题材词是可达标
  的，不等存量清零；MIND 接入不被存量 78 个引擎层登记词阻塞，新代码
  也不背存量锅。
- 存量登记清单数据在 `src/wanshi/core/mind-stock-registry.json`（本目录
  的**同级数据文件**，不进零豁免目录）。理由：清单本身必然含被登记的
  题材词，它是"关于存量的数据"不是引擎代码；放进零豁免目录会污染
  扫描面、逼出豁免口子。判定机制 `stockGuard.ts:checkStockHits` 在本
  目录内（纯机制零题材词），数据在外，机制与数据分离。
- 世界词表数据在 `src/wanshi/text/worldTables.ts`（数据层），由
  `text/genres.ts` 单点合并进世界定义。理由：22 个世界经
  `text/catalog/entry.ts` 的 `entry()` 助手分散在 9 个 catalog 文件，
  逐文件挂表要改 9 文件 + 助手签名；单点合并只动 genres.ts 一处装配，
  catalog 文件零改动，耦合最小。`Genre` 接口加可选
  `synonymGroups/antonymPairs`，未填表世界 = 空表退化不报错。

## 登记口径

实扫基线：grepGuardV45 扫 `src/wanshi`，scanned=416、hits=212
（lint 级，词表 17 词非穷尽，守卫定格 lint 级不再升版）。

| 层 | 文件 | 口径 |
|---|---|---|
| 零豁免 `core/mind/` | 本目录 | 命中不查清单直接 fail |
| 引擎层存量 | 36 文件 / 78 登记词 | 逐文件列词+理由；新增词/新文件即未登记 fail |
| 数据层豁免 | 19 文件（含新增 text/worldTables.ts 与登记清单自身） | 逐文件列名，禁目录通配 |
| 表现层豁免 | 10 文件 | 逐文件列名，禁目录通配 |

防逃逸：豁免只认清单里逐个列名的文件，新引擎文件藏进 text/ 或 ui/
不在清单内即未登记 fail；登记了但扫描不再命中的条目报
staleRegistrations 提示删登记（不 fail，防清单只增不减变摆设）。

## 移植取舍（不搬 554KB 实验室文件）

只搬迁移/校验与词表注入的语义进 TS（migrate.ts/wordTables.ts）；
grep 守卫常量折叠、差分仪器、体积门等是实验室 lint/审判工具，
不是生产运行时，不进生产。两处生产口径差异（未知版本隔离不读、
raw 截断无 sha256）见 migrate.ts 头注。
