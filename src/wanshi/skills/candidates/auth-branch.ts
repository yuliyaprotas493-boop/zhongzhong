import { candidate } from '../shared'
export default candidate({
  id: "zz.auth.branch", name: "玩家分岔选项", category: "授权决策", trigger: "有真实重大决定",
  input: "已知取舍与玩家权限；缺失或失败时标明未知。", output: "可知取舍及自由回应的组织建议（内部方法结果，具体机器协议待定）",
  constraints: ["不复制输出协议", '服从现行合同、授权与权威机制；不执行工具或修改存档。'],
  source: "coreContract.ts「[选]」", evaluation: { positive: "真正有取舍", negative: "无需决定的叙述", common: '合同冲突、重复加载及同条件开关对照；质量、实际 token、延迟和失败率待测。' }
})
