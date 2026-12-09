import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { countDirectionOptions, Engine, type TurnAttempt, type TurnOptions } from '../src/wanshi/core/engine';
import { activeSlot, captureTurnHead, loadApis, loadSaves, newSlot, saveState, saveTurnCandidate } from '../src/wanshi/core/storage';
import { execTool, TOOL_DEFINITIONS } from '../src/wanshi/core/tools';
import { BlockParser, newCtx } from '../src/wanshi/protocol/parser';
import { KEY } from '../src/wanshi/text/storageKeys';
import { newGameState, type GameState } from '../src/wanshi/types';

const encoder = new TextEncoder();
const frame = (packet: object | string) => `data: ${typeof packet === 'string' ? packet : JSON.stringify(packet)}\n\n`;
const content = (text: string) => frame({ choices: [{ delta: { content: text } }] });
const finish = (reason: string) => frame({ choices: [{ delta: {}, finish_reason: reason }] });
const partial = '只写到一半。\n[状] 心性 +5\n[账] 收入 :: 1 :: 灵石 :: 药材\n[状] 心性 +2';
const success = content('写完了。\n[状] 心性 +2') + finish('stop');
const tool = (name: string, args: object) => frame({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1',
  function: { name, arguments: JSON.stringify(args) } }] } }] }) + finish('tool_calls');

function response(payload: string, end: 'close' | 'error' | 'hold' = 'close') {
  let pulled = false;
  return new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      if (!pulled) { pulled = true; controller.enqueue(encoder.encode(payload)); return; }
      if (end === 'close') controller.close();
      if (end === 'error') controller.error(new Error('连接中断'));
    },
  }));
}

let disk: Map<string, string>;
let full: boolean;
let writes: number;
let originals: { fetch: typeof fetch; storage: PropertyDescriptor | undefined };
beforeEach(() => {
  originals = { fetch: globalThis.fetch, storage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage') };
  disk = new Map(); full = false; writes = 0;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: {
    getItem: (key: string) => disk.get(key) ?? null,
    setItem(key: string, value: string) {
      if (key === KEY.saves && full) throw new DOMException('full', 'QuotaExceededError');
      if (key === KEY.saves) writes++;
      disk.set(key, value);
    },
  } });
  loadSaves();
  loadApis({ url: 'https://api.test', key: 'key', model: 'model' });
});
afterEach(() => {
  globalThis.fetch = originals.fetch;
  if (originals.storage) Object.defineProperty(globalThis, 'localStorage', originals.storage);
  else Reflect.deleteProperty(globalThis, 'localStorage');
});

function harness() {
  let state = newGameState();
  state.phase = 'life';
  state.ledger = { entries: [] };
  state.messages = [{ role: 'assistant', content: '山门开启。\n[选] 入山' }];
  expect(saveState(state)).toBe(true);
  const original = disk.get(KEY.saves)!;
  const head = captureTurnHead(state)!;
  let candidate: GameState;
  let parser: BlockParser;
  let onDelta: (() => void) | undefined;
  let result: 'saved' | 'conflict' | 'failed' | undefined;
  let savedSignals = 0;
  const attempts: TurnAttempt[] = [];
  const errors: string[] = [];
  const requests: any[] = [];
  const options: TurnOptions = { logicalId: Symbol(), allowRetry: true };
  const engine = new Engine({
    onDelta(text) { parser.push(text); onDelta?.(); },
    onThinkToken() {}, onStatus() {}, onThinking() {}, onClearThinking() {}, onPhase() {}, onNotice() {},
    onError(text) { errors.push(text); },
    onDiscardDraft() { parser.rollbackTx(); parser = new BlockParser(newCtx(candidate)); },
    async onDone(_raw, complete, _index, noteSaved, attempt) {
      attempts.push(attempt!);
      if (!complete) return;
      parser.push('', true);
      result = await saveTurnCandidate(head, state, candidate);
      if (result === 'saved') { state = candidate; savedSignals++; noteSaved?.(); }
    },
  });
  const text = '我要入山';
  return {
    options, requests, attempts, errors, original,
    get state() { return state; }, get candidate() { return candidate; },
    get result() { return result; }, get savedSignals() { return savedSignals; },
    async run(responses: (() => Response)[], retry = false, delta?: (engine: Engine) => void) {
      candidate = JSON.parse(head.baseline);
      parser = new BlockParser(newCtx(candidate));
      onDelta = delta && (() => delta(engine));
      globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
        requests.push(JSON.parse(String(init.body)));
        const next = responses.shift();
        if (!next) throw new Error('unexpected HTTP request');
        return next();
      }) as typeof fetch;
      await (retry ? engine.retry(candidate, text, options) : engine.send(candidate, text, options));
    },
  };
}

