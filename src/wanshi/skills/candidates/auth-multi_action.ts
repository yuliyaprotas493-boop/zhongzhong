import { candidate } from '../shared'
export default candidate({
  id: "zz.auth.multi_action", name: "多项行动协调", category: "授权决策", trigger: "同轮多个行动",
  input: "各行动、依赖与状态；缺失或失败时标明未知。", output: "并行或互斥关系（内部方法结果，具体机器协议待定）",
  constraints: ["不虚构可执行性", '服从现行合同、授权与权威机制；不执行工具或修改存档。'],
  source: "storyBook.ts「行动选择」", evaluation: { positive: "两项互斥", negative: "单一行动", common: '合同冲突、重复加载及同条件开关对照；质量、实际 token、延迟和失败率待测。' }
})
