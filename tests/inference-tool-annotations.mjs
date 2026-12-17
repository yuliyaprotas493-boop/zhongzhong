// 推断标注+工具参数落盘回归。运行：bun tests/inference-tool-annotations.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { gateCandidateSave, snapshotCandidateBaseline, assembleSituationSnapshot } =
  await import('../src/wanshi/core/awareness/wire.ts');
const {
  appendInferenceAnnotations, makeToolAnnotation, sanitizeToolArgs,
  MAX_INFERENCE_ANNOTATIONS,
} = await import('../src/wanshi/core/awareness/annotations.ts');
const { newGameState } = await import('../src/wanshi/types.ts');
const { migrateStateDetailed } = await import('../src/wanshi/core/storage.ts');
const { buildExportPayload, detachDuplicateIdentity } =
  await import('../src/wanshi/core/saveIo.ts');

const base = () => {
  const st = newGameState('xianxia');
  st.phase = 'life';
  st.messages = [
    { role: 'user', content: '去坊市', id: 'm1', turnId: 't1', round: 1 },
    { role: 'assistant', content: '到了。', id: 'm2', turnId: 't1', round: 1 },
  ];
  st.character = { 姓名: '沈青' };
  st.chronicle = { 大事记: '第一行', 人物志: '旧志' };
  st.eventLog = { events: [{ id: 'ev1', kind: 'world', summary: '抵达坊市',
    turn: 1, at: 1, source: 'ai', status: 'active', importance: 2 }] };
  return st;
};

// 模型块标注：新键+改值都标，行号认精确协议行，trust 不升级。
{
  const st = base();
  const baseline = snapshotCandidateBaseline(st);
  st.messages.push({ role: 'user', content: '继续' });
  st.character.道号 = '青冥';
  st.chronicle.人物志 = '阿婆：卖药人';
  st.chronicle.大事记 = '第一行\n第二行';
  st.eventLog.events.push({ id: 'ev2', kind: 'quest', summary: '接下委托',
    turn: 3, at: 2, source: 'ai', status: 'active', importance: 2 });
  const raw = [
    '正文提到道号和人物志，但这行不是协议行。',
    '[角色] 道号::青冥',
    '[卷宗] 人物志::阿婆：卖药人',
    '[报] 决定|接下委托',
  ].join('\n');
  const result = gateCandidateSave(st, baseline, {
    text: '继续', slotId: 'slot-a', attemptId: 'R9', raw,
    toolCalls: [{
      callId: 'call-1', toolName: 'ev_record', attemptId: 'R9',
      args: JSON.stringify({ kind: 'quest', summary: '接下委托',
        api_key: 'sk-secretsecret', note: 'Bearer abcdefgh12345678' }),
    }],
  });
  const byTarget = new Map(result.annotations.map(a => [a.target, a]));
  assert.equal(byTarget.get('character:道号').trust, 'Hypothesis');
  assert.equal(byTarget.get('character:道号').line, 2, '角色行号精确');
  assert.equal(byTarget.get('chronicle:人物志').line, 3, '改值也标注+行号');
  assert.ok(byTarget.get('chronicle:大事记').proposition.includes('第二行'),
    '大事记只标新增行');
  const ev = byTarget.get('event:ev2');
  assert.equal(ev.callId, 'call-1', '工具事件带 callId');
  assert.equal(ev.line, undefined, '工具事件不编行号');
  const tool = byTarget.get('tool:ev_record');
  assert.equal(tool.callId, 'call-1');
  assert.ok(!tool.toolArgs.includes('sk-secretsecret'), '参数密钥脱敏');
  assert.ok(!tool.toolArgs.includes('abcdefgh12345678'), 'Bearer 脱敏');
  assert.ok(tool.redactions >= 2);
  assert.equal(result.inferenceLabelled, 4);

  // append 去重 + message 身份盖章；重试保存不翻倍。
  const added = appendInferenceAnnotations(st, result.annotations,
    { id: 'm3', turnId: 't2', round: 2 });
  assert.equal(added, result.annotations.length);
  assert.equal(appendInferenceAnnotations(st, result.annotations,
    { id: 'm3', turnId: 't2', round: 2 }), 0, '同 id 去重');
  assert.ok(st.inferenceAnnotations.every(a => a.messageId === 'm3' && a.round === 2));

  // 快照事件信任级读标注账，不按 origin 猜。
  const snap = assembleSituationSnapshot(st,
    { text: '继续', slotId: 'slot-a', attemptId: 'R10' });
  const text = snap.budgeted.lines.join('\n');
  assert.ok(text.includes('[Hypothesis] 事件') && text.includes('接下委托'));
}

