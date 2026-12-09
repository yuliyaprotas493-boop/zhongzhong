// MEMORY-2.1-01 [状] 回放双重结算修复专项测试（Node 直跑，零测试框架依赖）
// 覆盖任务要求的 9 项：首次解析结算 / 同一消息重复解析 / decisions 不重复 /
//       重启后重载 / 切档后重载 / 连续两条不同消息 / 新旧混合回放 / 旧档迁移后守卫有效 /
//       用户主动重新生成或重试不被误判为回放。
// 每项均比较解析前后的完整关键状态快照（stats/decisions/ledger/chronicle/修行/名籍/行囊），不只看返回值。
// 幂等标识：replayTurn（消息下标，A03 口径），不依赖消息正文。
// 附带同族守卫回归：[账] decisions、[勘误] 追加、[卷宗] chronicleTurns 水位。
// 运行：npx esbuild tests/statsReplay.test.ts --bundle --platform=node --format=cjs --outfile=<临时文件> && node <临时文件>
import { BlockParser, newCtx } from '../src/wanshi/protocol/parser';
import { loadSaves, loadState, migrateState, newSlot, saveState, switchSlot, getSaves } from '../src/wanshi/core/storage';
import { newGameState, type GameState } from '../src/wanshi/types';

/* —— localStorage 内存 mock（须在任何存储调用前就位） —— */
const mem = new Map<string, string>();
(globalThis as unknown as Record<string, unknown>).localStorage = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  removeItem: (k: string) => { mem.delete(String(k)); },
};

let pass = 0;
let failCount = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' — ' + JSON.stringify(extra) : '')); }
}

/** 完整关键状态快照（任务要求：比较完整关键状态，不只检查函数返回） */
function snap(st: GameState) {
  return {
    stats: { ...st.stats },
    decisionsLen: st.decisions.length,
    decisions: st.decisions.map(d => d.type + '|' + d.text.slice(0, 40)),
    ledgerLen: st.ledger?.entries.length ?? 0,
    ledgerIds: (st.ledger?.entries || []).map(e => e.id).join(','),
    errata: st.chronicle['勘误'] || '',
    chronicleTopics: Object.keys(st.chronicle).sort().join(','),
    chronicleText: Object.entries(st.chronicle).map(([k, v]) => k + '=' + v).join('|'),
    chronicleTurns: st.chronicleTurns,
    char: JSON.stringify(st.character),
    cult: st.cultivation ? JSON.stringify(st.cultivation) : '',
    ended: st.ended,
    dashItems: (st.dash?.items || []).map(i => i.name + ':' + i.qty).join(','),
    dashPeople: (st.dash?.people || []).map(p => p.name + ':' + p.val).join(','),
  };
}

/** 流式解析一行（replayTurn 缺省 = 非回放路径） */
function parse(text: string, st: GameState, replayTurn?: number): void {
  const p = new BlockParser(newCtx(st, replayTurn));
  p.push(text, true);
}

/**
 * 一轮真实消息：对齐 engine.send 时序——user 在 send 前入列；流式解析 ctxTurn = messages.length；
 * assistant 随后落同一下标（后续 rebuildFeed 的 replayTurn 与此一致，账目幂等键跨路径相同，A03 口径）。
 */
function liveRound(st: GameState, text: string): void {
  st.messages.push({ role: 'user', content: '{"玩家输入":"行动"}' });
  parse(text, st);
  st.messages.push({ role: 'assistant', content: text });
}

/** 模拟 rebuildFeed：逐条重放全部主持消息（与 App.vue rebuildFeed 同构，每条独立 ctx） */
function rebuildFeed(st: GameState): void {
  for (let i = 0; i < st.messages.length; i++) {
    const m = st.messages[i];
    if (m.role === 'assistant') parse(m.content, st, i);
  }
}

