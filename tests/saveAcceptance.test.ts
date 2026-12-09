// B07 专项验收 · 补充测试（Node 直跑，零测试框架依赖）
// 覆盖现有四组测试未覆盖的缺口：旧版单档迁移、完全降级/半降级行为、A 队列字段导出→导入往返、旧档缺新字段加载。
// 其中「缺陷取证」用例用于固化已知缺陷的可复现证据（不修复，供 Owner 决策）。
// 运行：npx esbuild tests/saveAcceptance.test.ts --bundle --platform=node --format=cjs --outfile=<临时文件> && node <临时文件>
import { buildExportPayload, importSaveFile, parseImportText } from '../src/wanshi/core/saveIo';
import { getSaves, loadSaves, loadState, persistSaves, store } from '../src/wanshi/core/storage';
import { KEY } from '../src/wanshi/text/storageKeys';
import { newGameState, type GameState } from '../src/wanshi/types';

/* —— 可控 localStorage mock：三类故障模式 —— */
const backing = new Map<string, string>();
let mode: 'ok' | 'readonly' | 'blocked' = 'ok'; // ok=正常；readonly=写失败读正常（半降级/配额）；blocked=读写全抛（完全降级）
const throwingStorage = {
  getItem: (k: string) => {
    if (mode === 'blocked') throw new Error('SecurityError');
    return backing.has(k) ? (backing.get(k) as string) : null;
  },
  setItem: (k: string, v: string) => {
    if (mode !== 'ok') throw new Error(mode === 'readonly' ? 'QuotaExceeded' : 'SecurityError');
    backing.set(String(k), String(v));
  },
  removeItem: (k: string) => {
    if (mode === 'blocked') throw new Error('SecurityError');
    // 注意：真实配额（QuotaExceeded）场景 removeItem 通常仍成功，故 readonly 模式允许删除
    backing.delete(String(k));
  },
};
(globalThis as unknown as Record<string, unknown>).localStorage = throwingStorage;

let pass = 0;
let failCount = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' — ' + JSON.stringify(extra) : '')); }
}
function resetBacking() { backing.clear(); mode = 'ok'; }
function fullState(): Record<string, unknown> {
  return {
    phase: 'life', step: 6, ended: false,
    character: { '姓名': '张三', '道号': '青尘道人' },
    cultivation: { realm: '炼气', realmTier: '三层', updatedAtTurn: 8 },
    ledger: { entries: [{ id: 'k1', kind: 'income', amount: 2, currency: '下品灵石', desc: '卖符', turn: 3, at: 1, raw: '[账]' }] },
    stats: { health: 60, wealth: 30, mood: 60, wisdom: 30, bond: 30 },
    messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }],
    updatedAt: '2026-11-22T10:30:00.000Z',
  };
}

