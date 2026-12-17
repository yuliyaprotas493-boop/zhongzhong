import { candidate } from '../shared'
export default candidate({
  id: "zz.clue.foreshadow", name: "伏笔埋用收", category: "伏笔线索", trigger: "已有钩子被触及",
  input: "命中钩子及前证；缺失或失败时标明未知。", output: "可用或暂缓的依据（内部方法结果，具体机器协议待定）",
  constraints: ["不强制每轮回收", '服从现行合同、授权与权威机制；不执行工具或修改存档。'],
  source: "plotBook.ts「钩子埋用收」", evaluation: { positive: "触及既有钩子", negative: "无前证不捏造兑现", common: '合同冲突、重复加载及同条件开关对照；质量、实际 token、延迟和失败率待测。' }
})