const SAMPLE = '正文开场。\n[状] 心性+2 身体-1\n[账] 收 5 :: 卖药\n[境] 境界::筑基·中期\n[角色] 姓名::张三\n[卷宗] 主线::初入山门\n[勘误] 旧账目有误\n[背包] 行囊::灵剑:1:长剑,丹药:2:回气丹\n[关系] 赵继安:旧友:60:同门\n';

console.log('== 1. 新消息首次解析：五维正常变化（流式路径） ==');
{
  const st = newGameState();
  const s0 = snap(st);
  liveRound(st, '[状] 心性+2 身体-1');
  check('1a 首次结算生效（mood +2、health -1）', st.stats.mood === s0.stats.mood + 2 && st.stats.health === s0.stats.health - 1, st.stats);
  check('1b decisions 追加一条 type=state', st.decisions.length === s0.decisionsLen + 1 && st.decisions[0].type === 'state');
}

console.log('== 2. 同一消息重复解析：五维不再次变化 ==');
{
  const st = newGameState();
  liveRound(st, '[状] 心性+2 身体-1');
  const s1 = snap(st);
  rebuildFeed(st); // 第一次重复解析（同一批消息全文重解析）
  const s2 = snap(st);
  rebuildFeed(st); // 第二次重复解析
  const s3 = snap(st);
  check('2a 首次重复解析后五维与 decisions 完全不变', JSON.stringify(s2.stats) === JSON.stringify(s1.stats) && s2.decisionsLen === s1.decisionsLen, { before: s1, after: s2 });
  check('2b 第二次重复解析后仍不变', JSON.stringify(s3) === JSON.stringify(s2));
  // 界面重建不受守卫影响（不能跳过 parser 规避问题）
  const p = new BlockParser(newCtx(st, 1));
  p.push(st.messages[1].content, true);
  const blocks = (p as unknown as { ctx: { blocks: { type: string; text?: string }[] } }).ctx.blocks;
  check('2c 守卫只挡状态写入，界面块照常重建（state 块存在）', blocks.some(b => b.type === 'state' && (b.text || '').includes('状态已结算')), blocks.length);
}

console.log('== 3. decisions 不重复追加（[账]/[状] 混合） ==');
{
  const st = newGameState();
  liveRound(st, '[账] 收 5 :: 卖药\n[状] 心性+2');
  const s1 = snap(st);
  rebuildFeed(st); rebuildFeed(st);
  const s2 = snap(st);
  check('3a decisions 长度与逐条内容均不变', s2.decisionsLen === s1.decisionsLen && JSON.stringify(s2.decisions) === JSON.stringify(s1.decisions), { before: s1.decisionsLen, after: s2.decisionsLen });
  check('3b 账目条目与幂等键不变（哈希幂等回归）', s2.ledgerLen === s1.ledgerLen && s2.ledgerIds === s1.ledgerIds);
}

console.log('== 4. 重启后重新加载：状态不二次结算 ==');
{
  loadSaves();
  const slot = newSlot('重启测试');
  const st = newGameState();
  liveRound(st, SAMPLE);
  const s1 = snap(st);
  saveState(st);
  loadSaves(); // 模拟重启
  const loaded = loadState()!;
  const sLoad = snap(loaded);
  rebuildFeed(loaded); // boot → rebuildFeed
  const s2 = snap(loaded);
  check('4a JSON 往返后关键状态无损（序列化回归）', JSON.stringify(sLoad) === JSON.stringify(s1), { orig: s1, loaded: sLoad });
  check('4b 重启回放后五维/decisions/账目/勘误/水位全不变', JSON.stringify(s2) === JSON.stringify(sLoad), { before: sLoad, after: s2 });
  check('4c 修行与名籍同样不变（替换语义回归）', s2.cult === s1.cult && s2.char === s1.char);
  void slot;
}

