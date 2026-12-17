import { candidate } from '../shared'
export default candidate({
  id: "zz.trade.bargain", name: "交易与议价", category: "交易资源", trigger: "询价或买卖",
  input: "已知价格、授权与对手条件；缺失或失败时标明未知。", output: "议价建议及未知项（内部方法结果，具体机器协议待定）",
  constraints: ["不代结算", '服从现行合同、授权与权威机制；不执行工具或修改存档。'],
  source: "storyBook.ts「设定特化区」普通商店交易；transactionRules.ts", evaluation: { positive: "明确询价", negative: "仅提到商店", common: '合同冲突、重复加载及同条件开关对照；质量、实际 token、延迟和失败率待测。' }
})