test.each([
  ['正常 EOF 缺结束帧', () => response(content(partial)), /结束帧/],
  ['读流错误', () => response(content(partial), 'error'), /连接中断/],
  ['length 截断', () => response(content(partial) + finish('length') + frame('[DONE]')), /长度上限/],
  ['content_filter', () => response(content(partial) + finish('content_filter')), /过滤/],
  ['过滤元数据', () => response(content(partial) + frame({ choices: [{ content_filter_results: { violence: { filtered: true } } }] }) + finish('stop')), /过滤/],
  ['拒绝输出', () => response(content(partial) + frame({ choices: [{ delta: { refusal: 'refused' } }] }) + finish('stop')), /拒绝/],
  ['空正文', () => response(content(' \n') + finish('stop')), /未返回正文/],
  ['只有结算', () => response(content('[状] 心性 +5\n') + finish('stop')), /未返回正文/],
  ['截断的终止帧', () => response(content(partial) + finish('stop').trimEnd()), /结束帧/],
])('%s 不提交', async (_name, mockResponse, error) => {
  const turn = harness();
  // v1.3.110：首轮失败自动重试一次（无工具模式），两次都失败才停；两次都不提交、不改状态。
  await turn.run([mockResponse, mockResponse]);
  expect(turn.errors[0]).toMatch(error);
  expect(turn.attempts[0]?.canRetry).toBe(true);
  expect(turn.state.messages).toHaveLength(1);
  expect(turn.state.stats.mood).toBe(60);
  expect(turn.state.ledger?.entries).toHaveLength(0);
  expect(turn.savedSignals).toBe(0);
  expect(disk.get(KEY.saves)).toBe(turn.original);
  expect(turn.requests).toHaveLength(2);
});

test('主动停止后，从同一基线复用选择、sourceIndex 和附件，只保存一次', async () => {
  const turn = harness();
  turn.options.choice = { sourceIndex: 0, selected: [{ title: '入山', detail: '前往山门' }], freeText: '', advanceOnly: false };
  turn.options.images = ['data:image/png;base64,eA=='];
  const before = writes;
  await turn.run([() => response(content(partial), 'hold')], false, engine => engine.stop());
  expect(turn.candidate.stats.mood).toBe(65);
  expect(turn.state.stats.mood).toBe(60);
  expect(writes).toBe(before);
  await turn.run([() => response(success)], true);
  expect(turn.attempts[1]?.logicalId).toBe(turn.attempts[0]?.logicalId);
  expect(turn.attempts[1]?.attemptId).not.toBe(turn.attempts[0]?.attemptId);
  expect(turn.requests[1].tools).toBeUndefined();
  expect(turn.requests[1].messages.at(-1)).toEqual(turn.requests[0].messages.at(-1));
  expect(turn.state.messages.map(message => message.role)).toEqual(['assistant', 'user', 'assistant']);
  expect(turn.state.stats.mood).toBe(62);
  expect(turn.state.ledger?.entries).toHaveLength(0);
  expect(JSON.parse(disk.get(KEY.saves)!).slots[0].state).toEqual(turn.state);
  expect(writes).toBe(before + 1);
  expect(turn.savedSignals).toBe(1);
  await turn.run([], true);
  expect(turn.requests).toHaveLength(2);
});

test('超时停止，不提交，自动重试一次后仍超时才停', async () => {
  const turn = harness();
  const now = performance.now();
  let watchdog: () => void = () => {};
  const clock = spyOn(performance, 'now').mockReturnValue(now);
  const timer = spyOn(globalThis, 'setInterval').mockImplementation(((callback: () => void) => {
    watchdog = callback;
    return 0;
  }) as typeof setInterval);
  try {
    // v1.3.110：首轮超时后自动重试一次（无工具模式），重试也超时才停；两次都不提交。
    // mock 每次调用再往前拨 121 秒：重试的计时起点已是 +121 秒，不拨就量不出超时。
    let calls = 0;
    const timeoutMock = () => {
      calls++;
      clock.mockReturnValue(now + 121000 * calls);
      watchdog();
      return response('', 'hold');
    };
    await turn.run([timeoutMock, timeoutMock]);
    expect(turn.errors[0]).toMatch(/120 秒/);
    expect(turn.attempts[0]?.canRetry).toBe(true);
    expect(turn.requests).toHaveLength(2);
    expect(disk.get(KEY.saves)).toBe(turn.original);
  } finally { clock.mockRestore(); timer.mockRestore(); }
});