console.log('== 5. 切换存档后重新加载：状态不二次结算 ==');
{
  loadSaves();
  const slotA = newSlot('档A');
  const stA = newGameState();
  liveRound(stA, '[状] 心性+2\n[账] 收 5 :: 卖药\n[勘误] 一条勘误\n[卷宗] 主线::初入山门');
  saveState(stA);
  const sBefore = snap(stA);
  newSlot('档B'); // 切到另一档再切回（真实切档路径）
  switchSlot(slotA);
  const reloaded = loadState()!;
  rebuildFeed(reloaded);
  check('5a 切档往返重载回放后零变化', JSON.stringify(snap(reloaded)) === JSON.stringify(sBefore), { before: sBefore, after: snap(reloaded) });
  check('5b 断言覆盖五维+decisions+勘误', sBefore.errata === '一条勘误' && snap(reloaded).errata === '一条勘误' && snap(reloaded).decisionsLen === sBefore.decisionsLen);
}

console.log('== 6. 连续两条不同消息：均正常结算（不误拦） ==');
{
  const st = newGameState();
  liveRound(st, '[状] 心性+2');
  const afterFirst = snap(st);
  liveRound(st, '[状] 身体+3');
  check('6a 第二条新消息正常结算（未被守卫误拦）', st.stats.mood === afterFirst.stats.mood && st.stats.health === afterFirst.stats.health + 3, { afterFirst: afterFirst.stats, afterSecond: st.stats });
  check('6b 两条 decisions 各自追加', st.decisions.length === afterFirst.decisionsLen + 1);
}

console.log('== 7. 新旧消息混合：已结算旧消息经回放零副作用，新消息流式结算一次 ==');
{
  const st = newGameState();
  liveRound(st, '[状] 心性+2\n[账] 收 5 :: 旧账');      // 旧消息（写入时已结算）
  const old = snap(st);
  rebuildFeed(st);                                       // 回放旧消息（重启/boot 路径）
  check('7a 旧消息回放零副作用（只有尚未结算者能产生副作用）', JSON.stringify(snap(st)) === JSON.stringify(old));
  liveRound(st, '[状] 身体+3\n[账] 支 2 :: 新账');        // 新消息（尚未结算 → 流式结算一次）
  const afterNew = snap(st);
  check('7b 新消息正常结算（mood 保持 + health +3 + 账目 +1）', afterNew.stats.health === old.stats.health + 3 && afterNew.stats.mood === old.stats.mood && afterNew.ledgerLen === old.ledgerLen + 1, { old: old.stats, afterNew: afterNew.stats });
  rebuildFeed(st);                                       // 新旧混合全量回放
  const sFinal = snap(st);
  check('7c 混合回放后与回放前完全一致', JSON.stringify(sFinal) === JSON.stringify(afterNew), { before: afterNew, after: sFinal });
  check('7d 混合账目：新旧各落一条（A03 幂等键跨路径一致）', sFinal.ledgerLen === 2, sFinal.ledgerIds);
}

