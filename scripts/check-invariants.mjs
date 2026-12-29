#!/usr/bin/env node
// 《种种》全仓架构不变量自动门禁（npm run check）
// 任何新 AI 或开发者改动代码后运行此脚本，立刻验证所有核心红线，永不再犯历史 Bug。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

console.log('Running Zhongzhong architectural invariant checks...');

// 1. Rust WASM 二进制存在且可执行流式清洗
{
  const wasmPath = path.join(root, 'public/wasm/wanshi_widget_core.wasm');
  assert.ok(fs.existsSync(wasmPath), 'Missing public/wasm/wanshi_widget_core.wasm');
  const bytes = fs.readFileSync(wasmPath);
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const exp = instance.exports;
  const input = new TextEncoder().encode('<style>.x{color:red}<div>ok</div><script>bad()');
  const ptr = exp.wasm_alloc(input.length);
  new Uint8Array(exp.memory.buffer, ptr, input.length).set(input);
  const hash = exp.prepare_widget_html(ptr, input.length, 1) >>> 0;
  const out = new TextDecoder().decode(new Uint8Array(exp.memory.buffer, exp.wasm_out_ptr(), exp.wasm_out_len()));
  exp.wasm_dealloc(ptr, input.length);
  assert.ok(hash !== 0, 'WASM FNV-1a hash must be non-zero');
  assert.equal(out, '<style>.x{color:red}<div>ok</div></style>', 'WASM streaming sanitizer mismatch');
  console.log('  [PASS] 1. Rust WASM binary instantiation & streaming sanitization');
}

// 2. 禁止顶层提示词锚点抛错炸毁设置页与引擎
{
  const fb = read('src/wanshi/text/fallbackPrompt.ts');
  assert.ok(!fb.includes('CORE_CONTRACT 条款锚点缺失'), 'fallbackPrompt.ts must never throw on missing anchors');
  console.log('  [PASS] 2. fallbackPrompt.ts decoupled from brittle anchor throws');
}

// 3. 账目隐藏与流式零闪现红线
{
  const app = read('src/wanshi/App.vue');
  assert.ok(app.includes("block.type === 'ledger'"), 'App.vue must hide ledger blocks from story feed');
  assert.ok(app.includes('isProtocolHead'), 'App.vue must suppress protocol prefixes in pendingLine');
  const pp = read('src/wanshi/genui/pendingProse.ts');
  assert.ok(pp.includes('\\[［【:'), 'pendingProse.ts must hide [, ［, 【, : during streaming');
  console.log('  [PASS] 3. Ledger hidden in feed & zero streaming protocol flash');
}

// 4. 自由流式组件宽容解析与后台泄漏拦截
{
  const parser = read('src/wanshi/protocol/parser.ts');
  const {default: ts} = await import('typescript');
  const source = read('src/wanshi/protocol/widgetFence.ts');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const { outsideWidgets } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
  assert.ok(parser.includes('outsideWidgets(') && parser.includes('WIDGET_TAG_OPEN_RE'), 'the reader and live parser must share the fence grammar');
  for (const [open, close] of [['<<widget>>', '<<end>>'], ['<<<widget title="案卷">>>', '<<<end>>>'], ['```widget', '```']]) {
    const text = ['前', open, '<p>内容</p>', '[界] {}', close, '后'].join('\n');
    assert.equal(outsideWidgets(text), '前\n\n后');
    assert.equal(outsideWidgets(text.split(close)[0]), '前\n');
    assert.doesNotMatch(outsideWidgets(text, true), /内容|\[界\]/);
  }
  assert.ok(parser.includes('isChronicleContLine'), 'parser.ts must absorb multi-line chronicle continuations');
  console.log('  [PASS] 4. Tolerant widget tag parser & multi-line chronicle leak guard');
}

// 5. 现代审美与持久化文档完整
{
  const wb = read('src/wanshi/protocol/WidgetBlock.vue');
  assert.ok(wb.includes('morphNode'), 'WidgetBlock.vue must use node-level DOM morphing');
  assert.ok(wb.includes('window.zzState') && wb.includes('window.zzSend'), 'WidgetBlock.vue must expose zzState and zzSend');
  assert.ok(fs.existsSync(path.join(root, 'AGENT_HANDOFF.md')), 'AGENT_HANDOFF.md must exist');
  assert.ok(fs.existsSync(path.join(root, 'CONTRIBUTING_AI.md')), 'CONTRIBUTING_AI.md must exist');
  console.log('  [PASS] 5. WidgetBlock DOM morphing, zzState/zzSend bridge & AI docs present');
}

// 6. 密钥安全提醒（不阻断本地开发，仅提醒推送前清理）
{
  const cfg = read('src/wanshi/text/defaultCfg.ts');
  if (/sk-[a-zA-Z0-9]{20,}/.test(cfg)) {
    console.warn('  [WARN] 6. defaultCfg.ts contains a local test API key — clear it before pushing to GitHub!');
  } else {
    console.log('  [PASS] 6. defaultCfg.ts contains no hardcoded API keys');
  }
}

console.log('ALL architectural invariants PASSED.');
