import { candidate } from '../shared'
export default candidate({
  id: "zz.combat.realm", name: "境界差判断", category: "对抗险境", trigger: "对抗或识别涉及修为",
  input: "已知境界与相关例外；缺失或失败时标明未知。", output: "境界差与例外的依据（内部方法结果，具体机器协议待定）",
  constraints: ["未知不猜", '服从现行合同、授权与权威机制；不执行工具或修改存档。'],
  source: "worldLogicBook.ts「境界差与越阶」", evaluation: { positive: "境界已知", negative: "境界未知", common: '合同冲突、重复加载及同条件开关对照；质量、实际 token、延迟和失败率待测。' }
})