test('工具先写只改候选，断流无正文和存档写入，也没有重试资格', async () => {
  const turn = harness();
  await turn.run([
    () => response(tool('tool_search', { query: 'ev_record' })),
    () => response(tool('ev_record', { kind: 'promise', summary: '与赵继安约定护送' })),
    () => response(content(partial)),
  ]);
  expect(turn.candidate.eventLog?.events).toHaveLength(1);
  expect(turn.state.eventLog?.events ?? []).toHaveLength(0);
  expect(turn.attempts[0]?.toolWrites).toBe(true);
  expect(turn.attempts[0]?.canRetry).toBe(false);
  expect(disk.get(KEY.saves)).toBe(turn.original);
  await turn.run([], true);
  // v1.3.110：首轮失败后自动重试一次（无工具模式，不重调写工具），所以请求数 3 → 4；手动重试入口仍是关的。
  expect(turn.requests).toHaveLength(4);
});

test('只读工具不会剥夺重试资格，重试失败不再开放入口', async () => {
  const turn = harness();
  await turn.run([() => response(tool('tool_search', { query: 'ev_query' })), () => response(tool('ev_query', {})), () => response(content(partial))]);
  expect(turn.attempts[0]?.canRetry).toBe(true);
  // v1.3.110：首轮失败后自动重试一次（attempts[1]，无工具模式），手动重试是 attempts[2]；两次重试都失败，入口关闭。
  expect(turn.attempts[1]?.canRetry).toBe(false);
  await turn.run([() => response(content(partial))], true);
  expect(turn.attempts[2]?.canRetry).toBe(false);
  await turn.run([], true);
  expect(turn.requests).toHaveLength(5);
  expect(disk.get(KEY.saves)).toBe(turn.original);
});

async function withRejectedOutput(name: string, run: () => void | Promise<void>) {
  const definition = TOOL_DEFINITIONS.find(tool => tool.name === name)!;
  const schema = definition.output_schema!;
  definition.output_schema = { ...schema, pattern: '^不匹配的回执$' };
  try { await run(); }
  finally { definition.output_schema = schema; }
}

test('九个写入工具仍声明输出契约，十六个读工具另有字符串契约', () => {
  const writeNames = ['ev_close', 'ev_record', 'ev_revise', 'inspire', 'plan_update', 'tj_delete', 'tj_upsert_entry', 'tj_upsert_ladder', 'tj_upsert_state'];
  const readNames = ['ev_conflict', 'ev_query', 'get_context_remaining', 'inspire_list', 'opening_draw', 'read_chronicle', 'read_cleanup', 'read_components', 'read_history', 'read_link', 'read_plot', 'read_skill', 'read_story', 'read_world_logic', 'tj_generate_image', 'tool_search', 'web_search'];
  const declared = TOOL_DEFINITIONS.filter(tool => tool.output_schema).map(tool => tool.name).sort();
  expect(declared).toEqual([...writeNames, ...readNames].sort());
  for (const name of writeNames) {
    const schema = TOOL_DEFINITIONS.find(tool => tool.name === name)!.output_schema!;
    expect(typeof schema.pattern).toBe('string');
    expect(schema.minLength).toBeUndefined();
  }
});

test('回执不合约时不写修行页，合约通过则落账', async () => {
  const state = newGameState();
  const args = { name: '身体', value: '62' };
  const baseline = JSON.stringify(state);
  await withRejectedOutput('tj_upsert_state', () => {
    expect(execTool(state, 'tj_upsert_state', args)).toContain('返回值不符合输出契约');
    expect(JSON.stringify(state)).toBe(baseline);
  });
  expect(execTool(state, 'tj_upsert_state', args)).toBe('已登记：身体 = 62（修行页五维已更新）');
  expect(state.stats.health).toBe(62);
});

