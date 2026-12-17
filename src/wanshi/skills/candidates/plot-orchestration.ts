import { candidate } from '../shared'
export default candidate({
  id: "zz.plot.orchestration", name: "情节调度", category: "情节后果", trigger: "谋划、交易或对抗命中",
  input: "当前情境、授权与相关事实；缺失或失败时标明未知。", output: "举措与回应建议（内部方法结果，具体机器协议待定）",
  constraints: ["注意与情境注入重复", '服从现行合同、授权与权威机制；不执行工具或修改存档。'],
  source: "plotBook.ts「叙事调度」；core/scenarioInjection.ts", evaluation: { positive: "对抗有双方条件", negative: "无相关情境", common: '合同冲突、重复加载及同条件开关对照；质量、实际 token、延迟和失败率待测。' }
})
