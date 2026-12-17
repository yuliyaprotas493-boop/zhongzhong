import { candidate } from '../shared'
export default candidate({
  id: "zz.continuity.review", name: "重复与连续性审阅", category: "接续审阅", trigger: "本轮收束",
  input: "本轮草稿及相关历史；缺失或失败时标明未知。", output: "重复动作、人物或时间矛盾清单（内部方法结果，具体机器协议待定）",
  constraints: ["不采用外部固定章型", '服从现行合同、授权与权威机制；不执行工具或修改存档。'],
  source: "directorManual.ts「每轮执行」「档案与记忆」；serial-novel-1m-v4/SKILL.md「写完五查」", evaluation: { positive: "已完成动作被重复", negative: "合理的再次行动", common: '合同冲突、重复加载及同条件开关对照；质量、实际 token、延迟和失败率待测。' }
})
