import type { SkillIndexEntry, SkillSpec } from './types'
export type { SkillIndexEntry, SkillSpec } from './types'

// 索引只含发现信息，完整规格通过独立模块按需加载。
export const skillIndex: readonly SkillIndexEntry[] = [
  { id: "zz.auth.boundary", name: "授权边界判断", category: "授权决策", trigger: "玩家沉默、等待或行动含糊" },
  { id: "zz.auth.multi_action", name: "多项行动协调", category: "授权决策", trigger: "同轮多个行动" },
  { id: "zz.auth.branch", name: "玩家分岔选项", category: "授权决策", trigger: "有真实重大决定" },
  { id: "zz.continuity.anchor", name: "剧情接续回锚", category: "接续审阅", trigger: "续写前" },
  { id: "zz.character.motive", name: "人物动机推演", category: "人物", trigger: "重要人物拟行动" },
  { id: "zz.character.introduction", name: "新人物登场", category: "人物", trigger: "新人物拟登场" },
  { id: "zz.character.relationship", name: "人物关系变化", category: "人物", trigger: "关系或物权拟变化" },
  { id: "zz.info.misjudgment", name: "信息与误判", category: "信息", trigger: "信息不对称、传闻或推断" },
  { id: "zz.clue.foreshadow", name: "伏笔埋用收", category: "伏笔线索", trigger: "已有钩子被触及" },
  { id: "zz.clue.storyline", name: "人物目标与故事线", category: "伏笔线索", trigger: "需安排或交接故事线" },
  { id: "zz.plot.orchestration", name: "情节调度", category: "情节后果", trigger: "谋划、交易或对抗命中" },
  { id: "zz.info.arrival", name: "新信息入局", category: "信息", trigger: "新消息出现" },
  { id: "zz.plot.consequence", name: "意外与后果", category: "情节后果", trigger: "发生意外" },
  { id: "zz.combat.aftermath", name: "战斗与善后", category: "对抗险境", trigger: "战斗触发" },
  { id: "zz.combat.realm", name: "境界差判断", category: "对抗险境", trigger: "对抗或识别涉及修为" },
  { id: "zz.trade.cost", name: "资源消耗与代价", category: "交易资源", trigger: "使用资源或承诺代价" },
  { id: "zz.trade.bargain", name: "交易与议价", category: "交易资源", trigger: "询价或买卖" },
  { id: "zz.trade.auction", name: "拍卖竞价", category: "交易资源", trigger: "明确进入竞价" },
  { id: "zz.world.naming", name: "起名与去重", category: "世界构建", trigger: "需要新名字" },
  { id: "zz.world.gap", name: "世界设定查缺", category: "世界构建", trigger: "事件需要未设定地点或势力" },
  { id: "zz.combat.hazard", name: "险地与禁制", category: "对抗险境", trigger: "涉及险地" },
  { id: "zz.opening.first", name: "首章开场", category: "开场表达", trigger: "首个人生场景且有已抽底牌" },
  { id: "zz.opening.expression", name: "场景与正文表达", category: "开场表达", trigger: "需推进对话、情绪或行动" },
  { id: "zz.continuity.review", name: "重复与连续性审阅", category: "接续审阅", trigger: "本轮收束" }
]
const loaders: Record<string, () => Promise<{ default: SkillSpec }>> = {
  "zz.auth.boundary": () => import('./candidates/auth-boundary'),
  "zz.auth.multi_action": () => import('./candidates/auth-multi_action'),
  "zz.auth.branch": () => import('./candidates/auth-branch'),
  "zz.continuity.anchor": () => import('./candidates/continuity-anchor'),
  "zz.character.motive": () => import('./candidates/character-motive'),
  "zz.character.introduction": () => import('./candidates/character-introduction'),
  "zz.character.relationship": () => import('./candidates/character-relationship'),
  "zz.info.misjudgment": () => import('./candidates/info-misjudgment'),
  "zz.clue.foreshadow": () => import('./candidates/clue-foreshadow'),
  "zz.clue.storyline": () => import('./candidates/clue-storyline'),
  "zz.plot.orchestration": () => import('./candidates/plot-orchestration'),
  "zz.info.arrival": () => import('./candidates/info-arrival'),
  "zz.plot.consequence": () => import('./candidates/plot-consequence'),
  "zz.combat.aftermath": () => import('./candidates/combat-aftermath'),
  "zz.combat.realm": () => import('./candidates/combat-realm'),
  "zz.trade.cost": () => import('./candidates/trade-cost'),
  "zz.trade.bargain": () => import('./candidates/trade-bargain'),
  "zz.trade.auction": () => import('./candidates/trade-auction'),
  "zz.world.naming": () => import('./candidates/world-naming'),
  "zz.world.gap": () => import('./candidates/world-gap'),
  "zz.combat.hazard": () => import('./candidates/combat-hazard'),
  "zz.opening.first": () => import('./candidates/opening-first'),
  "zz.opening.expression": () => import('./candidates/opening-expression'),
  "zz.continuity.review": () => import('./candidates/continuity-review')
}
export function findSkills(query: { category?: string; text?: string } = {}): readonly SkillIndexEntry[] {
  const text = query.text?.trim().toLocaleLowerCase()
  return skillIndex.filter(s => (!query.category || s.category === query.category) && (!text || [s.id, s.name, s.category, s.trigger].some(v => v.toLocaleLowerCase().includes(text))))
}
/** 显式选择候选；未知 id 返回 undefined。调用方负责权威触发、输入检查和晋级门。 */
export async function loadSkill(id: string): Promise<SkillSpec | undefined> {
  if (!Object.hasOwn(loaders, id)) return undefined
  return (await loaders[id]()).default
}
