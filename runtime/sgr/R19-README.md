# SGR-R19 — 组合故障域、Worker 监督与上游空闲保护

R18 增量工程。目标不是添加另一套语义或权威内核，而是将原有 Rust Bridge 迁入独立 Worker，由原 Host 的同一差分/授权链路消费。现有 Rust 语义、协议 1.0、存档与正式生产源码保持不变。

## 实现与兼容
- `rust/browser/worker-server.mjs` 使用现有 wasm-bindgen Bridge，无假实现回退。`worker-endpoint.mjs` 只开放可信宿主方法，严格检查 epoch、请求序号、初始化与单一在途请求。`worker-client.mjs` 核对回执身份及结果类型；超时/异常/未知回执隔离当前 Worker，终止它，拒绝继续请求，不重放未知写入。Worker RPC 只声明自己实际提供的能力，历史几何仍是独立呈现适配器。
- `host.mjs` 改为异步有界 FIFO；同一个会话的命令、投影与 ACK 不再被另一条命令交错打断；模型批次之间可插入玩家编辑。默认 32 个在途及排队任务，1 个槽位留给控制操作。公共 `drain/flush/begin` 现在必须 await，外部不得直接并发操作 Bridge。同步适配器仍可测试，但不具备卡死隔离；正式入口 `rust/browser/demo.html` 不做静默同步降级。旧调用方需要迁移。
- `records.mjs` 空闲看门狗：单次异步读取卡住或 AbortSignal 取消时退出，取消本生成分支；上游不合作的 return 不再阻塞清理。调用方仍须将 AbortSignal 连接到真实网络 fetch，不能保证第三方任务真的停止。
- 默认 Worker 初始化 15 秒、单次 RPC 3 秒、上游无新数据 30 秒、已有宿主重试 10 秒/120 步，均可调整的实验初值。没有硬 CPU/内存限额；32 Mi UTF-16 code units 是单个字符串回复长度硬限制，不等于内存预算。后台计时器可能被浏览器节流。FIFO 预留是接纳空间，不是立即抢占当前原子事务。多个 Worker 的总数须由应用级监管控制。

## 新验证（非 Rust 实测）
`python build_worker_demo.py && python worker_browser_test.py`：Chromium 375/900px 两种视口共 100 项断言。真实 Web Worker 执行无限循环、写入后无限循环、抛异常、畸形回执、差分缺口、关闭；同时注入两个 Worker 异常；健康会话继续投影，主线程响应独立操作。故障会话不接纳后续命令、不自动重放未知写入；六类故障在注入测试中未推进失败会话的呈现游标。使用合成桥接器及实际 Host/Projection/Worker RPC，未执行 Rust。300ms RPC 测试预算下无限循环约300ms检测，默认生产候选参数并非此值。
- 旧 Host/兼容回归：1050+1048 项断言（模拟 Bridge）；历史故障回归 30 项（真实 Chromium）；索引参考回归 16000 项。原始记录见 `worker-verification.json`、`r19-host-regression.txt`、`r19-history-fault-regression.json`、`r19-index-regression.json`。
- 独立 `worker-demo.html` 可直接打开；使用 Blob Worker 测试替身，不是 Rust 运行。真实 WASM gate 见 `rust/README.md`，入口需要 HTTP 服务和支持 module Worker 的浏览器。这里 Chromium 禁止直接导航到 file/localhost，测试以 set_content 执行独立 HTML；未验证下载文件在所有设备的直接打开行为。

## 红线和未完成事项
本轮没有 Rust 工具链，未编译真实 Worker WASM 链路；未取得最新 EGI/K3/存档内核，三条会话是独立故障域，不是三个正式核心，也不是共享权威状态的事务拆分。Worker 不是进程级或安全沙箱隔离，浏览器进程 OOM、主线程阻塞、同一权威事务中的错误仍可能全局影响。不能对未知提交自动重试或由旧 DOM 重建权威状态；需真实存档事务提供快照/epoch、提交去重、恢复验证，才能允许重新启动。当前故障后保留最后呈现并冻结，不保证在其他未测试故障中部分 DOM 不变（例如 ACK 前失败）。不存在自动恢复真实存档。演示的重置只清理合成会话。未宣称新的100倍全局可靠性或性能提升；R18 的100倍仍限于100行故障范围对照。
