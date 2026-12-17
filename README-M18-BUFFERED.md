# 《种种》M18｜从完整源码重新构建

从压缩包直接使用成品请先读 [START-HERE.md](../START-HERE.md)。本页只是给需要改代码、重新编译的人。以下命令从 `Zhongzhong-final-source/` 运行，示例使用 Bash。

## 准备

- Node 推荐 **24.24.0**（复建时用 npm 11.21.3）。完整锁定依赖要求 Node `^22.22.2 || ^24.15.0 || >=26.0.0`；不能只按 Vite 的较低要求选择。
- 单页内嵌脚本需要 Python 3；普通网页不需要 Python，也不需要 Rust。包内含 Rust 源码，但这份可打开候选未启用可选 Rust 构建路径。
- 使用锁文件安装，不要改用 `npm install` 更新版本。普通解压后的源码不携带 `node_modules`。

```sh
npm ci --engine-strict --no-audit --no-fund
```

## 两种成品

复建已附带的功能形态：网页开启「留雨」，单页使用普通朗读。下面的 `0` 配置沿用此候选的可选编译开关，不改业务源码。

```sh
# 完整网页：dist/index.html + dist/ 的所有资源
VITE_AS01_LISTEN=1 VITE_EGI_RUST=0 VITE_SGR_AUDIT=0 VITE_RUST_GENUI=0 npm run build

# 独立单页：完成内嵌后打开生成的 Zhongzhong.html，不要打开 single/index.html
SINGLE=1 VITE_AS01_LISTEN=0 VITE_EGI_RUST=0 VITE_SGR_AUDIT=0 VITE_RUST_GENUI=0 npm run build
python3 standalone.py
```

从 ZIP 解压后的根目录试预制网页，可用 `python3 -m http.server 4173 --bind 127.0.0.1 --directory open/web`，再打开 `http://127.0.0.1:4173/`。重新构建的网页以 `dist/` 为服务器根目录。不要只搬 `index.html`。

Web 每次编译默认生成新 `BUILD_ID`，它会影响若干文件的哈希；核对这份归档的 Web 字节时，可给网页构建命令额外传入 `BUILD_ID`，值在 `../open/web/version.json`。只有工具和输入一致时才应期待哈希相同。

## 验收说明

完整自动门禁入口是 `npm run verify:release`，另外需要 Python Playwright 和 Chromium，并通过 `CHROMIUM_BIN` 指定可执行文件。用与网页相同的开关运行，门禁结果不能代替真实模型、真机和长时间实际体验。此次云端锁定包下载无可用连接，未完成干净安装或全门禁。实测已安装构建工具可复建同一份网页目录和单页，原包两个入口已从解压目录独立打开；这不证明锁定依赖已全部齐备。
