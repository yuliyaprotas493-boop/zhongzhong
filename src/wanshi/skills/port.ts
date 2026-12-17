// C5 接线第一层：引擎侧接线口。
// 只定义引擎将来调用技能接线层的方式（查候选、按需加载、触发评测、效果评测、
// 重复加载检测），不实现引擎挂钩，不动 engine.ts 与 App.vue。
// 下一波做真实触发挂钩时，引擎按此接口调用，不直接碰注册表内部。
import { findSkills, loadSkill, skillIndex } from './index'
import type { SkillIndexEntry, SkillSpec } from './types'
import { evaluateAllTriggers, evaluateTrigger, type TriggerSignal, type TriggerVerdict } from './trigger'
import { detectDuplicateLoads, evaluateEffect, type DuplicateLoadReport, type SkillEffectInput, type SkillEffectVerdict } from './evaluation'

export interface EngineSkillPort {
  listCandidates(): readonly SkillIndexEntry[]
  findCandidates(query: { category?: string; text?: string }): readonly SkillIndexEntry[]
  loadSkill(id: string): Promise<SkillSpec | undefined>
  evaluateTrigger(skillId: string, signal: TriggerSignal): TriggerVerdict
  evaluateAllTriggers(signal: TriggerSignal): readonly TriggerVerdict[]
  evaluateEffect(input: SkillEffectInput): SkillEffectVerdict
  detectDuplicateLoads(ids: readonly string[]): DuplicateLoadReport
}

/** 接线口的唯一实现：组合注册表与两个纯函数评测，不含引擎逻辑。 */
export function createEngineSkillPort(): EngineSkillPort {
  return {
    listCandidates: () => skillIndex,
    findCandidates: (query) => findSkills(query),
    loadSkill: (id) => loadSkill(id),
    evaluateTrigger: (skillId, signal) => evaluateTrigger(skillId, signal),
    evaluateAllTriggers: (signal) => evaluateAllTriggers(signal),
    evaluateEffect: (input) => evaluateEffect(input),
    detectDuplicateLoads: (ids) => detectDuplicateLoads(ids),
  }
}

export const engineSkillPort: EngineSkillPort = createEngineSkillPort()
