import { candidate } from '../shared'
export default candidate({
  id: "zz.combat.hazard", name: "险地与禁制", category: "对抗险境", trigger: "涉及险地",
  input: "当前地点规则、窗口和人物所知；缺失或失败时标明未知。", output: "条件与未知项（内部方法结果，具体机器协议待定）",
  constraints: ["不捏造规则", '服从现行合同、授权与权威机制；不执行工具或修改存档。'],
  source: "worldLogicBook.ts「禁制与险地」", evaluation: { positive: "已知禁制", negative: "地点规则未知", common: '合同冲突、重复加载及同条件开关对照；质量、实际 token、延迟和失败率待测。' }
})