// 标注账被模型/工具直写伪造 → 门前冻结回滚。
{
  const st = base();
  const baseline = snapshotCandidateBaseline(st);
  st.messages.push({ role: 'user', content: '继续' });
  st.inferenceAnnotations = [{
    id: 'ann:fake', trust: 'Supported Inference', sourceKind: 'model-block',
    target: 'event:ev1', proposition: '伪造', attemptId: 'R9',
  }];
  const result = gateCandidateSave(st, baseline,
    { text: '继续', slotId: 's', attemptId: 'R9', raw: '正文' });
  assert.ok(result.violations.some(v => v.path === 'inferenceAnnotations'));
  assert.ok(result.rollbackPlan.some(op => op.field === 'inferenceAnnotations'));
}

// 参数限额+容量帽+omitted 计数。
{
  const clean = sanitizeToolArgs({ text: '长'.repeat(6000) });
  assert.ok(clean.toolArgsOmittedChars > 0, '超限明说未列字数');
  const st = base();
  const many = Array.from({ length: MAX_INFERENCE_ANNOTATIONS + 5 }, (_, i) =>
    makeToolAnnotation({ callId: `c${i}`, toolName: 'plan_update',
      args: { items: [] }, attemptId: 'R1' }));
  appendInferenceAnnotations(st, many);
  assert.equal(st.inferenceAnnotations.length, MAX_INFERENCE_ANNOTATIONS);
  assert.equal(st.inferenceAnnotationsOmitted, 5);
}

// 读档清洗：坏条目隔离、重复 id 隔离、夹带密钥再脱敏、未知字段剥离。
{
  const st = base();
  st.inferenceAnnotations = [
    { id: 'ann:1', trust: 'Hypothesis', sourceKind: 'tool-call',
      target: 'tool:ev_record', proposition: 'x', attemptId: 'R1',
      callId: 'c1', toolName: 'ev_record',
      toolArgs: '{"api_key":"sk-abcdefgh1234"}', evil: 'drop-me' },
    { id: 'ann:1', trust: 'Hypothesis', sourceKind: 'model-block',
      target: 'event:ev1', proposition: 'dup', attemptId: 'R1' },
    { id: 'ann:bad', trust: 'Confirmed', sourceKind: 'model-block',
      target: 'event:ev1', proposition: '伪造确认', attemptId: 'R1' },
  ];
  const { state, quarantined } = migrateStateDetailed(st);
  assert.equal(state.inferenceAnnotations.length, 1);
  assert.ok(!state.inferenceAnnotations[0].toolArgs.includes('sk-abcdefgh1234'));
  assert.equal(state.inferenceAnnotations[0].evil, undefined);
  assert.equal(quarantined.filter(q => q.kind === 'inferenceAnnotations').length, 2);
}

// 分享导出整表剥离；备份保留；重复导入脱钩同步重映射标注身份。
{
  const st = base();
  st.inferenceAnnotations = [{
    id: 'ann:1', trust: 'Hypothesis', sourceKind: 'tool-call',
    target: 'tool:plan_update', proposition: '打算', attemptId: 'R1',
    messageId: 'm2', turnId: 't1', round: 1, callId: 'c1',
    toolName: 'plan_update', toolArgs: '{"items":[]}',
  }];
  const slot = { id: 'slot-a', name: '甲', state: st };
  assert.ok(buildExportPayload(slot, 'backup').includes('inferenceAnnotations'));
  assert.ok(!buildExportPayload(slot, 'share').includes('inferenceAnnotations'),
    '分享不带工具参数账');
  const detached = detachDuplicateIdentity(st);
  assert.notEqual(detached.inferenceAnnotations[0].messageId, 'm2');
  assert.equal(detached.inferenceAnnotations[0].messageId,
    detached.messages[1].id, '标注跟消息新身份');
  assert.equal(detached.inferenceAnnotations[0].turnId,
    detached.messages[1].turnId);
}

// 引擎接线：成功写工具才记、门带 toolCalls、落定后追加。
const engine = readFileSync(new URL(
  '../src/wanshi/core/engine.ts', import.meta.url), 'utf8');
assert.ok(engine.includes('attemptToolCalls.push({ callId: c.id'),
  '写工具 callId+参数收集');
assert.ok(engine.includes('toolCalls: attemptToolCalls'), '门带工具出处');
assert.ok(engine.includes('appendInferenceAnnotations(st, candidateGate.annotations, assistantMessage)'),
  '标注随候选落盘');
assert.ok(engine.includes("trust: 'Supported Inference'"),
  '程序补抽标注为 Supported Inference');

console.log('inference-tool-annotations PASS');
