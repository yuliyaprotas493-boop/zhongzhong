import { candidate } from '../shared'
export default candidate({
  id: "zz.trade.auction", name: "拍卖竞价", category: "交易资源", trigger: "明确进入竞价",
  input: "场规、报价与授权；缺失或失败时标明未知。", output: "竞价条件与承诺提示（内部方法结果，具体机器协议待定）",
  constraints: ["不代出价或结算", '服从现行合同、授权与权威机制；不执行工具或修改存档。'],
  source: "storyBook.ts「拍卖与竞价」", evaluation: { positive: "明确竞价", negative: "普通商店询价", common: '合同冲突、重复加载及同条件开关对照；质量、实际 token、延迟和失败率待测。' }
})
