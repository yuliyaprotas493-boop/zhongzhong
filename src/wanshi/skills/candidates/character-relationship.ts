import { candidate } from '../shared'
export default candidate({
  id: "zz.character.relationship", name: "人物关系变化", category: "人物", trigger: "关系或物权拟变化",
  input: "相关事件、关系和权威归属；缺失或失败时标明未知。", output: "原因与后果建议（内部方法结果，具体机器协议待定）",
  constraints: ["账目由权威数据提供", '服从现行合同、授权与权威机制；不执行工具或修改存档。'],
  source: "plotBook.ts「关系与物品归属」", evaluation: { positive: "有事件支撑变化", negative: "无事实支撑改变归属", common: '合同冲突、重复加载及同条件开关对照；质量、实际 token、延迟和失败率待测。' }
})
