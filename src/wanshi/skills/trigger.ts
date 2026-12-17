// C5 接线第一层：触发评测（纯函数）。
// 只回答“按已给信号，这个候选技能该不该醒”，不读、不写游戏状态，
// 不调模型、不碰引擎。信号由调用方（下一波的引擎挂钩）按权威事实填；
// 信号未给出的字段一律判“待定”，不猜、不触发。
// 触发阈值与判定标准凡无实测依据的，一律写进 PENDING_THRESHOLDS，不编数字。
import type { SkillIndexEntry } from './types'

export type TriggerDecision = 'trigger' | 'no-trigger' | 'undetermined'

export interface TriggerSignal {
  readonly playerSilent?: boolean
  readonly playerWaiting?: boolean
  readonly playerActionVague?: boolean
  readonly playerAuthorized?: boolean
  readonly multipleActions?: boolean
  readonly majorDecision?: boolean
  readonly isContinuation?: boolean
  readonly hasHistory?: boolean
  readonly characterActing?: boolean
  readonly characterGoalKnown?: boolean
  readonly newCharacterNeeded?: boolean
  readonly relationshipChanging?: boolean
  readonly eventSupportsChange?: boolean
  readonly infoAsymmetric?: boolean
  readonly characterHasChannel?: boolean
  readonly hookTouched?: boolean
  readonly hookEvidenceKnown?: boolean
  readonly storylineHandover?: boolean
  readonly hasClues?: boolean
  readonly plotHit?: boolean
  readonly newMessage?: boolean
  readonly messageSourceKnown?: boolean
  readonly unexpectedEvent?: boolean
  readonly consequenceSupported?: boolean
  readonly combatStarted?: boolean
  readonly realmInvolved?: boolean
  readonly realmKnown?: boolean
  readonly resourceUsed?: boolean
  readonly amountKnown?: boolean
  readonly tradeSignal?: boolean
  readonly auctionEntered?: boolean
  readonly needsName?: boolean
  readonly registryAvailable?: boolean
  readonly settingMissing?: boolean
  readonly settingKnown?: boolean
  readonly hazardInvolved?: boolean
  readonly hazardRulesKnown?: boolean
  readonly isFirstTurn?: boolean
  readonly openingDrawn?: boolean
  readonly needsExpression?: boolean
  readonly factsSupport?: boolean
  readonly turnClosing?: boolean
  readonly draftAvailable?: boolean
}

export interface TriggerVerdict {
  readonly skillId: string
  readonly decision: TriggerDecision
  readonly reasons: readonly string[]
  readonly missingInputs: readonly string[]
  readonly pendingThresholds: readonly string[]
}

// 未实测的触发判定标准与阈值：只列名称与待定原因，不编数字、不编判定规则。
// 评测结论里原样带出，供调用方与下一波实测时认领。
export const PENDING_THRESHOLDS: Readonly<Record<string, readonly string[]>> = {
  'zz.auth.boundary': ['“行动含糊”判定标准待定'],
  'zz.auth.branch': ['“重大决定”阈值待定'],
  'zz.character.motive': ['“重要人物”判定标准待定'],
  'zz.character.introduction': ['“叙事需要”判定标准待定'],
  'zz.plot.orchestration': ['“谋划/交易/对抗命中”判定标准待定'],
  'zz.plot.consequence': ['“条件支持代价”判定标准待定'],
  'zz.opening.expression': ['“需推进对话/情绪/行动”判定标准待定'],
  'zz.continuity.review': ['“合理的再次行动”判定标准待定'],
}

interface TriggerRule {
  readonly triggerText: string
  readonly requireAll?: readonly (keyof TriggerSignal)[]
  readonly requireAny?: readonly (keyof TriggerSignal)[]
  readonly forbidAny?: readonly (keyof TriggerSignal)[]
}

