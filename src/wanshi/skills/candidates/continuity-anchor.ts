import { candidate } from '../shared'
export default candidate({
  id: "zz.continuity.anchor", name: "剧情接续回锚", category: "接续审阅", trigger: "续写前",
  input: "最近状态、未决事项及相关事实引用；缺失或失败时标明未知。", output: "回锚与未决事项清单（内部方法结果，具体机器协议待定）",
  constraints: ["未知标为未知", '服从现行合同、授权与权威机制；不执行工具或修改存档。'],
  source: "plotBook.ts「卷宗心法」；serial-novel-1m-v4/SKILL.md「写完五查」", evaluation: { positive: "未决行动续写", negative: "无历史时不编造", common: '合同冲突、重复加载及同条件开关对照；质量、实际 token、延迟和失败率待测。' }
})
