import { candidate } from '../shared'
export default candidate({
  id: "zz.clue.storyline", name: "人物目标与故事线", category: "伏笔线索", trigger: "需安排或交接故事线",
  input: "当前线索、人物目标与因果；缺失或失败时标明未知。", output: "关联及未决线索（内部方法结果，具体机器协议待定）",
  constraints: ["不造全量台账", '服从现行合同、授权与权威机制；不执行工具或修改存档。'],
  source: "plotBook.ts「故事线账」", evaluation: { positive: "故事线交接", negative: "无线索不补造历史", common: '合同冲突、重复加载及同条件开关对照；质量、实际 token、延迟和失败率待测。' }
})
