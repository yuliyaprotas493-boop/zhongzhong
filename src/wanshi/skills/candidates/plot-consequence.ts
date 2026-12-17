import { candidate } from '../shared'
export default candidate({
  id: "zz.plot.consequence", name: "意外与后果", category: "情节后果", trigger: "发生意外",
  input: "已有条件和权威后果规则；缺失或失败时标明未知。", output: "可见代价推演（内部方法结果，具体机器协议待定）",
  constraints: ["硬规则优先", '服从现行合同、授权与权威机制；不执行工具或修改存档。'],
  source: "plotBook.ts「意外剧情」；consequenceRules.ts", evaluation: { positive: "条件支持代价", negative: "凭空惩罚", common: '合同冲突、重复加载及同条件开关对照；质量、实际 token、延迟和失败率待测。' }
})
