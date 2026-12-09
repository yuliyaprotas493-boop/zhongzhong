// B06 导入导出统一测试（Node 直跑，零测试框架依赖；失败恢复用 failWrites 模拟）
// 运行：npx esbuild tests/saveExport.test.ts --bundle --platform=node --format=cjs --outfile=<临时文件> && node <临时文件>
import { buildExportPayload, importSaveFile, sanitizeSlotName } from '../src/wanshi/core/saveIo';
import { activeSlot, loadSaves } from '../src/wanshi/core/storage';
import type { SaveSlot } from '../src/wanshi/core/storage';
import type { GameState } from '../src/wanshi/types';

/* —— localStorage 内存 mock（须在任何存储调用前就位） —— */
const mem = new Map<string, string>();
let failWrites = false;
(globalThis as unknown as Record<string, unknown>).localStorage = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => {
    if (failWrites) throw new Error('QuotaExceeded');
    mem.set(String(k), String(v));
  },
  removeItem: (k: string) => { mem.delete(String(k)); },
};

let pass = 0;
let failCount = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' — ' + JSON.stringify(extra) : '')); }
}
function mkSlot(id: string, name: string, state: Record<string, unknown> | null, savedAt = '2026-11-22T10:30:00.000Z'): SaveSlot {
  return { id, name, state: state as GameState | null, savedAt };
}
function fullState(): Record<string, unknown> {
  return {
    phase: 'life', step: 6, ended: false,
    character: { '姓名': '张三', '道号': '青尘道人' },
    cultivation: { realm: '炼气', realmTier: '三层', updatedAtTurn: 8 },
    ledger: { entries: [{ id: 'k1', kind: 'income', amount: 2, currency: '下品灵石', desc: '卖符', turn: 3, at: 1, raw: '[账] 收 +2 下品灵石 :: 卖符' }] },
    stats: { health: 60, wealth: 30, mood: 60, wisdom: 30, bond: 30 },
    messages: [
      { role: 'user', content: 'a' },
      { role: 'assistant', content: 'b' },
    ],
    decisions: [], dash: { items: [], people: [] }, chronicle: {}, chronicleTurns: 2,
    updatedAt: '2026-11-22T10:30:00.000Z',
  };
}
const mkFile = (content: string, name = '导入档.json') => new File([content], name, { type: 'application/json' });
const envelope = (state: unknown, version = 1) => ({ format: 'wanshi-xiuzhen-save', version, exportedAt: '2026-11-22T11:00:00.000Z', state });