console.log('== 8. 旧存档迁移后：回放守卫仍然有效 ==');
{
  const legacy = {
    phase: 'life', step: 2, character: { '姓名': '旧档玩家' }, stats: { health: 60, wealth: 30, mood: 65, wisdom: 30, bond: 30 },
    messages: [{ role: 'user', content: '{"玩家输入":"旧行动"}' }, { role: 'assistant', content: '[状] 心性+5\n[账] 收 3 :: 旧卖药' }],
    decisions: [{ type: 'state', text: '心性+5', at: 1 }, { type: 'ledger', text: '收 3 :: 旧卖药', at: 2 }],
    dash: { items: [], people: [] }, chronicle: {}, chronicleTurns: 0, ended: false, updatedAt: '2026-01-01T00:00:00.000Z',
  } as unknown as GameState;
  const migrated = migrateState(legacy);
  const s1 = snap(migrated);
  rebuildFeed(migrated); // 旧档 boot → rebuildFeed（带 replayTurn 守卫）
  const s2 = snap(migrated);
  // 8a：P0 目标全不变——五维/decisions/勘误/修行/名籍/水位（mood 65 不再 +5）
  const p0Unchanged = JSON.stringify(s2.stats) === JSON.stringify(s1.stats)
    && s2.decisionsLen === s1.decisionsLen
    && s2.errata === s1.errata && s2.cult === s1.cult && s2.char === s1.char && s2.chronicleTurns === s1.chronicleTurns;
  check('8a 旧档迁移后回放零变化（mood 65 不再 +5、decisions 不叠）', p0Unchanged, { before: s1, after: s2 });
  // 8b：账目条目为 v59 旧档缺失的 A02 派生数据——回放首次回填一次（哈希幂等），再次回放不再增长
  rebuildFeed(migrated);
  const s3 = snap(migrated);
  check('8c 旧档账目回填至多一次（幂等，不重复结算）', s3.ledgerLen === s2.ledgerLen && s3.ledgerLen === 1, { first: s2.ledgerLen, second: s3.ledgerLen });
  check('8b 旧档 decisions 原样（不追加重复条目）', s3.decisionsLen === 2 && JSON.stringify(s3.decisions) === JSON.stringify(s1.decisions));
}

console.log('== 9. 用户主动重新生成/重试：符合现有产品语义，不被误判为历史回放 ==');
{
  const st = newGameState();
  liveRound(st, '[状] 心性+2');
  const s1 = snap(st);
  // 重试语义 = 新一轮流式（replayTurn 缺省）；重试生成的文本可能与上一轮完全相同
  liveRound(st, '[状] 心性+2');
  check('9a 重试新回合正常结算（同文本不被误判为回放）', st.stats.mood === s1.stats.mood + 2 && st.decisions.length === s1.decisionsLen + 1, { before: s1.stats, after: st.stats });
  // 重试消息持久化后再回放 → 不再叠加
  rebuildFeed(st);
  check('9b 重试消息随后回放不叠加', st.stats.mood === s1.stats.mood + 2 && st.decisions.length === s1.decisionsLen + 1, { stats: st.stats, decisions: st.decisions.length });
}

console.log('== 附：同族守卫回归（[勘误] 追加 / [卷宗] 水位 / 替换语义族） ==');
{
  const st = newGameState();
  liveRound(st, '[卷宗] 主线::初入山门\n[勘误] 一处更正\n[背包] 行囊::灵剑:1:长剑\n[关系] 赵继安:旧友:60:同门\n[境] 境界::筑基·中期\n[角色] 姓名::张三');
  liveRound(st, '第二幕正文。'); // 后续幕：让 chronicleTurns 水位与当前 messages.length 拉开差距
  liveRound(st, '第三幕正文。');
  const s1 = snap(st);
  rebuildFeed(st);
  rebuildFeed(st);
  const s2 = snap(st);
  check('X1 [勘误] 追加不重复（连续两次回放后长度不变）', s2.errata === s1.errata && s1.errata === '一处更正', { before: s1.errata, after: s2.errata });
  check('X2 [卷宗] 主题替换幂等', s2.chronicleText === s1.chronicleText && s1.chronicleText.includes('主线=初入山门'));
  check('X3 [卷宗] chronicleTurns 水位不被回放跳到当前总幕数', s2.chronicleTurns === s1.chronicleTurns && s1.chronicleTurns === 1 && s1.chronicleTurns < st.messages.length, { water: s1.chronicleTurns, msgs: st.messages.length });
  check('X4 [背包]/[关系] 替换语义回归', s2.dashItems === s1.dashItems && s2.dashPeople === s1.dashPeople && s1.dashItems === '灵剑:1');
  check('X5 [境]/[角色] 替换语义回归（不重复改写）', s2.cult === s1.cult && s2.char === s1.char && s1.cult.includes('筑基'));
}

console.log(`\n结果：通过 ${pass}，失败 ${failCount}`);
if (failCount > 0) throw new Error(failCount + ' 项断言失败');
