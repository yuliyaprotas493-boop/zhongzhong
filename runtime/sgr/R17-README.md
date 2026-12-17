# SGR-R17 — 长篇历史休眠与阅读连续性
R16 基线上新增呈现层历史窗口：历史身份按追加顺序稳定，已提交且不含宿主绑定的消息可卸载 DOM，恢复时从宿主提供的合法记录重新投影，选择、地图选择、范围输入的非默认草稿按生成/节点身份恢复。生成中内容仍由原投影独立处理；不允许把活动或绑定状态的消息直接送入休眠接口。草稿仅为本地呈现状态，不写剧情。

## 实现
- Rust `history.rs`：Fenwick 树，前缀高度、定位、测量和阅读窗口 O(log n)；追加 O(log n)，空间 O(n)。新增 3 项原生测试；`wire.rs` 提供 `HistoryGeometry`，JS `WasmHistoryIndex` 适配器可选注入 `HistoryView`。浏览器演示默认使用同契约 JS 实现，不加载 WASM；实际 Rust 核心和真实 WASM parity gate 尚未执行。
- `history.mjs`：按窗口/overscan 挂载，ResizeObserver 高度修正，锚点以行身份和行内偏移表示；聚焦行保留至失焦；离屏释放组件与监听引用；同一历史行的草稿按稳定 ID 恢复。挂载适配器与 Rust 浏览器目录同步。旧的 R16 多组件演示也保留。
- `history.html`：1 万条合成历史的交互演示，可直接打开，实际使用 R16 Projection；历史按需由确定性样本工厂构造，不是从生产存档读入。独立的活跃文本生成可在跳转历史时继续。无额外模型调用。

## 实测（Chromium，不是 Rust）
- `node history_index_test.mjs`：16,000 项参考索引与朴素线性 oracle 比较通过。
- `python history_browser_test.py`：36 项断言通过，375/900 px，追加至 10001 条，采样峰值 8/9 条挂载；草稿、焦点保护、失焦卸载、阅读锚点、并发生成、跳转和追加验证。前方 overscan 行增高后，锚点保持第5000轮内35px。
- 同工厂构建 1000 条历史，五轮交替测量：全量 DOM 挂载（含一次强制读取几何）中位数 218.4ms、14250 个元素；按需窗口中位数 1.9ms、75 个元素。约 114.9 倍首次呈现速度、99.47% 初始元素减少。窗口采用估算离屏高度，并未进行同样数量的实际渲染，比较的是工作量减少，不是同计算任务的加速。全量基线为本轮构造，非 R16 正式产品，测试不含网络/模型/真实存档、未计异步测量和长期资源占用。
- R16 共享组件契约 32 项、旧呈现回归 38 项、通信模拟 1050 项均再次通过（在 geometry adapter 接入之前，投影代码已定稿）。原 R16 `verification.json` 及 `test.log` 是上轮数据，不计入本轮结果。

## 复现
`python build_history.py` / `python build.py` 生成独立 HTML；`node history_index_test.mjs`；`python history_browser_test.py` 需要 Playwright 与 /usr/bin/chromium。Rust 门禁见 rust/README.md；编译后在 rust 目录 `python -m http.server 8000`，浏览器打开 `/browser/history-gate.html`，须看到 PASS（不能用 JS fallback 代替）。

## 自主决定与限制
采用 480px overscan 与254px 估算高度（演示初值，不是设备最优），采用连续 CSS 像素空间及整数测量，未实现分段滚动坐标或超大高度浏览器上限保护；未读历史高度只是估算，宽度改变后的离屏高度会在重挂载时修正。浏览器 find-in-page/读屏不能遍历未挂载历史，尚需正式无障碍搜索/阅读方案。只支持追加历史、稳定序号，未支持删除重排、历史修改、崩溃恢复、生产存档、宿主绑定状态、跨消息持久拓扑、真实模型和 Vue/EGI 集成。草稿保存在当前页内存，离屏后再恢复，不承诺物理内存下降比例，也不承诺 20 倍全局性能。无 Rust 工具链，未编译 Rust/WASM；严禁作为生产版本直接替换。下一步应先补正式归档接口、稳定消息 ID 以及编译验证，再融合持久拓扑与绑定状态。
