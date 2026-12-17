import { candidate } from '../shared'
export default candidate({
  id: "zz.character.introduction", name: "新人物登场", category: "人物", trigger: "新人物拟登场",
  input: "角色需要与已登记事实；缺失或失败时标明未知。", output: "登场建议及依据（内部方法结果，具体机器协议待定）",
  constraints: ["不覆盖已有设定", '服从现行合同、授权与权威机制；不执行工具或修改存档。'],
  source: "plotBook.ts「新人物」", evaluation: { positive: "有叙事需要", negative: "既有人物足以承担", common: '合同冲突、重复加载及同条件开关对照；质量、实际 token、延迟和失败率待测。' }
})
