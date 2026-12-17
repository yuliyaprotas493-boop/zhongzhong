// [报] 时间/阶位/卷宗/名籍/勘误/货币通道 + 待核对两路对称防回潮。
// 运行：node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/report-channels-pending.mjs
import assert from 'node:assert';
import { parseReportLines, settleTurn, submitSettledTurn } from '../src/wanshi/core/settlement.ts';
import { coreRulesFor } from '../src/wanshi/core/ablation.ts';
import { ABLATION_PRESETS } from '../src/wanshi/core/ablationConfig.ts';
import { newGameState } from '../src/wanshi/types.ts';
import { takePendingHistory } from '../src/wanshi/core/history/pending.ts';
import { setV2BackendForTests } from '../src/wanshi/core/saveIdb.ts';
import { execute } from '../src/wanshi/core/transaction/index.ts';

// 提示词与解析器同口径：协议里有新行，旧块禁令保留。
const settled = coreRulesFor(ABLATION_PRESETS.E13);
for (const line of ['时间|推进三天', '阶位|当前阶位·小等', '卷宗|册名|该册全文', '卷宗删|册名|条目关键词', '名籍|键|值', '勘误|', '货币|新币种名|说明'])
  assert.ok(settled.includes(line), '协议缺行 ' + line);
assert.ok(settled.includes('本轮不写 [状][议][时][境][角色][账][货币][卷宗][勘误][摘要] 旧块'));

function baseState() {
  const st = newGameState('xianxia');
  st.phase = 'life';
  st.cultivation = { realm: '炼气', realmTier: '九层', updatedAtTurn: 1 };
  st.gameTime = { day: 10 };
  st.chronicle = { 人物志: '旧人物志', 悬钩册: '线一\n线二' };
  st.character = { 姓名: '阿青' };
  st.dash.items = [{ name: '青锋剑', qty: 1 }];
  st.dash.people = [{ name: '贺四' }];
  st.ledger = { entries: [{ id: 'seed', kind: 'income', amount: 100, currency: '下品灵石', desc: '开局', turn: 0, at: 0, raw: '' }] };
  return st;
}

const raw = [
  '三日后，阿青在坊市把青锋剑卖给贺四，筑基功成。',
  '[报]',
  '决定|卖剑筑基',
  '时间|推进三天',
  '阶位|筑基·中期',
  '卷宗|人物志|阿青：已筑基，与贺四有旧',
  '卷宗删|悬钩册|线一',
  '名籍|道号|青衫客',
  '勘误|上一轮剑价记错，应为四十',
  '货币|坊市券|坊市内部流通',
  '交易|卖|贺四|青锋剑|1|40|下品灵石',
  '交易|买|贺四|不存在的丹|1|未知|下品灵石',
].join('\n');

const st = baseState();
const plan = await settleTurn(st, raw, { turn: 5, now: 1234, batchId: 'b1' });
const c = plan.previewCandidate;
assert.equal(c.gameTime.day, 13, '时间行推进旧记录值');
assert.deepEqual(plan.timeSpans.map(x => x.days), ['3'], '时间跨度待核对');
assert.equal(c.cultivation.realm, '筑基');
assert.equal(c.cultivation.realmTier, '中期');
assert.equal(c.chronicle['人物志'], '阿青：已筑基，与贺四有旧');
assert.equal(c.chronicle['悬钩册'], '线二');
assert.equal(c.character['道号'], '青衫客');
assert.ok(c.chronicle['勘误'].includes('剑价记错'));
assert.ok(c.tujian.entries['坊市券'], '货币行登记');
assert.equal(c.dash.items.length, 0, '卖剑移货');
assert.ok(plan.pending.length >= 1, '未知金额买行进待核对');
assert.ok(c.ledger.pending.length >= 1, '待核对进候选账本');
assert.equal(c.ledger.pending[0].id, 'settle:T5:0');
const kinds = plan.commands.map(x => x.kind);
for (const k of ['time.advance', 'cultivation.update', 'chronicle.replace', 'character.update', 'pending.open', 'asset.transfer', 'contract.create'])
  assert.ok(kinds.includes(k), '命令缺 ' + k);
assert.ok(plan.settlementText.includes('待核对'), '结算块明说待核对');
assert.ok(plan.settlementText.includes('时间推进3天'));

