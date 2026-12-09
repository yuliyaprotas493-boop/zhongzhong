// B04 存档卡片元数据测试（Node 直跑，零测试框架依赖）
// 运行：npx esbuild tests/saveCard.test.ts --bundle --platform=node --format=cjs --outfile=<临时文件> && node <临时文件>
import { readSlotMeta } from '../src/wanshi/core/saveCard';
import type { SaveSlot } from '../src/wanshi/core/storage';
import type { GameState } from '../src/wanshi/types';

let pass = 0;
let failCount = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' — ' + JSON.stringify(extra) : '')); }
}

function makeSlot(id: string, name: string, state: Record<string, unknown> | null, savedAt = '2026-01-01T00:00:00.000Z'): SaveSlot {
  return { id, name, state: state as GameState | null, savedAt };
}
function fullState(): Record<string, unknown> {
  return {
    phase: 'life', step: 6, ended: false,
    character: { '姓名': '张三', '道号': '青尘道人' },
    cultivation: { realm: '炼气', realmTier: '三层', updatedAtTurn: 8 },
    stats: { health: 60, wealth: 30, mood: 60, wisdom: 30, bond: 30 },
    messages: [
      { role: 'user', content: 'a' },
      { role: 'assistant', content: 'b' },
      { role: 'user', content: 'c' },
      { role: 'assistant', content: 'd' },
    ],
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

console.log('== 1. 完整字段存档 ==');
{
  const m = readSlotMeta(makeSlot('s1', '完整档', fullState()), 's1');
  check('1a 名号 = 道号', m.daoName === '青尘道人' && m.charName === '张三', m);
  check('1b 境界 + 阶段', m.realm === '炼气' && m.realmTier === '三层', m);
  check('1c 幕数 = assistant 消息数 2', m.turnCount === 2 && m.msgCount === 4, m);
  check('1d 状态文案', m.statusLabel === '自由人生' && m.phase === 'life' && m.ended === false, m);
  check('1e 五维快照完整', !!m.statsSnapshot && Object.keys(m.statsSnapshot).length === 5 && m.statsSnapshot.health === 60, m.statsSnapshot);
  check('1f 当前槽标记', m.active === true);
  check('1g 体积估算为正数', typeof m.sizeBytes === 'number' && m.sizeBytes > 0, m.sizeBytes);
}

console.log('== 2. 缺少角色信息的旧存档 ==');
{
  const s = fullState();
  delete s.character;
  const m = readSlotMeta(makeSlot('s2', '旧档', s), 's1');
  check('2a 名号/姓名为 null 不造值', m.daoName === null && m.charName === null, m);
  check('2b 其余信息不受影响', m.realm === '炼气' && m.turnCount === 2, m);
}

console.log('== 3. 缺少境界信息的存档 ==');
{
  const s = fullState();
  delete s.cultivation;
  const m = readSlotMeta(makeSlot('s3a', '无境档', s), 's1');
  check('3a cultivation 缺失 → realm null', m.realm === null && m.realmTier === null, m);
  const s2 = fullState();
  s2.cultivation = { realm: '   ' };
  const m2 = readSlotMeta(makeSlot('s3b', '空境档', s2), 's1');
  check('3b realm 空白串 → null（不产出空境界）', m2.realm === null, m2);
  const s3 = fullState();
  s3.cultivation = { realm: '炼气' };
  const m3 = readSlotMeta(makeSlot('s3c', '无阶档', s3), 's1');
  check('3c 无 realmTier → 仅境界名', m3.realm === '炼气' && m3.realmTier === null, m3);
}

console.log('== 4. 缺少时长信息的存档（不伪造） ==');
{
  const m = readSlotMeta(makeSlot('s4', '无时长档', fullState()), 's1');
  check('4a 无时长字段被派生/伪造（meta 无时长键）', !('duration' in m) && !('playTime' in m) && !('gameTime' in m), Object.keys(m));
  check('4b 幕数为本地派生数值', typeof m.turnCount === 'number' && m.turnCount === 2, m);
  const empty = readSlotMeta(makeSlot('s4b', '空档', null), 's1');
  check('4c 空档幕数为 0', empty.turnCount === 0 && empty.statusLabel === '空存档' && empty.empty === true, empty);
}

console.log('== 5. 当前槽位与非当前槽位 ==');
{
  const m1 = readSlotMeta(makeSlot('s5', '甲', fullState()), 's5');
  const m2 = readSlotMeta(makeSlot('s5', '甲', fullState()), 's6');
  check('5a activeId 匹配 → 当前', m1.active === true);
  check('5b activeId 不匹配 → 非当前', m2.active === false);
}

console.log('== 6. 长角色名称和长存档名称 ==');
{
  const longSaveName = '这是一个非常长的存档名称超过了常规长度用来测试截断与不换行行为清单';
  const s = fullState();
  s.character = { '姓名': '非常长的本名清单也非常长主要用于验证派生层不截断不损坏原始数据', '道号': '道号也很长很长很长很长很长很长' };
  const m = readSlotMeta(makeSlot('s6', longSaveName, s), 's1');
  check('6a 长存档名原样保留（截断由展示层负责）', m.name === longSaveName, m.name);
  check('6b 长道号/姓名原样保留', m.daoName === s.character['道号'] && m.charName === s.character['姓名'], m);
}

console.log('== 7. 防御边界（损坏数据不崩溃、不产出 undefined/NaN） ==');
{
  const s = fullState();
  s.stats = { health: '高', wealth: NaN, mood: 60 };
  const m = readSlotMeta(makeSlot('s7a', '坏五维', s), 's1');
  check('7a 非法五维 → 快照仅含合法键且不含 NaN', !!m.statsSnapshot && Object.keys(m.statsSnapshot).join() === 'mood' && m.statsSnapshot.mood === 60, m.statsSnapshot);
  const s2 = fullState();
  s2.character = { '道号': 123, '姓名': null };
  const m2 = readSlotMeta(makeSlot('s7b', '坏角色', s2), 's1');
  check('7b 非字符串角色值 → null', m2.daoName === null && m2.charName === null, m2);
  const s3 = fullState();
  s3.cultivation = 'junk';
  const m3 = readSlotMeta(makeSlot('s7c', '坏境界', s3), 's1');
  check('7c cultivation 非对象 → realm null', m3.realm === null, m3);
  const s4 = fullState();
  delete (s4 as Record<string, unknown>).phase;
  const m4 = readSlotMeta(makeSlot('s7d', '缺phase', s4), 's1');
  check('7d phase 缺失 → null + 中性文案「已存档」', m4.phase === null && m4.statusLabel === '已存档', m4);
  const m5 = readSlotMeta(makeSlot('s7e', '终局档', { ...fullState(), ended: true }), 's1');
  check('7e ended → 已终了', m5.statusLabel === '已终了' && m5.ended === true, m5);
}

console.log(`\n结果：通过 ${pass}，失败 ${failCount}`);
if (failCount > 0) throw new Error(failCount + ' 项断言失败');
