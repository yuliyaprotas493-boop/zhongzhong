import { candidate } from '../shared'
export default candidate({
  id: "zz.trade.cost", name: "资源消耗与代价", category: "交易资源", trigger: "使用资源或承诺代价",
  input: "权威数量与相关规则；缺失或失败时标明未知。", output: "待核资源和代价（内部方法结果，具体机器协议待定）",
  constraints: ["算账由机制执行", '服从现行合同、授权与权威机制；不执行工具或修改存档。'],
  source: "worldLogicBook.ts「资源与代价」；transactionRules.ts", evaluation: { positive: "数量已知的消耗", negative: "数量未知不编余额", common: '合同冲突、重复加载及同条件开关对照；质量、实际 token、延迟和失败率待测。' }
})
