import { candidate } from '../shared'
export default candidate({
  id: "zz.world.gap", name: "世界设定查缺", category: "世界构建", trigger: "事件需要未设定地点或势力",
  input: "相关知识及本局事实；缺失或失败时标明未知。", output: "已知、未知及可新增范围（内部方法结果，具体机器协议待定）",
  constraints: ["不覆盖设定", '服从现行合同、授权与权威机制；不执行工具或修改存档。'],
  source: "storyBook.ts「世界构建」", evaluation: { positive: "缺失地点", negative: "已有权威设定", common: '合同冲突、重复加载及同条件开关对照；质量、实际 token、延迟和失败率待测。' }
})
