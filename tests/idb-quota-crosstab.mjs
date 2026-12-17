// 跨标签 / IDB 超时 / 配额恢复回归（2026-12-15 壳稳定性续刀）。
// 运行：node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/idb-quota-crosstab.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mergeById, evictDisposable, isQuotaError, utf8Bytes, trimEntriesToByteCap, truncateMiddle } from '../src/wanshi/core/storageResilience.ts';

let cases = 0;
const eq = (a, b, why) => { assert.deepEqual(a, b, why); cases++; };

// 三方合并：对方新增不被本页旧整表盖掉
eq(mergeById([{ id: 'a', v: 1 }], [{ id: 'a', v: 1 }], [{ id: 'a', v: 1 }, { id: 'b', v: 2 }]).map(x => x.id), ['a', 'b'], '对方新增保留');
// 本页改 a、对方改 b：两边都留
eq(mergeById([{ id: 'a', v: 1 }, { id: 'b', v: 1 }], [{ id: 'a', v: 9 }, { id: 'b', v: 1 }], [{ id: 'a', v: 1 }, { id: 'b', v: 8 }]),
  [{ id: 'a', v: 9 }, { id: 'b', v: 8 }], '各改各的都保留');
// 两边都改同一条：本页刚操作的那份赢
eq(mergeById([{ id: 'a', v: 1 }], [{ id: 'a', v: 9 }], [{ id: 'a', v: 8 }]), [{ id: 'a', v: 9 }], '同条冲突本页赢');
// 本页删、对方没动：删掉；本页删、对方改：留改过的
eq(mergeById([{ id: 'a', v: 1 }, { id: 'b', v: 1 }], [{ id: 'a', v: 1 }], [{ id: 'a', v: 1 }, { id: 'b', v: 1 }]).map(x => x.id), ['a'], '本页删除生效');
eq(mergeById([{ id: 'a', v: 1 }, { id: 'b', v: 1 }], [{ id: 'a', v: 1 }], [{ id: 'a', v: 1 }, { id: 'b', v: 7 }]).map(x => x.id), ['a', 'b'], '删对改留改过的');
// 对方删、本页没动：认删除；本页新增接在后面
eq(mergeById([{ id: 'a', v: 1 }, { id: 'b', v: 1 }], [{ id: 'a', v: 1 }, { id: 'b', v: 1 }, { id: 'c', v: 3 }], [{ id: 'a', v: 1 }]).map(x => x.id), ['a', 'c'], '对方删除+本页新增');

// 配额自救只清可弃键，玩家数据不动
const store = new Map([
  ['wanshi.saves.v1', '存档'], ['wanshi.apis.v1', '接口'], ['wanshi.saves.corrupt.v1', '损坏备份'],
  ['wanshi.reasoning-diag.v1', 'x'.repeat(100)], ['wanshi.director-log.v1', 'y'.repeat(50)],
  ['wanshi.reading-position.slot1', 'pos'], ['wanshi.suspended-turn.v1', '挂起'],
]);
const fake = {
  get length() { return store.size; },
  key: i => [...store.keys()][i] ?? null,
  getItem: k => store.get(k) ?? null,
  removeItem: k => store.delete(k),
};
const freed = evictDisposable(fake);
assert(freed > 150, '腾出空间'); cases++;
eq([...store.keys()].sort(), ['wanshi.apis.v1', 'wanshi.saves.corrupt.v1', 'wanshi.saves.v1', 'wanshi.suspended-turn.v1'], '只清可弃键');
assert(isQuotaError(Object.assign(new Error('x'), { name: 'QuotaExceededError' }))); cases++;
assert(!isQuotaError(new Error('boom'))); cases++;

// 字节帽：最旧先丢，最新保留
assert.equal(utf8Bytes('a中😀'), 1 + 3 + 4); cases++;
const big = [{ t: 'x'.repeat(500) }, { t: 'y'.repeat(500) }, { t: 'z'.repeat(10) }];
const trimmed = trimEntriesToByteCap(big, 600);
assert.equal(trimmed.dropped, 1); assert.equal(trimmed.kept.length, 2); assert.equal(trimmed.kept[1].t.length, 10); cases += 3;
const single = trimEntriesToByteCap([{ t: 'x'.repeat(5000) }], 100);
assert.equal(single.kept.length, 1, '最新一条单独超帽不丢'); cases++;
assert(truncateMiddle('x'.repeat(1000), 200).includes('省略')); cases++;
assert.equal(truncateMiddle('短', 200), '短'); cases++;

// 接线断言：超时/锁/合并/自救真的接进生产路径，不是孤岛
const read = rel => readFileSync(new URL('../' + rel, import.meta.url), 'utf8');
for (const [rel, needle, why] of [
  ['src/wanshi/core/saveIdb.ts', 'IDB_OPEN_TIMEOUT_MS', 'IDB 打开超时'],
  ['src/wanshi/core/saveIdb.ts', 'IdbTimeoutError', '事务超时错误'],
  ['src/wanshi/core/saveIdb.ts', 'onversionchange', '版本升级让路'],
  ['src/wanshi/core/messageHistory.ts', 'history timeout', '消息历史库超时'],
  ['src/wanshi/App.vue', "wanshi:generate:", '跨标签同槽生成锁'],
  ['src/wanshi/core/storage.ts', 'mergeById(base.items', '设置三方合并'],
  ['src/wanshi/core/storage.ts', 'evictDisposable(localStorage, k)', '配额自救接线'],
  ['src/wanshi/core/kernel/adapters/reasoningDiag.ts', 'REASONING_DIAG_BYTE_CAP', '诊断字节帽'],
  ['src/wanshi/core/directorLog.ts', 'DIRECTOR_LOG_BYTE_CAP', '导演日志字节帽'],
  ['src/main.ts', 'navigator.storage?.persist', '持久存储申请'],
]) { assert(read(rel).includes(needle), `${rel} 缺少 ${why}`); cases++; }

console.log(`PASS idb-quota-crosstab ${cases} assertions`);
