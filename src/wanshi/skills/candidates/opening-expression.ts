import { candidate } from '../shared'
export default candidate({
  id: "zz.opening.expression", name: "场景与正文表达", category: "开场表达", trigger: "需推进对话、情绪或行动",
  input: "相关事实和授权；缺失或失败时标明未知。", output: "场面组织建议（内部方法结果，具体机器协议待定）",
  constraints: ["不新增事实或改输出协议", '服从现行合同、授权与权威机制；不执行工具或修改存档。'],
  source: "storyBook.ts「正文与人物」「写法」", evaluation: { positive: "有事实支撑的对话", negative: "无依据编造情绪事实", common: '合同冲突、重复加载及同条件开关对照；质量、实际 token、延迟和失败率待测。' }
})
