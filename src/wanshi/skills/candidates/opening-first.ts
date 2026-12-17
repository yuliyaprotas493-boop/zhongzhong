import { candidate } from '../shared'
export default candidate({
  id: "zz.opening.first", name: "首章开场", category: "开场表达", trigger: "首个人生场景且有已抽底牌",
  input: "匹配条目及结果；缺失或失败时标明未知。", output: "开场结构建议（内部方法结果，具体机器协议待定）",
  constraints: ["不重新抽取、不复用具体剧情", '服从现行合同、授权与权威机制；不执行工具或修改存档。'],
  source: "openingScenes.ts；core/prompt.ts openingLifeContext", evaluation: { positive: "首轮且有匹配", negative: "后续轮次", common: '合同冲突、重复加载及同条件开关对照；质量、实际 token、延迟和失败率待测。' }
})
