// MIND 欲望 kind 通用注册表（REPORT-093，合流副本预演，
// 默认关）：080 的 kind 门要求宿主供给注册表，未供给欲望
// 投影恒空；089–092 登记注册表数据不存在。本表是题材无关
// 的通用人类欲望类目——实验室 desire.js 八类英文码 + 中文
// 等值词，任何世界都成立，不含题材专属词。世界定义可经
// appSupply 显式 knownKinds 覆盖（含显式空注册表）；未显式
// 供给时默认供给本表，欲望块不再恒空。未注册 kind 仍按
// 080 门抑制不打印（kind 自由文本可载秘密）。
export const MIND_DESIRE_KINDS: readonly string[] = [
  'wealth', 'power', 'revenge', 'love',
  'knowledge', 'survival', 'freedom', 'status',
  '求财', '求权', '复仇', '情爱',
  '求知', '求生', '自由', '名望',
];