// 规则逐条取自 module20 P1 规格的触发条件与正反例：
// requireAll 须全为真；requireAny 至少一个为真；forbidAny 任一为真即排除触发；
// 任一必需字段未给出（undefined）即判待定，不触发。
// 顺序与 skillIndex 的 24 项一致。
export const TRIGGER_RULES: Readonly<Record<string, TriggerRule>> = {
  'zz.auth.boundary': { triggerText: '玩家沉默、等待或行动含糊', requireAny: ['playerSilent', 'playerWaiting', 'playerActionVague'], forbidAny: ['playerAuthorized'] },
  'zz.auth.multi_action': { triggerText: '同轮多个行动', requireAll: ['multipleActions'] },
  'zz.auth.branch': { triggerText: '有真实重大决定', requireAll: ['majorDecision'] },
  'zz.continuity.anchor': { triggerText: '续写前', requireAll: ['isContinuation', 'hasHistory'] },
  'zz.character.motive': { triggerText: '重要人物拟行动', requireAll: ['characterActing', 'characterGoalKnown'] },
  'zz.character.introduction': { triggerText: '新人物拟登场', requireAll: ['newCharacterNeeded'] },
  'zz.character.relationship': { triggerText: '关系或物权拟变化', requireAll: ['relationshipChanging', 'eventSupportsChange'] },
  'zz.info.misjudgment': { triggerText: '信息不对称、传闻或推断', requireAll: ['infoAsymmetric', 'characterHasChannel'] },
  'zz.clue.foreshadow': { triggerText: '已有钩子被触及', requireAll: ['hookTouched', 'hookEvidenceKnown'] },
  'zz.clue.storyline': { triggerText: '需安排或交接故事线', requireAll: ['storylineHandover', 'hasClues'] },
  'zz.plot.orchestration': { triggerText: '谋划、交易或对抗命中', requireAll: ['plotHit'] },
  'zz.info.arrival': { triggerText: '新消息出现', requireAll: ['newMessage', 'messageSourceKnown'] },
  'zz.plot.consequence': { triggerText: '发生意外', requireAll: ['unexpectedEvent', 'consequenceSupported'] },
  'zz.combat.aftermath': { triggerText: '战斗触发', requireAll: ['combatStarted'] },
  'zz.combat.realm': { triggerText: '对抗或识别涉及修为', requireAll: ['realmInvolved', 'realmKnown'] },
  'zz.trade.cost': { triggerText: '使用资源或承诺代价', requireAll: ['resourceUsed', 'amountKnown'] },
  'zz.trade.bargain': { triggerText: '询价或买卖', requireAll: ['tradeSignal'] },
  'zz.trade.auction': { triggerText: '明确进入竞价', requireAll: ['auctionEntered'] },
  'zz.world.naming': { triggerText: '需要新名字', requireAll: ['needsName', 'registryAvailable'] },
  'zz.world.gap': { triggerText: '事件需要未设定地点或势力', requireAll: ['settingMissing'], forbidAny: ['settingKnown'] },
  'zz.combat.hazard': { triggerText: '涉及险地', requireAll: ['hazardInvolved', 'hazardRulesKnown'] },
  'zz.opening.first': { triggerText: '首个人生场景且有已抽底牌', requireAll: ['isFirstTurn', 'openingDrawn'] },
  'zz.opening.expression': { triggerText: '需推进对话、情绪或行动', requireAll: ['needsExpression', 'factsSupport'] },
  'zz.continuity.review': { triggerText: '本轮收束', requireAll: ['turnClosing', 'draftAvailable'] },
}

export function pendingThresholdsFor(skillId: string): readonly string[] {
  return PENDING_THRESHOLDS[skillId] ?? []
}

/** 纯函数：同一技能 id 与同一信号，永远返回同一结论。未知 id 不抛错，判待定。 */
export function evaluateTrigger(skillId: string, signal: TriggerSignal): TriggerVerdict {
  const rule = TRIGGER_RULES[skillId]
  const pending = pendingThresholdsFor(skillId)
  if (!rule) {
    return { skillId, decision: 'undetermined', reasons: ['未知技能 id，未注册'], missingInputs: [], pendingThresholds: pending }
  }
  // 排除条件为真，是确定的不触发，优先于信号缺失。
  const hitExclusion = (rule.forbidAny ?? []).find(f => signal[f] === true)
  if (hitExclusion !== undefined) {
    return { skillId, decision: 'no-trigger', reasons: [`排除条件成立：${hitExclusion}`], missingInputs: [], pendingThresholds: pending }
  }
  // 必需信号未给出，判待定，不触发。
  const missing: string[] = []
  for (const f of rule.requireAll ?? []) if (signal[f] === undefined) missing.push(f)
  const anyFields = rule.requireAny ?? []
  if (anyFields.length > 0 && anyFields.every(f => signal[f] === undefined)) missing.push(...anyFields)
  if (missing.length > 0) {
    return { skillId, decision: 'undetermined', reasons: [`信号未提供，无法判定：${missing.join('、')}`], missingInputs: missing, pendingThresholds: pending }
  }
  // 必需条件明确为假，是确定的不触发。
  const failedAll = (rule.requireAll ?? []).filter(f => signal[f] === false)
  if (failedAll.length > 0) {
    return { skillId, decision: 'no-trigger', reasons: [`必需条件不成立：${failedAll.join('、')}`], missingInputs: [], pendingThresholds: pending }
  }
  if (anyFields.length > 0 && anyFields.every(f => signal[f] === false)) {
    return { skillId, decision: 'no-trigger', reasons: [`触发信号均不成立：${anyFields.join('、')}`], missingInputs: [], pendingThresholds: pending }
  }
  return { skillId, decision: 'trigger', reasons: [`触发条件成立：${rule.triggerText}`], missingInputs: [], pendingThresholds: pending }
}

/** 纯函数：对全部 24 个候选逐项评测，按规则表顺序返回。 */
export function evaluateAllTriggers(signal: TriggerSignal): readonly TriggerVerdict[] {
  return Object.keys(TRIGGER_RULES).map(id => evaluateTrigger(id, signal))
}

/** 规则表是否恰好覆盖注册表的 24 个候选（不多不少）。供测试与接线口自查。 */
export function triggerRulesCover(index: readonly SkillIndexEntry[]): boolean {
  const ruleIds = Object.keys(TRIGGER_RULES)
  return ruleIds.length === index.length && index.every(entry => Object.hasOwn(TRIGGER_RULES, entry.id))
}
