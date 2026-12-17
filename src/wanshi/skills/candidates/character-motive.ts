import { candidate } from '../shared'
export default candidate({
  id: "zz.character.motive", name: "人物动机推演", category: "人物", trigger: "重要人物拟行动",
  input: "人物所知、目标与相关事实；缺失或失败时标明未知。", output: "可能动机及依据（内部方法结果，具体机器协议待定）",
  constraints: ["区分推断与事实", '服从现行合同、授权与权威机制；不执行工具或修改存档。'],
  source: "worldLogicBook.ts「人物内核→行为」；plotBook.ts「人物驱动」", evaluation: { positive: "目标与行动有因果", negative: "无目标证据时不编造", common: '合同冲突、重复加载及同条件开关对照；质量、实际 token、延迟和失败率待测。' }
})
