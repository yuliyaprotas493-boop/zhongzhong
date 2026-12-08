import { expect, spyOn, test } from 'bun:test';
import { auditDirectorTurn } from '../src/wanshi/core/directorLog';
import { Engine } from '../src/wanshi/core/engine';
import { loadApis, store } from '../src/wanshi/core/storage';
import { execTool, getTools, type ToolGuardDenial } from '../src/wanshi/core/tools';
import { DIRECTOR_LOG_KEY } from '../src/wanshi/text/storageKeys';
import { newGameState } from '../src/wanshi/types';

function readDenial(reply: string): ToolGuardDenial {
  return JSON.parse(reply.slice(reply.lastIndexOf('\n') + 1));
}

const imageConfig = { url: 'https://image.example.invalid/v1', key: 'test-placeholder', model: 'image-model', size: '800x800' };

function imageState() {
  const state = newGameState();
  execTool(state, 'tj_upsert_ladder', { category: '物品', name: '凡品', rank: 1, color: '#a9a59b' });
  execTool(state, 'tj_upsert_entry', { name: '青霜剑', kind: '法宝', grade: '凡品', desc:
    '构成：沉铁剑身嵌有青色灵石；来历：北山铸剑师在春日打制；短板：潮湿天气无法凝聚剑气' });
  return state;
}

test('过期上下文调用未配置的生图工具，在执行前否决', () => {
  const stored = spyOn(store, 'get').mockImplementation(() => JSON.stringify({ ...imageConfig, key: '' }));
  const fetchImage = spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 503 }));
  try {
    const state = imageState();
    const entry = state.tujian!.entries.青霜剑;
    expect(entry).toBeDefined();
    expect(getTools().some(tool => tool.function.name === 'tj_generate_image')).toBe(false);
    const reply = execTool(state, 'tj_generate_image', { name: '青霜剑' });
    expect(readDenial(reply)).toMatchObject({
      name: 'tj_generate_image', code: 'IMAGE_API_UNCONFIGURED', reason: expect.stringContaining('画图接口未配置'),
    });
    expect(fetchImage).not.toHaveBeenCalled();
    expect(entry.imagePrompt).toBeUndefined();
  } finally {
    fetchImage.mockRestore();
    stored.mockRestore();
  }
});

test('生图配置有效时沿用受理回执和接口调用', () => {
  const stored = spyOn(store, 'get').mockImplementation(() => JSON.stringify(imageConfig));
  const fetchImage = spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 503 }));
  try {
    const state = imageState();
    const denials: ToolGuardDenial[] = [];
    const reply = execTool(state, 'tj_generate_image', { name: '青霜剑' }, undefined, denial => denials.push(denial));
    expect(reply).toStartWith('已受理生图：青霜剑（800x800，主要模型）');
    expect(fetchImage).toHaveBeenCalledTimes(1);
    expect(state.tujian!.entries.青霜剑.imagePrompt).toBeTruthy();
    expect(denials).toEqual([]);
  } finally {
    fetchImage.mockRestore();
    stored.mockRestore();
  }
});

test.each([true, false])('工具否决进入 018 审计并发回模型（正文完成：%s）', async complete => {
  loadApis({ url: 'https://chat.example.invalid/v1', key: 'test-placeholder', model: 'chat-model' });
  // 画图接口先配好（第 0 圈能搜出 tj_generate_image、第 1 圈请求能带上它），
  // 在第 1 圈的工具执行前停用——验执行时守卫仍查最新配置，不只信开圈时的可用性。
  let imageKey = 'test-placeholder';
  const stored = spyOn(store, 'get').mockImplementation(() => JSON.stringify({ ...imageConfig, key: imageKey }));
  const calls = [
    { id: 'image', function: { name: 'tj_generate_image', arguments: '{"name":"青霜剑"}' } },
    { id: 'invalid', function: { name: 'ev_revise', arguments: '{' } },
    { id: 'missing', function: { name: 'ev_close', arguments: '{}' } },
    { id: 'unknown', function: { name: 'toString', arguments: '{}' } },
  ];
  // Stage 2 第一批：按需工具须先搜后调——第 0 圈先搜出三个按需工具（生图/关闭/修订），
  // 它们下一圈才进清单；第 1 圈再调它们，守卫否决才能走到审计。直接调会被本圈清单拦住。
  const rounds = [
    { finish_reason: 'tool_calls', delta: { tool_calls: [{ id: 'search', index: 0, function: { name: 'tool_search', arguments: '{"query":"生图 ev_close ev_revise"}' } }] } },
    { finish_reason: 'tool_calls', delta: { tool_calls: calls.map((call, index) => ({ ...call, index })) } },
    { finish_reason: complete ? 'stop' : 'length', delta: { content: '山门开了，石阶上覆着薄霜。' } },
    // v1.3.110：首轮没出有效正文（length 截断）时自动重试一次（无工具模式），重试出正文。
    { finish_reason: 'stop', delta: { content: '山门开了，石阶上覆着薄霜。' } },
  ];
  const requests: { messages: { role: string; content: string; tool_call_id?: string }[] }[] = [];
  const fetchChat = spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)));
    const choice = rounds.shift();
    if (!choice) throw new Error('Unexpected request');
    if (requests.length === 2) imageKey = ''; // 第 1 圈请求已发出（清单已定），执行前停用画图接口
    return new Response(`data: ${JSON.stringify({ choices: [choice] })}\n\ndata: [DONE]\n\n`);
  });
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
  const idle = () => {};
  const completed: boolean[] = [];
  const engine = new Engine({
    onDelta: idle, onThinkToken: idle, onStatus: idle, onThinking: idle, onClearThinking: idle,
    onPhase: idle, onError: idle, onNotice: idle,
    onDone(raw, didComplete, _index, _noteSaved, attempt, audit) {
      completed.push(didComplete);
      auditDirectorTurn({ turnId: attempt!.attemptId, raw, blocks: null, audit }, storage);
    },
  });
  const state = imageState();
  state.phase = 'life';
  try {
    await engine.send(state, '入山');
  } finally {
    fetchChat.mockRestore();
    stored.mockRestore();
  }
  // v1.3.110：complete=false 时首轮 length 截断没出正文，自动重试一次出正文，completed 多一次 true；complete=true 时首轮就出正文，不重试。
  expect(completed).toEqual(complete ? [true] : [false, true]);
  expect(requests).toHaveLength(complete ? 3 : 4);
  // 第 2 圈请求里同时有第 0 圈的搜索回执和第 1 圈的 4 条调用回执；只验 4 条调用的否决。
  const replies = requests[2].messages.filter(message => message.role === 'tool' && calls.some(call => call.id === message.tool_call_id));
  expect(replies.map(reply => reply.tool_call_id)).toEqual(calls.map(call => call.id));
  const denials = replies.map(reply => readDenial(reply.content));
  expect(denials).toMatchObject([
    { name: 'tj_generate_image', code: 'IMAGE_API_UNCONFIGURED' },
    { name: 'ev_revise', code: 'INVALID_ARGS' },
    { name: 'ev_close', code: 'INVALID_ARGS' },
    { name: 'toString', code: 'UNKNOWN_TOOL' },
  ]);
  expect(JSON.parse(storage.getItem(DIRECTOR_LOG_KEY)!)[0].toolDenials).toEqual(denials);
});