test('修订回执不合约时保留原事件，合约通过则作废原事件并新增事实', async () => {
  const state = newGameState();
  execTool(state, 'ev_record', { kind: 'promise', summary: '与赵继安约定护送' });
  const original = state.eventLog!.events[0];
  const args = { id: original.id, action: '修订' as const, summary: '与赵继安约定送信' };
  await withRejectedOutput('ev_revise', () => {
    expect(execTool(state, 'ev_revise', args)).toContain('返回值不符合输出契约');
    expect(original.status).toBe('active');
    expect(state.eventLog?.events).toEqual([original]);
  });
  expect(execTool(state, 'ev_revise', args)).toStartWith('已修订：');
  expect(original.status).toBe('void');
  expect(state.eventLog?.events[1]).toMatchObject({ summary: args.summary, revises: original.id });
});

test('下架回执不合约时不修改既有条目', async () => {
  const state = newGameState();
  execTool(state, 'tj_upsert_ladder', { category: '人物', name: '凡品', rank: 1, color: '#9aa' });
  execTool(state, 'tj_upsert_entry', { name: '赵继安', kind: '人物', grade: '凡品', desc: '药材铺掌柜' });
  const baseline = JSON.stringify(state);
  const args = { name: '赵继安', type: '条目' };
  await withRejectedOutput('tj_delete', () => {
    expect(execTool(state, 'tj_delete', args)).toContain('返回值不符合输出契约');
    expect(JSON.stringify(state)).toBe(baseline);
  });
  expect(execTool(state, 'tj_delete', args)).toStartWith('已下架归档：');
  expect(state.tujian?.entries[args.name]?.archived).toBe(true);
});

test.each([true, false])('输出契约拒绝时模型收到原因，正文完成=%s', async complete => {
  const turn = harness();
  await withRejectedOutput('ev_record', () => turn.run([
    () => response(tool('tool_search', { query: 'ev_record' })),
    () => response(tool('ev_record', { kind: 'promise', summary: '与赵继安约定护送' })),
    () => response(complete ? success : content(partial)),
  ]));
  expect(turn.requests[2].messages.at(-1)).toMatchObject({ role: 'tool', content: expect.stringContaining('返回值不符合输出契约') });
  expect(turn.attempts[0]?.toolWrites).toBe(false);
  expect(turn.attempts[0]?.canRetry).toBe(!complete);
  expect(turn.candidate.eventLog?.events ?? []).toHaveLength(0);
  if (complete) {
    expect(turn.result).toBe('saved');
    expect(turn.state.eventLog?.events ?? []).toHaveLength(0);
  } else {
    expect(disk.get(KEY.saves)).toBe(turn.original);
  }
});

test('完整旧请求在切槽后作废，不污染新槽或原槽', async () => {
  const turn = harness();
  const previous = activeSlot()!;
  await turn.run([() => response(success)], false, () => { newSlot('另一存档'); });
  expect(turn.result).toBe('conflict');
  expect(turn.savedSignals).toBe(0);
  expect(activeSlot()?.state).toBeNull();
  expect(previous.state?.messages).toHaveLength(1);
  expect(JSON.parse(disk.get(KEY.saves)!).slots.map((slot: { state: GameState | null }) => slot.state?.messages.length ?? 0)).toEqual([1, 0]);
});

test('同槽头内容改动，即使 savedAt 没变也不覆盖', async () => {
  const turn = harness();
  await turn.run([() => response(success)], false, () => { turn.state.stats.mood = 63; });
  expect(turn.result).toBe('conflict');
  expect(turn.state.stats.mood).toBe(63);
  expect(disk.get(KEY.saves)).toBe(turn.original);
});

test('写满时完整候选也不发布，不产生保存成功信号', async () => {
  const turn = harness();
  const before = writes;
  full = true;
  await turn.run([() => response(content('写完了。\n[状] 心性 +2') + frame('[DONE]'))]);
  expect(turn.candidate.stats.mood).toBe(62);
  expect(turn.result).toBe('failed');
  expect(turn.savedSignals).toBe(0);
  expect(turn.state.stats.mood).toBe(60);
  expect(activeSlot()?.state).toBe(turn.state);
  expect(disk.get(KEY.saves)).toBe(turn.original);
  expect(writes).toBe(before);
});

test('stop 后下一个网络分片的过滤标记仍使整个回合失效', async () => {
  const turn = harness();
  const fragments = [content(partial) + finish('stop'),
    frame({ choices: [{ content_filter_results: { violence: { filtered: true } } }] }) + frame('[DONE]')];
  await turn.run([() => new Response(new ReadableStream({
    pull(controller) {
      const fragment = fragments.shift();
      if (fragment) controller.enqueue(encoder.encode(fragment));
      else controller.close();
    },
  }))]);
  expect(turn.errors[0]).toMatch(/过滤/);
  expect(turn.savedSignals).toBe(0);
  expect(disk.get(KEY.saves)).toBe(turn.original);
});