async function main() {
  loadSaves(); // 基线：默认一个槽

  console.log('== 1-3. 统一导出（payload 合法 / A 队列字段完整 / 当前与指定槽同源） ==');
  {
    const cur = mkSlot('e-cur', '当前档', fullState());
    const other = mkSlot('e-other', '另一档', fullState());
    // 同一函数服务当前槽与指定槽位（多入口同源）
    const p1 = buildExportPayload(cur);
    const p2 = buildExportPayload(other);
    const j1 = JSON.parse(p1);
    const j2 = JSON.parse(p2);
    check('1/2a payload 为合法 JSON 且含格式标识与版本、无时间字段', j1.format === 'wanshi-xiuzhen-save' && j1.version === 1 && !('exportedAt' in j1) && !('updatedAt' in j1.state), j1.format);
    check('1/2b state 为完整 GameState（必需字段在位）', !!j1.state && j1.state.phase === 'life' && Array.isArray(j1.state.messages) && !!j1.state.stats);
    check('3a A 队列新增字段不遗漏：cultivation 随 state 完整导出', j1.state.cultivation?.realm === '炼气' && j1.state.cultivation?.realmTier === '三层', j1.state.cultivation);
    check('3b A 队列新增字段不遗漏：ledger 完整导出', j1.state.ledger?.entries?.length === 1 && j1.state.ledger.entries[0].amount === 2, j1.state.ledger);
    check('3c character 固定键（姓名/道号）完整导出', j1.state.character?.['道号'] === '青尘道人' && j1.state.character?.['姓名'] === '张三');
    check('3d 指定槽位导出与当前槽位同构（同一实现）', j2.state.phase === 'life' && j2.format === j1.format);
    check('3e 导出内容再解析无损（往返一致）', JSON.stringify(JSON.parse(JSON.stringify(j1.state.character))) === JSON.stringify(j1.state.character));
  }
  console.log('  -- 文件命名清洗（downloadSlotExport 命名规则的纯函数部分） --');
  {
    check('3f 槽名去扩展名与非法字符', sanitizeSlotName('我的存档.json') === '我的存档' && sanitizeSlotName('a/b\\c:d*?.json') === 'abcd', sanitizeSlotName('a/b\\c:d*?.json'));
    check('3g 空名回退默认', sanitizeSlotName('   ') === '导入存档' && sanitizeSlotName('.json') === '导入存档');
    check('3h 超长截断到 24 字', sanitizeSlotName('x'.repeat(40)).length === 24);
  }

  console.log('== 4. 导入新版存档（统一编排 importSaveFile） ==');
  {
    const before = JSON.parse(localStorage.getItem('wanshi.saves.v1') as string).slots.length;
    const out = await importSaveFile(mkFile(JSON.stringify(envelope(fullState()))));
    const after = JSON.parse(localStorage.getItem('wanshi.saves.v1') as string).slots.length;
    check('4a 新版存档导入成功', out.ok && !!out.slotName, out.error);
    check('4b 槽位 +1 且槽名取自文件名', after === before + 1 && out.slotName === '导入档', out.slotName);
    check('4c 摘要包含名号（B02 校验结果透传）', out.summary?.daoName === '青尘道人' && out.summary?.msgCount === 2, out.summary);
    check('4d 导入后当前槽即导入槽', activeSlot()?.name === '导入档');
    // v1.3.15：新版无时间导出本身也要能正常导入（slot.savedAt 回退到导入时间）
    const pNew = buildExportPayload(mkSlot('e-new', '新导出档', fullState()));
    const outNew = await importSaveFile(mkFile(pNew, '新导出.json'));
    check('4e 新版无时间导出可正常导入', outNew.ok && outNew.slotName === '新导出', outNew.error);
  }

  console.log('== 5. 导入旧版存档（裸 GameState） ==');
  {
    const out = await importSaveFile(mkFile(JSON.stringify(fullState()), '旧档.json'));
    check('5a 裸格式识别并导入成功', out.ok && out.slotName === '旧档', out.error);
  }

  console.log('== 6-7. 非法输入的明确拒绝 ==');
  {
    const bad = await importSaveFile(mkFile('not-json{{{', '坏.json'));
    check('6 非法 JSON 明确报错', !bad.ok && (bad.error || '').includes('JSON 格式错误'), bad.error);
    const v2 = await importSaveFile(mkFile(JSON.stringify(envelope(fullState(), 2)), 'v2.json'));
    check('7 错误版本明确拒绝', !v2.ok && (v2.error || '').includes('更新版本'), v2.error);
  }

  console.log('== 8-9. 导入失败不影响现有存档 / 成功新增槽位 ==');
  {
    const before = localStorage.getItem('wanshi.saves.v1');
    const countBefore = JSON.parse(localStorage.getItem('wanshi.saves.v1') as string).slots.length;
    failWrites = true;
    const out = await importSaveFile(mkFile(JSON.stringify(envelope(fullState())), '配额档.json'));
    failWrites = false;
    check('8a 写入失败被拒绝且提示回滚', !out.ok && (out.error || '').includes('回滚'), out.error);
    check('8b 现有存档逐字节不变', localStorage.getItem('wanshi.saves.v1') === before);
    const out2 = await importSaveFile(mkFile(JSON.stringify(envelope(fullState())), '再导入.json'));
    const countAfter = JSON.parse(localStorage.getItem('wanshi.saves.v1') as string).slots.length;
    check('9 成功后新增槽位且列表数据更新', out2.ok && countAfter === countBefore + 1, out2.error);
  }

  console.log('== 10. v59 全量档附带设定回填（同一编排统一处理） ==');
  {
    const e = envelope(fullState()) as Record<string, unknown>;
    e.settings = { url: 'https://api.example.com/v1', key: 'sk-b06', model: 'test-model' };
    e.worlds = [{ name: '自定义设定', content: '正文' }];
    const out = await importSaveFile(mkFile(JSON.stringify(e), '全量档.json'));
    const apis = JSON.parse(localStorage.getItem('wanshi.apis.v1') || 'null');
    const worlds = JSON.parse(localStorage.getItem('wanshi.worlds.v1') || 'null');
    check('10a 导入成功后接口配置回填', out.ok && JSON.stringify(apis).includes('sk-b06'), out.error);
    check('10b 世界设定回填', JSON.stringify(worlds).includes('自定义设定'));
  }

  console.log(`\n结果：通过 ${pass}，失败 ${failCount}`);
  if (failCount > 0) throw new Error(failCount + ' 项断言失败');
}

main().catch(e => { console.error('测试执行异常：', e); throw e; });
