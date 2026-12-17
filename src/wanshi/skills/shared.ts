import type { SkillSpec } from './types'
export function candidate(spec: Omit<SkillSpec, 'version' | 'status' | 'budget' | 'promotion' | 'retirement' | 'license'>): SkillSpec {
  return { ...spec, version: null, status: 'candidate', budget: '仅按需加载方法及必要事实引用；token 与延迟上限待实测。', promotion: '核实来源与许可、确定接口和触发；正反例、合同冲突及同条件开关对照通过并证明增益与成本可接受。', retirement: '冲突、回归、许可问题、无可证明增益或权威实现替代时停用并评估退役；保留原因、版本、替代和回滚记录。', license: '来源许可待核；未复制外部内容。' }
}