test('未配置接口不发 HTTP、不保留孤立用户消息，配置后可确认重试', async () => {
  const turn = harness();
  disk.delete(KEY.apis);
  loadApis({ url: '', key: '', model: '' });
  await turn.run([]);
  expect(turn.errors[0]).toMatch(/尚未配置接口/);
  expect(turn.requests).toHaveLength(0);
  expect(turn.candidate.messages).toHaveLength(1);
  expect(disk.get(KEY.saves)).toBe(turn.original);
  disk.delete(KEY.apis);
  loadApis({ url: 'https://api.test', key: 'key', model: 'model' });
  await turn.run([() => response(content('写完了。') + frame('[DONE]'))], true);
  expect(turn.result).toBe('saved');
  expect(turn.requests).toHaveLength(1);
  expect(turn.state.messages).toHaveLength(3);
});

test('部分终局没有重试资格；重试产生的终局也不提交', async () => {
  const turn = harness();
  await turn.run([() => response(content('大劫降临。\n[终] 此生已定'))]);
  expect(turn.attempts[0]?.canRetry).toBe(false);
  await turn.run([() => response(content(partial))]);
  await turn.run([() => response(content('大劫降临。\n[终] 此生已定') + finish('stop'))], true);
  expect(turn.errors.at(-1)).toMatch(/终局/);
  expect(turn.state.ended).toBe(false);
  expect(disk.get(KEY.saves)).toBe(turn.original);
});

test('方向计数只数非 input 的 [选] 行', () => {
  expect(countDirectionOptions('[选] 去山门 :: 找人问路 :: steady\n[选] 自由行动 :: 可填写自己的做法 :: steady :: input')).toBe(1);
  expect(countDirectionOptions('[选] 自由行动 :: 可填写自己的做法 :: steady :: input')).toBe(0);
  expect(countDirectionOptions('正文。\n[选] 甲 :: 详情 :: warm\n[选] 乙 :: 详情 :: risky')).toBe(2);
  expect(countDirectionOptions('')).toBe(0);
});

test('只有自由输入时不再自动重生成，本轮照常保存', async () => {
  // v1.3.130 决定01：取消每轮固定选项——只有自由输入的轮次不再丢弃重发，直接保存。
  const turn = harness();
  const freeOnly = content('车队继续前进，亲眷在车上清点物资。\n[选] 自由行动 :: 可填写自己的做法 :: steady :: input') + finish('stop');
  await turn.run([() => response(freeOnly)]);
  expect(turn.errors).toHaveLength(0);
  expect(turn.requests).toHaveLength(1);
  expect(turn.result).toBe('saved');
  expect(turn.savedSignals).toBe(1);
  const saved = turn.state.messages.at(-1)?.content ?? '';
  expect(countDirectionOptions(saved)).toBe(0);
  expect(saved).toContain('[选] 自由行动 :: 可填写自己的做法 :: steady :: input');
});

test('只有自由输入时不补程序兜底选项，本轮照常保存', async () => {
  // v1.3.130 决定01：不得为满足数量编造选项——程序兜底的五个通用方向已删。
  const turn = harness();
  const freeOnly = () => response(content('车队继续前进，亲眷在车上清点物资。\n[选] 自由行动 :: 可填写自己的做法 :: steady :: input') + finish('stop'));
  await turn.run([freeOnly]);
  expect(turn.errors).toHaveLength(0);
  expect(turn.requests).toHaveLength(1);
  expect(turn.result).toBe('saved');
  const saved = turn.state.messages.at(-1)?.content ?? '';
  expect(saved).toContain('[选] 自由行动 :: 可填写自己的做法 :: steady :: input');
  expect(countDirectionOptions(saved)).toBe(0);
  expect(saved).not.toContain('[选] 继续推进眼前的事');
});

test('终局不触发补选项关卡', async () => {
  const turn = harness();
  await turn.run([() => response(content('大劫降临，此生已定。\n[终] 此生已定 :: 就此落幕') + finish('stop'))]);
  expect(turn.errors).toHaveLength(0);
  expect(turn.requests).toHaveLength(1);
  expect(turn.result).toBe('saved');
});
