import { candidate } from '../shared'
export default candidate({
  id: "zz.info.misjudgment", name: "信息与误判", category: "信息", trigger: "信息不对称、传闻或推断",
  input: "信息来源与人物所知；缺失或失败时标明未知。", output: "来源、所知与推断的区分（内部方法结果，具体机器协议待定）",
  constraints: ["不全知", '服从现行合同、授权与权威机制；不执行工具或修改存档。'],
  source: "worldLogicBook.ts「信息与误判」", evaluation: { positive: "人物听到传闻", negative: "无渠道获知秘密", common: '合同冲突、重复加载及同条件开关对照；质量、实际 token、延迟和失败率待测。' }
})
