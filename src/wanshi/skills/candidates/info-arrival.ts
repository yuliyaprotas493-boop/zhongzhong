import { candidate } from '../shared'
export default candidate({
  id: "zz.info.arrival", name: "新信息入局", category: "信息", trigger: "新消息出现",
  input: "来源与相关人物所知；缺失或失败时标明未知。", output: "来源及可知变化（内部方法结果，具体机器协议待定）",
  constraints: ["事实归记忆", '服从现行合同、授权与权威机制；不执行工具或修改存档。'],
  source: "plotBook.ts「新事物与消息」", evaluation: { positive: "消息来源明确", negative: "来源不明不当作证实", common: '合同冲突、重复加载及同条件开关对照；质量、实际 token、延迟和失败率待测。' }
})
