# GenUI 第二阶段最小架构实验（实验目录，不进生产）

- 任务书：`~/workspace/goals/second-chance/work/genui-arch-exp2-brief-20261211.md`
- 报告：`~/workspace/goals/second-chance/work/genui-arch-exp2-20261211.md`
- 测试：`tests/genuiArchExp2.test.ts`（定向测试；不跑全量构建）

## 文件

- `creationCore.ts`：绽的源码原样复制（注明来源），不改签名与语义。
- `creationFirst.ts`：实验专用适配器，按绽 README §1 在 requestContext 所有实验分支之前确定创角必需段；只证明插入点是否成立，不改生产。
- `projectEvidence.ts`：证据投影器，只用现有运行时输出拼 CreationEvidence；整棵树 fail-closed 时只能报“全部缺失”，这是 E6 的缺口证据之一。

## 铁律

不改生产代码；不调真实模型；不推站/仓/Qoder；不升版；不碰密钥。
