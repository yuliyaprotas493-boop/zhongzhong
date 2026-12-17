import { candidate } from '../shared'
export default candidate({
  id: "zz.world.naming", name: "起名与去重", category: "世界构建", trigger: "需要新名字",
  input: "已登记正名、别名与查询状态；缺失或失败时标明未知。", output: "候选名称及查重结果（内部方法结果，具体机器协议待定）",
  constraints: ["查询失败不声称无重名", '服从现行合同、授权与权威机制；不执行工具或修改存档。'],
  source: "storyBook.ts「取名」；core/prompt.ts registeredWorldEntries", evaluation: { positive: "能查已有名字", negative: "图鉴不可用", common: '合同冲突、重复加载及同条件开关对照；质量、实际 token、延迟和失败率待测。' }
})
