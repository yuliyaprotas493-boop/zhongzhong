# SGR-R20 · 依赖感知监督、身份围栏与恢复准入

在 R19 的 Worker 故障域之上添加应用级监督契约，不增加第二套世界状态/存档权威。未修改正式生产源码、R19 Host 或原有 1.0 wire 协议。`rust/src/supervision.rs` 是 Rust-first 的实验内核；`rust/browser/supervision-reference.mjs` 是可执行契约参考及 R19 Host 的实验适配器，并非生产备用权威。

## 新机制
- 可信宿主按拓扑顺序登记依赖（硬依赖，不是 UI 邻接或所有可能数据关联）。固定 DAG、反向索引；故障只访问仍活跃的可达依赖域。被阻塞域不允许新操作。未声明依赖无法自动识别；软依赖和动态拓扑暂未实现。
- 每域 lease = domain + epoch；失效 lease 不允许接纳操作或确认旧写入。重新准入增加 epoch；域内操作编号不重置。ID 仅在该监督器内有效，不是持久全局身份；生产权威还必须在真正提交点验证持久 namespace/epoch。
- 写入准入最多 64 个待决项/域。故障后待决项原样保留，不自动重放。重开须由唯一事务权威证明全部待决操作的结果，并确认恢复到不低于已知提交的 revision。这里只检查 evidence 的结构与一致性，可信宿主负责证明来源；没有真实存档、持久幂等键、实际恢复、跨域原子提交或已接入权威围栏。演示只为故意注入的未知写入登记待决项，不声称拦截所有 Host 写入。
- 实验 ScopeGroup 先标记整个依赖闭包，再触发已有 Host.quarantine，避免回调重入扩散。依赖域 Worker 被终止，相关 DOM 冻结。实际应用须区分硬依赖/可降级依赖，避免把故障扩大到可安全继续的组件。
- 静态容量初值：4096 逻辑域、每域32个依赖、每域64笔待决操作；不是4096个 Worker 的资源预算。尚无全局 Worker、CPU、内存预算；后台节流、浏览器进程 OOM 等仍可能影响全局。

## 本轮实测
- `node supervision_test.mjs`：独立全图不动点参考算法对比 3192 次随机 DAG 故障事件，共 128285 项断言（含每域状态和恢复/配额断言）；执行 JS 参考实现，不是 Rust。
- 3000 个逻辑域、3 个受影响域的稀疏专项：索引访问3个节点、3条边；全域扫描基准至少访问3000个节点。节点访问量缩减1000倍，仅适用该结构，不是计时/内存/可靠性倍率，不是相对 R19 的实测速度（R19 没有同类依赖协调）。密集依赖下仍须访问真实故障闭包。
- `python build_scope_demo.py && python scope_browser_test.py`：真实 Chromium 375/900px 共20项断言。五个真实 Worker 中地图写后无限循环，其两个硬依赖 Worker 被终止，正文和行囊完成，玩家操作仍响应，未知写入未核对的重启被拒绝。另2995个仅为逻辑登记，不启动 Worker。合成 Bridge，JS 监督参考实现。浏览器通过 set_content 注入独立 HTML，未在真实手机文件打开环境验证。
- `cd rust && node tools/r11_host_test.mjs && node tools/r18_fault_test.mjs`：原有通信/兼容 2098 项回归重新执行（模拟 Bridge）。

## Rust 验收门禁（未执行）
新增 5 项原生测试 `rust/tests/supervision.rs`，本环境无 cargo/rustc；必须执行 `cargo test --all-targets`、`cargo check --features wire` 及 WASM gate（见 rust/README.md）。本轮监督模块没有 WASM 绑定，未接入最新 EGI、K3、存档或正式 Vue；跨核心生产集成、真实性能和全局100倍可靠性没有得到证明。后续应以持久事务权威、全局资源管理和真实故障矩阵为门禁，而非无限添加平行运行时。
