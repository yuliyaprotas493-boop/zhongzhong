import { expect, spyOn, test } from 'bun:test';
import { Engine } from '../src/wanshi/core/engine';
import { loadApis } from '../src/wanshi/core/storage';
import { getTools } from '../src/wanshi/core/tools';
import { OPENING_CARDS } from '../src/wanshi/text/openingPool';
import { newGameState, type GameState } from '../src/wanshi/types';

const call = (id: string, name: string, args: object = {}) => ({
  id, function: { name, arguments: JSON.stringify(args) },
});
const search = (id: string, query = 'ev_conflict') => call(id, 'tool_search', { query });
const batch = (...calls: ReturnType<typeof call>[]) => ({
  finish_reason: 'tool_calls', delta: { tool_calls: calls.map((item, index) => ({ ...item, index })) },
});
const prose = { finish_reason: 'stop', delta: { content: '山门开了，门后的石阶向云中延伸。' } };

// sends：每轮（一次 send）一组接口回复。检索/直接调过的按需工具，后续请求可见，下一轮也不用重搜（v1.3.68）。
async function run(state: GameState, sends: (ReturnType<typeof batch> | typeof prose)[][]) {
  loadApis({ url: 'https://example.invalid', key: 'test-key', model: 'test-model' });
  const requests: {
    tools: ReturnType<typeof getTools>;
    messages: { role: string; content: string; tool_call_id?: string }[];
    draws: string[];
  }[] = [];
  const flat = sends.flat();
  const mockedFetch = spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    requests.push({ ...JSON.parse(String(init?.body)), draws: [...(state.openingDraws ?? [])] });
    const choice = flat.shift();
    if (!choice) throw new Error('unexpected HTTP request');
    return new Response(`data: ${JSON.stringify({ choices: [choice] })}\n\ndata: [DONE]\n\n`);
  });
  const idle = () => {};
  const errors: string[] = [];
  const completed: boolean[] = [];
  const engine = new Engine({
    onDelta: idle, onThinkToken: idle, onStatus: idle, onThinking: idle, onClearThinking: idle,
    onPhase: idle, onError: error => errors.push(error), onNotice: idle,
    onDone(_raw, complete) { completed.push(complete); },
  });
  try {
    for (const [i] of sends.entries()) await engine.send(state, i ? '继续' : '开始');
  } finally {
    mockedFetch.mockRestore();
  }
  expect(errors).toEqual([]);
  expect(completed).toEqual(sends.map(() => true));
  expect(flat).toHaveLength(0);
  return requests;
}

test('检索后按需工具在同轮后续请求中声明，模型下一请求就能调', async () => {
  const state = newGameState();
  state.phase = 'life';
  const requests = await run(state, [[
    batch(search('first_search')),
    batch(call('use', 'ev_conflict')),
    prose,
  ]]);
  expect(requests).toHaveLength(3);
  expect(requests[0].tools.map(tool => tool.function.name)).not.toContain('ev_conflict');
  expect(requests[1].tools.map(tool => tool.function.name)).toContain('ev_conflict');
  expect(requests[2].messages.find(message => message.tool_call_id === 'use')?.content).toContain('事实冲突核查');
});

test('下一轮按需工具集不重建，调过一次的工具一直可用', async () => {
  const state = newGameState();
  state.phase = 'life';
  const requests = await run(state, [
    [batch(search('first_search')), batch(call('use', 'ev_conflict')), prose],
    [batch(call('stale', 'ev_conflict')), prose],
  ]);
  expect(requests).toHaveLength(5);
  expect(requests[1].tools.map(tool => tool.function.name)).toContain('ev_conflict');
  // 第二轮首个请求仍声明 ev_conflict：上一轮调过，不用重搜。
  expect(requests[3].tools.map(tool => tool.function.name)).toContain('ev_conflict');
  // 第二轮直接调也能执行（回执是核查结果，不是拒绝）。
  expect(requests[4].messages.find(message => message.tool_call_id === 'stale')?.content).toContain('事实冲突核查');
});

test('同一轮重复检索只加载一次', async () => {
  const state = newGameState();
  state.phase = 'life';
  const requests = await run(state, [[
    batch(search('first'), search('duplicate', '事实冲突核查')),
    batch(call('use', 'ev_conflict')),
    prose,
  ]]);
  const firstReplies = requests[1].messages.filter(message => message.role === 'tool');
  expect(JSON.parse(firstReplies[0].content).map((tool: ReturnType<typeof getTools>[number]) => tool.function.name)).toEqual(['ev_conflict']);
  expect(JSON.parse(firstReplies[1].content)).toEqual([]);
  expect(requests[1].tools.map(tool => tool.function.name).filter(name => name === 'ev_conflict')).toHaveLength(1);
  expect(requests[2].messages.find(message => message.tool_call_id === 'use')?.content).toContain('事实冲突核查');
});

test('创角首次请求前已首抽，后续工具轮不会重复首抽', async () => {
  const state = newGameState();
  const requests = await run(state, [[batch(search('character_search')), prose]]);
  expect(requests[0].draws).toHaveLength(1);
  expect(requests[1].draws).toEqual(requests[0].draws);
  expect(state.openingDraws).toEqual(requests[0].draws);
  const card = OPENING_CARDS.find(candidate => candidate.name === requests[0].draws[0]);
  expect(card).toBeDefined();
  expect(requests[0].messages[0].content).toContain(card!.text);
});