// 待核对对称：已迁移路 submitSettledTurn 不再整轮抛错，能结的结、待核对落账。
const live = baseState();
const working = baseState();
// 内存 v2 后端 + 真 execute 门：证明含 pending.open 与新命令的整批真能落槽。
const stores = { slots: new Map(), tx: new Map(), outbox: new Map(), meta: new Map(), backups: new Map() };
stores.slots.set('slot-x', { id: 'slot-x', name: '主档', state: baseState(), savedAt: '2026-01-01T00:00:00.000Z', revision: 0, branchId: 'main' });
setV2BackendForTests({
  async runTransaction(names, mode, fn) {
    const staged = structuredClone(stores);
    await fn({
      get: async (n, k) => structuredClone(staged[n].get(k)),
      getAll: async n => structuredClone([...staged[n].values()]),
      put: async (n, v, k) => { staged[n].set(k ?? v.batchId ?? v.key ?? v.slotId ?? v.id, structuredClone(v)); },
      delete: async (n, k) => { staged[n].delete(k); },
    });
    if (mode === 'readwrite') for (const n of Object.keys(stores)) stores[n] = staged[n];
  },
});
let captured = null;
await submitSettledTurn({
  state: live, working, plan, timelineCommands: [], crisisCommands: [],
  slotId: 'slot-x', batchId: 'b1', turn: 5, raw,
  submit: async batch => { captured = batch; const r = await execute(batch); if (r.status === 'rejected') console.error('gate rejected', r, JSON.stringify(batch.commands.map(c => c.kind))); return r; },
});
assert.ok(captured, '结算批已提交');
const slotState = stores.slots.get('slot-x').state;
assert.equal(slotState.cultivation.realm, '筑基', '门内阶位落槽');
assert.equal(slotState.gameTime.day, 13, '门内时间落槽');
assert.equal(slotState.chronicle['人物志'], '阿青：已筑基，与贺四有旧', '门内卷宗落槽');
assert.equal(slotState.character['道号'], '青衫客', '门内名籍落槽');
assert.ok(slotState.ledger.pending.length >= 1, '门内待核对落槽');
assert.equal(stores.slots.get('slot-x').revision, 1);
assert.ok(captured.commands.some(x => x.kind === 'pending.open'), '待核对进同一批');
const pub = captured.commands.at(-1);
assert.equal(pub.kind, 'narrative.publish');
assert.equal(pub.payload.publication.claimsSettled, false, '有待核对不声称全部结算');
assert.equal(pub.payload.publication.unverified, true);
assert.equal(live.cultivation.realm, '筑基', '镜像回 live');
assert.ok(live.ledger.pending.length >= 1);
const spans = takePendingHistory(live)?.spans ?? [];
assert.deepEqual(spans.map(x => x.days), ['3'], '提交后时间跨度记进 live');

// 旧块宽容：模型写偏成 [时][境][卷宗][角色][勘误][货币] 也接住结算。
const legacyRaw = [
  '闭关一周，出关时已是筑基。',
  '[时] 推进一周',
  '[境] 筑基·初期',
  '[卷宗] 人物志 :: 阿青闭关出关',
  '[角色] 道号 :: 青衫客',
  '[勘误] 闭关天数以一周为准',
  '[货币] 坊市券 :: 坊市内部流通',
  '[报]',
  '决定|闭关出关',
].join('\n');
const parsed = parseReportLines(legacyRaw);
assert.deepEqual(parsed.lines.map(l => l.kind), ['时间', '阶位', '卷宗', '名籍', '勘误', '货币', '决定']);
const legacyPlan = await settleTurn(baseState(), legacyRaw, { turn: 6, now: 99, batchId: 'b2' });
assert.equal(legacyPlan.previewCandidate.gameTime.day, 17);
assert.equal(legacyPlan.previewCandidate.cultivation.realm, '筑基');
assert.equal(legacyPlan.previewCandidate.chronicle['人物志'], '阿青闭关出关');
assert.equal(legacyPlan.previewCandidate.character['道号'], '青衫客');

// 阶梯跳变拒绝进待核对、不写阶位；负天数不接。
const jump = await settleTurn(baseState(), '一步登天。\n[报]\n阶位|化神·初期\n时间|推进负三天', { turn: 7, now: 1, batchId: 'b3' });
assert.equal(jump.previewCandidate.cultivation.realm, '炼气', '跨大境界跳变不写');
assert.ok(jump.pending.some(p => p.reason.includes('阶位未入档')));
assert.ok(jump.pending.some(p => p.raw.includes('负三天')), '负天数进待核对');
assert.equal(jump.previewCandidate.gameTime.day, 10);

// 卷宗大事记整册覆盖拒绝（大事记由决定行写入），名籍空值不覆盖。
const guard = await settleTurn(baseState(), '记一笔。\n[报]\n卷宗|大事记|整册覆盖\n名籍|姓名|无', { turn: 8, now: 1, batchId: 'b4' });
assert.equal(guard.previewCandidate.chronicle['大事记'], undefined);
assert.equal(guard.previewCandidate.character['姓名'], '阿青');
assert.ok(guard.pending.length >= 2);

console.log('report-channels-pending PASS');
