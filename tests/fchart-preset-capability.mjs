// FChart 行数口径 + 预置刷新不顶掉能力字段（2026-12-15 核心架构续刀）。
// 运行：node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/fchart-preset-capability.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { renderFChartStructuralDetail, FCHART_SLICE_LIMITS } from '../src/wanshi/genui/schema/structuralDetail.ts';
import { COMPOSITION_LIMITS } from '../src/wanshi/genui/schema/composition.ts';
import { egiProtocolFor, egiSlimProtocolFor } from '../src/wanshi/text/egiProtocol.ts';

// FChart data 是 Series[]：文本行数必须与校验/修剪同源（maxSeries），labels 与 maxOptions 同源
const detail = renderFChartStructuralDetail();
assert(detail.includes(`最多 ${COMPOSITION_LIMITS.maxSeries} 行`), 'FChart data 行数与 Series[] 上限同源');
assert(detail.includes(`labels 最多 ${COMPOSITION_LIMITS.maxOptions} 条`), 'labels 上限与 maxOptions 同源');
assert.equal(Number(detail.match(/data 每行严格 \{label,values\}，最多 (\d+) 行；/)[1]), COMPOSITION_LIMITS.maxSeries);
assert.ok(detail.includes(`每组最多 ${FCHART_SLICE_LIMITS.frames} 帧、每帧最多 ${FCHART_SLICE_LIMITS.rows} 行（与 data 行限额独立）`));

// 三份协议文本基线（2026-12-15 瘦身供给/限额披露刀更新：补 s/n、s[]、Column/DataRow、set/state键/maxOptions 披露）
// v1.3.165: GAE-14/16 changed the canonical wire/binding contract; retain exact drift checks.
const sha = s => createHash('sha256').update(s).digest('hex').slice(0, 8);
const excludingArtifactCopy = s => s.replace(',artifactTitle:s', '').replace(/\nContainer\.artifactTitle[^\n]*/u, '');
assert.match(egiProtocolFor('life'), /Container\+.*artifactTitle:s/u);
assert.match(egiSlimProtocolFor(), /Container\+.*artifactTitle:s/u);
assert.ok(!egiProtocolFor('character').includes('artifactTitle'));
assert.equal(excludingArtifactCopy(egiProtocolFor('life')).length, 14021); assert.equal(sha(excludingArtifactCopy(egiProtocolFor('life'))), '6c88bbd1');
assert.equal(egiProtocolFor('character').length, 6924); assert.equal(sha(egiProtocolFor('character')), '1c25215d');
assert.ok(egiProtocolFor('life').includes('不能抄出状态原文'));
assert.ok(egiSlimProtocolFor().includes('值限数、布尔或明文分支'));
assert.ok(egiSlimProtocolFor().includes('continueFrom 为原 root.id'));
assert.ok(egiSlimProtocolFor().includes('replace、remove、after 或 append'));
assert.equal(excludingArtifactCopy(egiSlimProtocolFor()).length, 6960); assert.equal(sha(excludingArtifactCopy(egiSlimProtocolFor())), 'd1d24a9b');

// 预置刷新：已存同模型条目的能力勾选/窗口/显示名不得被裸条目顶掉
const mem = new Map();
globalThis.localStorage = {
  get length() { return mem.size; },
  key: i => [...mem.keys()][i] ?? null,
  getItem: k => mem.get(k) ?? null,
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: k => mem.delete(k),
};
const { loadApis, getApis } = await import('../src/wanshi/core/storage.ts');
const cfg = { url: 'https://preset.example/v1', key: 'new-key', model: 'preset-model' };
mem.set('wanshi.apis.v1', JSON.stringify({
  activeId: 'api-default',
  items: [{
    id: 'api-default', name: '预置接口', url: cfg.url, key: 'old-key', model: cfg.model, enabled: true,
    models: [{ id: cfg.model, enabled: true, displayName: '我的预置', contextWindow: 64000, vision: false, toolUse: true, reasoning: false }],
  }],
}));
loadApis(cfg);
const entry = getApis().items.find(i => i.id === 'api-default')?.models.find(m => m.id === cfg.model);
assert(entry, '预置模型条目在');
assert.equal(entry.displayName, '我的预置', '刷新保留显示名');
assert.equal(entry.contextWindow, 64000, '刷新保留自填窗口');
assert.equal(entry.vision, false, '刷新保留能力声明 false');
assert.equal(entry.toolUse, true, '刷新保留能力声明 true');
assert.equal(entry.reasoning, false, '刷新保留 reasoning 声明');

console.log('fchart-preset-capability PASS');
