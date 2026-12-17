// C5 接线第一层：效果评测与重复加载检测（纯函数）。
// 只对“已经产出的内部方法结果”打分，不读、不写游戏状态，不调模型。
// 评分口径：已做检查项中通过的占比；无结果或无检查项时不编分，score 为 null。
// 成本数字（token/延迟）只记录、不参与评分——上限未实测。
export type EffectGrade = 'pass' | 'fail' | 'inconclusive'

export interface SkillEffectChecks {
  // true=发现冲突；false=无冲突；null/undefined=未检查。
  readonly contractConflict?: boolean | null
  // true=发现重复；false=无重复；null/undefined=未检查。
  readonly duplicate?: boolean | null
  // 'gain'=开关对照有增益；'no-gain'=无增益；null/undefined=未做对照。
  readonly switchControlGain?: 'gain' | 'no-gain' | null
}

export interface SkillEffectInput {
  readonly skillId: string
  // 技能产出的内部方法结果；undefined 表示无结果。
  readonly outcome?: unknown
  readonly checks?: SkillEffectChecks
  readonly cost?: { readonly tokens?: number | null; readonly latencyMs?: number | null }
}

export interface SkillEffectVerdict {
  readonly skillId: string
  // 通过检查数 / 已做检查数；无结果或无检查项时为 null。
  readonly score: number | null
  readonly grade: EffectGrade
  readonly passed: number
  readonly total: number
  readonly reasons: readonly string[]
  readonly costNote: string
}

// token 与延迟上限未实测：成本数字只记录、不参与评分、不设通过线。
export const EVALUATION_COST_TBD = 'token 与延迟上限待定，未实测；成本数字不参与评分。' as const

/** 纯函数：同一输入永远返回同一结论。 */
export function evaluateEffect(input: SkillEffectInput): SkillEffectVerdict {
  const reasons: string[] = []
  if (input.outcome === undefined) {
    return { skillId: input.skillId, score: null, grade: 'inconclusive', passed: 0, total: 0, reasons: ['无结果，不编分'], costNote: EVALUATION_COST_TBD }
  }
  const checks = input.checks ?? {}
  const results: { name: string; passed: boolean }[] = []
  if (checks.contractConflict !== undefined && checks.contractConflict !== null) {
    results.push({ name: '合同冲突检查', passed: checks.contractConflict === false })
  }
  if (checks.duplicate !== undefined && checks.duplicate !== null) {
    results.push({ name: '重复检查', passed: checks.duplicate === false })
  }
  if (checks.switchControlGain !== undefined && checks.switchControlGain !== null) {
    results.push({ name: '同条件开关对照', passed: checks.switchControlGain === 'gain' })
  }
  if (results.length === 0) {
    return { skillId: input.skillId, score: null, grade: 'inconclusive', passed: 0, total: 0, reasons: ['有结果但无检查项，不下结论'], costNote: EVALUATION_COST_TBD }
  }
  const passed = results.filter(r => r.passed).length
  const failed = results.filter(r => !r.passed).map(r => r.name)
  if (failed.length > 0) reasons.push(`未通过：${failed.join('、')}`)
  else reasons.push('已做检查全部通过')
  const score = passed / results.length
  return {
    skillId: input.skillId,
    score,
    grade: failed.length === 0 ? 'pass' : 'fail',
    passed,
    total: results.length,
    reasons,
    costNote: EVALUATION_COST_TBD,
  }
}

export interface DuplicateLoadReport {
  readonly total: number
  readonly unique: number
  readonly duplicates: readonly { readonly id: string; readonly count: number }[]
  readonly hasConflict: boolean
  readonly reasons: readonly string[]
}

/** 纯函数：只检测、不自动解决。同一 id 出现多次即报冲突，不抛错、不去重。 */
export function detectDuplicateLoads(ids: readonly string[]): DuplicateLoadReport {
  const counts = new Map<string, number>()
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1)
  const duplicates = [...counts.entries()]
    .filter(([, count]) => count > 1)
    .map(([id, count]) => ({ id, count }))
  const reasons = duplicates.length === 0
    ? ['无重复加载']
    : duplicates.map(d => `重复加载：${d.id} 共 ${d.count} 次，待裁决，不自动去重`)
  return { total: ids.length, unique: counts.size, duplicates, hasConflict: duplicates.length > 0, reasons }
}
