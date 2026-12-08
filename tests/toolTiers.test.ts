import { expect, spyOn, test } from 'bun:test';
import { Engine } from '../src/wanshi/core/engine';
import { loadApis } from '../src/wanshi/core/storage';
import { createToolsJson, execTool, getTools, TOOL_DEFINITIONS, type ToolDefinition } from '../src/wanshi/core/tools';
import { newGameState } from '../src/wanshi/types';

const names = (tools: ReturnType<typeof getTools>) => tools.map(tool => tool.function.name);

test('新增定义行由同一个转换函数生成接口工具', () => {
  const definition: ToolDefinition = {
    name: 'test_lookup', description: '测试查询',
    input_schema: { type: 'object', properties: { term: { type: 'string' } } },
    output_schema: { type: 'string' }, defer_loading: false,
  };
  const suite = createToolsJson([...TOOL_DEFINITIONS, definition]);
  expect(suite).toHaveLength(TOOL_DEFINITIONS.length + 1);
  expect(suite.at(-1)).toEqual({ type: 'function', function: {
    name: definition.name, description: definition.description, parameters: definition.input_schema,
  } });
});

test.each([
  [' READ_CHRONICLE ', ['read_chronicle']],
  ['分页读取', ['read_cleanup']],
  ['找不到的工具', []],
  ['  ', []],
  ['事实冲突核查', ['ev_conflict']],
  ['ev_conflict', ['ev_conflict']],
  // v1.3.14 中等档：opening_draw 改按需后，其描述里提到的 ev_record 也会命中它
  // v1.3.65：direct 工具也能搜，按名命中自己（注册表顺序在前的是 opening_draw）
  ['ev_record', ['opening_draw', 'ev_record']],
  // v1.3.17 O1：分词匹配 + 梯子描述开头对齐“立梯子”叫法
  ['立梯子', ['tj_upsert_ladder']],
  // v1.3.65：tj_upsert_entry 的描述里也有“品级/档位”，direct 工具可搜后也命中
  ['立梯子 品级 档位', ['tj_upsert_ladder', 'tj_upsert_entry']],
  ['立档', ['tj_upsert_ladder', 'tj_upsert_entry']],
  // v1.3.65：ev_query 的描述里有“事件”，direct 工具可搜后也命中
  ['作废 事件', ['ev_query', 'ev_close', 'ev_revise']],
  ['梯', ['tj_upsert_ladder']],
])('tool_search 检索 %j', (query, expected) => {
  const loaded = new Set<string>();
  const result = JSON.parse(execTool(newGameState(), 'tool_search', { query }, loaded));
  expect(names(result)).toEqual(expected);
  expect([...loaded]).toEqual(expected);
  expect(result).toEqual(createToolsJson(TOOL_DEFINITIONS.filter(tool => expected.includes(tool.name))));
});

test('按需工具未检索时不曝光，检索后才曝光；内部执行不受可见性影响', () => {
  expect(names(getTools(new Set()))).not.toContain('ev_conflict');
  expect(names(getTools(new Set(['ev_conflict'])))).toContain('ev_conflict');
  expect(execTool(newGameState(), 'ev_conflict', {})).toContain('事实冲突核查');
});

test('同回合后续请求加载检索结果一次，下一个回合仍保留已加载的工具', async () => {
  loadApis({ url: 'https://example.invalid', key: 'test-key', model: 'test-model' });
  const requests: { tools: ReturnType<typeof getTools>; messages: { role: string; content: string }[] }[] = [];
  const search = (id: string, query: string) => ({ finish_reason: 'tool_calls', delta: { tool_calls: [{
    index: 0, id, function: { name: 'tool_search', arguments: JSON.stringify({ query }) },
  }] } });
  const prose = { finish_reason: 'stop', delta: { content: '山门开了，门后的石阶向云中延伸。' } };
  const responses = [search('search_first', 'read_chronicle'), search('search_second', '读取剧情卷宗'), prose, prose];
  const mockedFetch = spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)));
    const choice = responses.shift();
    if (!choice) throw new Error('unexpected HTTP request');
    return new Response(`data: ${JSON.stringify({ choices: [choice] })}\n\ndata: [DONE]\n\n`);
  });
  const idle = () => {};
  const completed: boolean[] = [];
  const engine = new Engine({
    onDelta: idle, onThinkToken: idle, onStatus: idle, onThinking: idle, onClearThinking: idle,
    onPhase: idle, onError: idle, onNotice: idle,
    onDone(_raw, complete) { completed.push(complete); },
  });
  const state = newGameState();
  state.phase = 'life';
  try {
    await engine.send(state, '入山');
    await engine.send(state, '上石阶');
  } finally {
    mockedFetch.mockRestore();
  }
  expect(completed).toEqual([true, true]);
  expect(requests).toHaveLength(4);
  // v1.3.65：direct 工具不再默认进请求，只剩搜的入口 tool_search；搜到的才进下一圈。
  // v1.3.130 决定04：读工具只读、无副作用，首轮即预加载——第 0 圈已有 tool_search + 5 个读工具；
  // 第 1 圈搜到 read_chronicle 后进清单；同轮第 2 圈仍在；下一轮仍保留（v1.3.68：调过一次一直可用，不用重搜）。
  const READ_TOOLS = ['read_components', 'read_plot', 'read_skill', 'read_story', 'read_world_logic'];
  expect(names(requests[0].tools).sort()).toEqual([...READ_TOOLS, 'tool_search']);
  expect(names(requests[1].tools).sort()).toEqual(['read_chronicle', ...READ_TOOLS, 'tool_search']);
  expect(names(requests[2].tools).sort()).toEqual(['read_chronicle', ...READ_TOOLS, 'tool_search']);
  expect(names(requests[3].tools).sort()).toEqual(['read_chronicle', ...READ_TOOLS, 'tool_search']);
  for (const request of requests) {
    expect(names(request.tools)).not.toContain('ev_query');
    expect(names(request.tools)).not.toContain('ev_record');
    expect(names(request.tools)).not.toContain('ev_conflict');
    expect(names(request.tools)).not.toContain('read_cleanup');
  }
  expect(requests.map(request => names(request.tools).filter(name => name === 'read_chronicle').length)).toEqual([0, 1, 1, 1]);
  expect(requests[1].messages.at(-1)).toMatchObject({ role: 'tool', content: JSON.stringify(
    requests[1].tools.filter(tool => tool.function.name === 'read_chronicle'),
  ) });
});
