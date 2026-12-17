// 从 v59 单文件提取：五维基准与展示元数据
export const BASE_STATS={health:60,wealth:30,mood:60,wisdom:30,bond:30}

// 五维展示名与配色（唯一真源）：低饱和纸墨调，朱 / 黄褐 / 青 / 蓝灰 / 紫灰，只作区分不抢正文
export const STAT_META={health:['身体','#9b6a5c'],wealth:['财产','#8a7a5b'],mood:['心性','#6e8079'],wisdom:['见识','#6a7482'],bond:['关系','#7a6a78']}

/** Exact read-only path of an already public five-dimensional stat. */
export const statDataRef = <K extends keyof typeof STAT_META>(key: K): `stats.${K}` => `stats.${key}`;

// 五维说明（对齐 v59 STAT_DESC，点状态条弹出）
export const STAT_DESC: Record<string, string> = {
  health: '身体决定伤势、劳累与病痛的承受力，归零常意味着此身难支。',
  wealth: '财产是现金、物资与灵石的合计，花销与进项都在这里体现。',
  mood: '心性影响判断、定力与情绪波动，低落时易行差踏错。',
  wisdom: '见识关乎学识、见闻与眼界，决定你能看懂多少门道。',
  bond: '关系是人际往来与信任的深浅，患难与共处都会改变它。',
}
