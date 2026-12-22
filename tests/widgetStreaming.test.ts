import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BlockParser, newCtx } from '../src/wanshi/protocol/parser';
import { prepareWidgetHtml } from '../src/wanshi/protocol/widgetWasm';
import type { GameState, WidgetBlock } from '../src/wanshi/types';

function mockState(): GameState {
  return {
    genre: 'xianxia',
    phase: 'life',
    messages: [],
    stats: { health: 50, wealth: 50, mood: 50, wisdom: 50, bond: 50 },
    decisions: [],
    chronicle: {},
    dash: { items: [], relations: [], quests: [] },
  } as unknown as GameState;
}

// 1. 流式解析 <<<widget title="...">>> ... <<<end>>>
{
  const ctx = newCtx(mockState());
  const parser = new BlockParser(ctx);
  parser.push('山门微雨。\n<<<widget title="青云坊市">>>\n<style>.card{color:red}\n');
  assert.equal(ctx.blocks.length, 2);
  const w = ctx.blocks[1] as WidgetBlock;
  assert.equal(w.type, 'widget');
  assert.equal(w.title, '青云坊市');
  assert.equal(w.streaming, true);
  assert.ok(w.code.includes('<style>.card{color:red}'));

  parser.push('</style><button onclick="zzSend(\'买丹\')">买丹</button>\n<<<end>>>\n');
  assert.equal(w.streaming, false);
  assert.ok(w.code.includes('zzSend'));
}

// 2. 流式解析 ```widget 围栏
{
  const ctx = newCtx(mockState());
  const parser = new BlockParser(ctx);
  parser.push('```widget 灵石折算\n<div>100 灵石</div>\n```\n', true);
  const w = ctx.blocks[0] as WidgetBlock;
  assert.equal(w.type, 'widget');
  assert.equal(w.title, '灵石折算');
  assert.equal(w.streaming, false);
  assert.equal(w.code.trim(), '<div>100 灵石</div>');
}

// 3. 中断流式时 finishPartial 正确收尾
{
  const ctx = newCtx(mockState());
  const parser = new BlockParser(ctx);
  parser.push('<<<widget title="未完">>>\n<div>半截内容');
  parser.finishPartial();
  const w = ctx.blocks[0] as WidgetBlock;
  assert.equal(w.type, 'widget');
  assert.equal(w.streaming, false);
}

// 4. TS 兜底清洗逻辑：流式剥离未闭合 script、闭合 style、裁掉半截标签
{
  const raw = '<style>.a{color:blue}<div>ok</div><script>alert(1)<div';
  const res = prepareWidgetHtml(raw, true);
  assert.ok(!res.html.includes('<script'));
  assert.ok(res.html.endsWith('</style>'));

  const finalRes = prepareWidgetHtml('<button>OK</button><script>zzSend("hi")</script>', false);
  assert.ok(finalRes.html.includes('zzSend("hi")'));
}

// 5. 直接在 Node 中实例化并验证 Rust 编译出的 WebAssembly 二进制
{
  const wasmPath = path.resolve(process.cwd(), 'public/wasm/wanshi_widget_core.wasm');
  assert.ok(fs.existsSync(wasmPath), 'wanshi_widget_core.wasm must exist');
  const bytes = fs.readFileSync(wasmPath);
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const exp = instance.exports as unknown as {
    memory: WebAssembly.Memory;
    wasm_alloc(len: number): number;
    wasm_dealloc(ptr: number, len: number): void;
    wasm_out_ptr(): number;
    wasm_out_len(): number;
    prepare_widget_html(ptr: number, len: number, streaming: number): number;
  };
  const input = new TextEncoder().encode('<style>b{color:red}<b>hi</b><script>bad()');
  const ptr = exp.wasm_alloc(input.length);
  new Uint8Array(exp.memory.buffer, ptr, input.length).set(input);
  const hash = exp.prepare_widget_html(ptr, input.length, 1) >>> 0;
  const out = new TextDecoder().decode(new Uint8Array(exp.memory.buffer, exp.wasm_out_ptr(), exp.wasm_out_len()));
  exp.wasm_dealloc(ptr, input.length);
  assert.ok(hash !== 0);
  assert.equal(out, '<style>b{color:red}<b>hi</b></style>');
}

console.log('ALL widgetStreaming & Rust WASM tests passed!');