async function main() {
  /* ============ 一、旧版单档迁移（wanshi.save.v1 → 多槽） ============ */
  console.log('== 一、旧版单档迁移 ==');
  {
    resetBacking();
    backing.set(KEY.save, JSON.stringify(fullState()));
    loadSaves();
    const d = JSON.parse(backing.get(KEY.saves) || 'null');
    check('1a 迁移生成单槽且名为「存档一」', d?.slots?.length === 1 && d.slots[0].name === '存档一', d?.slots?.map((s: { name: string }) => s.name));
    check('1b 旧档内容完整进入槽位', !!d.slots[0].state && d.slots[0].state.character?.['道号'] === '青尘道人' && d.slots[0].state.stats?.health === 60);
    check('1c 旧键 wanshi.save.v1 迁移后清理', !backing.has(KEY.save));
    check('1d activeId 指向迁移槽', d.activeId === d.slots[0].id);
    const st = loadState();
    check('1e 迁移档经 loadState 正常加载且图鉴补齐', !!st && !!st.tujian?.ladders && !!st.tujian?.entries);
  }

  /* ============ 二、旧单档迁移的已知缺陷取证（Q6：persist 失败仍删旧键） ============ */
  // P2-9（2026-12-09）：Q6 缺陷已不存在——loadSaves 只在 persist 成功后才删旧键（storage.ts:126），
  // readonly 下旧键保留、重载不丢旧档；本节改断言为“缺陷已修”的验证，不再固化缺陷证据。
  console.log('== 二、迁移缺陷已修验证（readonly 模式，persist 失败不删旧键） ==');
  {
    resetBacking();
    backing.set(KEY.save, JSON.stringify(fullState()));
    mode = 'readonly';
    loadSaves();
    const legacyStillThere = backing.has(KEY.save);
    const memHasSlot = getSaves().slots.length === 1;
    mode = 'ok';
    check('2a persist 失败时内存态迁移成功', memHasSlot);
    check('2b 旧键保留（persist 失败时不删旧键，重载不丢旧档）', legacyStillThere, { legacyStillThere });
    resetBacking();
  }

  /* ============ 三、完全降级（localStorage 全封） ============ */
  console.log('== 三、完全降级（内存会话） ==');
  {
    resetBacking();
    mode = 'blocked';
    loadSaves();
    const slotCount = getSaves().slots.length;
    const got = loadState();
    const st = newGameState();
    st.messages.push({ role: 'assistant', content: '内存会话进度' });
    const persisted = persistSaves();
    // 全封场景：store.get 抛异常 → 回落 memStore → 刚写入的存档可读回（降级成立）
    const readbackViaStore = store.get(KEY.saves);
    check('3a 完全降级下 loadSaves 正常建立默认槽', slotCount === 1, slotCount);
    check('3b 完全降级下 loadState 正常', got !== null && Array.isArray(got.messages));
    check('3c persist 返回 false（不谎报成功）', persisted === false);
    check('3d 全封场景 memStore 读写一致（store.get 回落可读）', typeof readbackViaStore === 'string' && readbackViaStore.includes('slots'), typeof readbackViaStore);
    mode = 'ok';
    resetBacking();
  }

  /* ============ 四、半降级缺陷取证（Q4：写失败读正常 → 内存写入不可读） ============ */
  console.log('== 四、半降级缺陷取证（readonly 模式，固化证据） ==');
  {
    resetBacking();
    loadSaves(); // 正常建立（backing 中写入默认槽快照）
    const staleSnapshot = backing.get(KEY.saves) ?? '';
    mode = 'readonly';
    const st = newGameState();
    st.messages.push({ role: 'assistant', content: '配额期间的进度' });
    const persisted = persistSaves();
    // Q4 缺陷：store.get 走 localStorage.getItem（正常返回陈旧快照）而非回落 memStore → 新进度不可见
    const viaStore = store.get(KEY.saves);
    mode = 'ok';
    check('4a 【缺陷证据】persist 返回 false（调用方可知失败）', persisted === false);
    check('4b 【缺陷证据】store.get 返回陈旧快照而非最新内存态', typeof viaStore === 'string' && viaStore !== '' && !viaStore.includes('配额期间的进度'), { len: viaStore?.length });
    check('4c 【缺陷证据】陈旧快照与 persist 前完全一致（内存新数据不可见）', viaStore === staleSnapshot);
    check('4d 模拟重载后按陈旧快照恢复（该槽为空 → 配额期间进度丢失实锤）', (() => { try { const d = JSON.parse(viaStore || 'null'); return d?.slots?.[0]?.state === null; } catch { return false; } })());
    resetBacking();
  }

  /* ============ 五、A 队列字段导出→导入往返 ============ */
  console.log('== 五、A 队列字段导出→导入往返 ==');
  {
    resetBacking();
    loadSaves();
    const src = { id: 'rt', name: '往返档', state: fullState(), savedAt: '2026-11-22T10:30:00.000Z' } as Parameters<typeof buildExportPayload>[0];
    src.state!.compactionFocus = '和师父的约定、欠的灵石';
    const payload = buildExportPayload(src);
    const res = parseImportText(payload);
    check('5a 导出的文件通过自身校验', res.ok && !!res.state, res.error);
    const out = await importSaveFile(new File([payload], '往返档.json', { type: 'application/json' }));
    check('5b 往返导入成功并建槽', out.ok && out.slotName === '往返档', out.error);
    const imported = getSaves().slots.find(s => s.name === '往返档')?.state;
    check('5g 压缩重点随存档往返', imported?.compactionFocus === '和师父的约定、欠的灵石');
    check('5c cultivation 往返无损', imported?.cultivation?.realm === '炼气' && imported?.cultivation?.realmTier === '三层', imported?.cultivation);
    check('5d ledger 往返无损', imported?.ledger?.entries?.length === 1 && imported?.ledger?.entries[0].amount === 2, imported?.ledger);
    check('5e character 固定键往返无损', imported?.character?.['道号'] === '青尘道人' && imported?.character?.['姓名'] === '张三');
    check('5f 五维往返无损', imported?.stats?.health === 60 && imported?.stats?.bond === 30);
  }

  /* ============ 六、旧档缺新字段加载（兼容性） ============ */
  console.log('== 六、旧档缺新字段加载 ==');
  {
    resetBacking();
    const legacy = {
      phase: 'life', ended: false, step: 0,
      stats: { health: 50, wealth: 50, mood: 50, wisdom: 50, bond: 50 },
      messages: [{ role: 'user', content: '旧档' }, { role: 'assistant', content: '回放' }],
    };
    loadSaves();
    getSaves().slots[0].state = legacy as GameState;
    const st = loadState();
    check('6a 旧档正常加载不报错', !!st && Array.isArray(st.messages));
    check('6b 缺失新字段不伪造（cultivation 保持 undefined）', st?.cultivation === undefined, st?.cultivation);
    check('6c 容器由迁移补齐', Array.isArray(st?.decisions) && st?.chronicleTurns === 0);
    check('6d 五维可读（界面不会崩）', typeof st?.stats?.health === 'number');
    resetBacking();
  }

  console.log(`\n结果：通过 ${pass}，失败 ${failCount}`);
  if (failCount > 0) throw new Error(failCount + ' 项断言失败');
}

main().catch(e => { console.error('测试执行异常：', e); throw e; });
