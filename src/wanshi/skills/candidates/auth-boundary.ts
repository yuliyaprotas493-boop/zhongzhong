import { candidate } from '../shared'
export default candidate({
  id: "zz.auth.boundary", name: "授权边界判断", category: "授权决策", trigger: "玩家沉默、等待或行动含糊",
  input: "玩家原话、当前状态与授权；缺失或失败时标明未知。", output: "交还决定或可继续范围的判断（内部方法结果，具体机器协议待定）",
  constraints: ["不代玩家行动", '服从现行合同、授权与权威机制；不执行工具或修改存档。'],
  source: "storyBook.ts「授权与暂停」；core/prompt.ts observation guard", evaluation: { positive: "含糊等待", negative: "已明确授权的行动", common: '合同冲突、重复加载及同条件开关对照；质量、实际 token、延迟和失败率待测。' }
})
