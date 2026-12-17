import { candidate } from '../shared'
export default candidate({
  id: "zz.combat.aftermath", name: "战斗与善后", category: "对抗险境", trigger: "战斗触发",
  input: "准备、相关克制规则与状态；缺失或失败时标明未知。", output: "战斗及善后考量（内部方法结果，具体机器协议待定）",
  constraints: ["不自行结算", '服从现行合同、授权与权威机制；不执行工具或修改存档。'],
  source: "plotBook.ts「战斗与善后」；worldLogicBook.ts「斗法与克制」", evaluation: { positive: "已发生对抗", negative: "无战斗信号", common: '合同冲突、重复加载及同条件开关对照；质量、实际 token、延迟和失败率待测。' }
})
