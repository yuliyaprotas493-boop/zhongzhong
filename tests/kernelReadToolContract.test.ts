// v1.3.87：读工具输出契约。无 writes 的工具必须声明 outputSchema；
// 真处理函数回执通过且与原来一致；投影改写后非字符串 / 空串 / pattern 不符报违规清单。
import { expect, test } from 'bun:test';
import { execTool, runToolBody, TOOL_DEFINITIONS } from '../src/wanshi/core/tools';
import { GAME_TOOL_REGISTRATIONS, toolRegistry, type ToolRegistration } from '../src/wanshi/core/kernel/toolRegistry';
import { saveApiProfile } from '../src/wanshi/core/storage';
import { PLOT_SECTIONS, COMPONENT_SECTIONS, WORLD_LOGIC_SECTIONS } from '../src/wanshi/core/prompt';
import { STORY_SECTIONS } from '../src/wanshi/text/storySections';
import { newGameState } from '../src/wanshi/types';

const mem = new Map<string, string>();
const ls = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  removeItem: (k: string) => { mem.delete(String(k)); },
};
(globalThis as unknown as Record<string, unknown>).localStorage = ls;
(globalThis as unknown as Record<string, unknown>).window = { localStorage: ls };

saveApiProfile({ name: '测试接口', url: 'https://api.test', key: 'k', model: 'm' });
saveApiProfile({ name: '图接口', url: 'https://api.siliconflow.cn/v1', key: 'k', model: 'm', size: '800x800' }, null, true);

const READ_TOOLS = [
  'read_story', 'read_plot', 'read_components', 'read_world_logic', 'read_chronicle', 'read_history', 'read_cleanup',
  'ev_query', 'opening_draw', 'inspire_list', 'ev_conflict', 'tj_generate_image', 'web_search', 'read_link', 'tool_search', 'read_skill',
  'get_context_remaining',
] as const;

const ARGS: Record<string, Record<string, unknown>> = {
  read_story: { section: STORY_SECTIONS[0] },
  read_plot: { section: PLOT_SECTIONS[0] },
  read_components: { section: COMPONENT_SECTIONS[0] },
  read_world_logic: { section: WORLD_LOGIC_SECTIONS[0] },
  read_chronicle: { book: '不存在的册' },
  read_history: { round: 1 },
  read_cleanup: { category: '账实核对' },
  ev_query: {},
  opening_draw: {},
  inspire_list: {},
  ev_conflict: {},
  tj_generate_image: { name: '没有这个条目' },
  web_search: { query: '李白是哪朝人' },
  read_link: { url: 'https://example.com' },
  tool_search: { query: 'ev_query' },
  read_skill: { name: '写打斗' },
  get_context_remaining: {},
};

function direct(state: ReturnType<typeof newGameState>, name: string, args: Record<string, unknown>): string {
  const reg = toolRegistry.get(name)!;
  const out = reg.handler(state, args, { name });
  if (typeof out !== 'string' || !out) throw new Error(name + ' 真处理函数没回非空字符串');
  return out;
}

test('没有 writes 的注册必须声明 outputSchema', () => {
  const readers = GAME_TOOL_REGISTRATIONS.filter(reg => !reg.writes);
  expect(readers.map(reg => reg.name)).toEqual([...READ_TOOLS]);
  for (const reg of readers) {
    expect(reg.outputSchema?.type).toBe('string');
    expect(reg.outputSchema?.minLength).toBe(1);
  }
  const search = readers.find(reg => reg.name === 'tool_search')!;
  expect(search.outputSchema?.pattern).toBe('^\\[[\\s\\S]*\\]$');
  for (const reg of readers) {
    if (reg.name !== 'tool_search') expect(reg.outputSchema?.pattern).toBeUndefined();
  }
});

test('格式对的返回通过，回执与真处理函数一致', () => {
  const random = Math.random;
  Math.random = () => 0;
  // 开局抽牌读写 window.localStorage 里的最近 5 张：全量跑时别的测试文件会换掉
  // 全局 localStorage，mem.delete 只清得到本文件的 mock；每次抽之前先把全局指回本文件。
  const resetDraw = () => {
    (globalThis as unknown as Record<string, unknown>).localStorage = ls;
    (globalThis as unknown as Record<string, unknown>).window = { localStorage: ls };
    mem.delete('wanshi_opening_last_card');
  };
  try {
  for (const name of READ_TOOLS) {
    const args = ARGS[name]!;
    resetDraw();
    const probe = newGameState();
    const expected = direct(probe, name, args);
    resetDraw();
    const st = newGameState();
    const out = runToolBody(st, name, args);
    expect(out.invalidOutput).toBe(false);
    expect(out.receipt).toBe(expected);
    resetDraw();
    expect(execTool(newGameState(), name, args)).toBe(expected);
  }
  const search = direct(newGameState(), 'tool_search', { query: 'ev_query' });
  expect(search.startsWith('[')).toBe(true);
  expect(search.endsWith(']')).toBe(true);
  } finally {
    Math.random = random;
    mem.delete('wanshi_opening_last_card');
  }
});

function withSchema(name: string, schema: NonNullable<ToolRegistration['outputSchema']>, run: () => void) {
  const definition = TOOL_DEFINITIONS.find(d => d.name === name)!;
  const previous = definition.output_schema;
  definition.output_schema = schema;
  try { run(); }
  finally { definition.output_schema = previous; }
}

test('非字符串、空串、pattern 不符报违规清单，脏数据不进回执', () => {
  const dirty = '脏数据不该进模型';
  const reg = toolRegistry.get('read_story')!;
  const original = reg.handler;
  const cases: { schema: NonNullable<ToolRegistration['outputSchema']>; value: unknown; phrase: string }[] = [
    { schema: { type: 'string', minLength: 1 }, value: 12, phrase: '返回值不是字符串（实际类型：number）' },
    { schema: { type: 'string', minLength: 1 }, value: '', phrase: '返回值为空（要求至少 1 字）' },
    { schema: { type: 'string', minLength: 1, pattern: '^\\[[\\s\\S]*\\]$' }, value: dirty, phrase: '返回值不符合声明的格式' },
  ];
  for (const item of cases) {
    (reg as { handler: ToolRegistration['handler'] }).handler = () => item.value as string;
    try {
      withSchema('read_story', item.schema, () => {
        const out = runToolBody(newGameState(), 'read_story', { section: STORY_SECTIONS[0] });
        expect(out.invalidOutput).toBe(true);
        expect(out.receipt).toBe(`工具执行失败：返回值不符合输出契约（read_story）：${item.phrase}`);
        expect(out.receipt).not.toContain(dirty);
        expect(String(item.value) === '' || !out.receipt.includes(String(item.value))).toBe(true);
      });
    } finally {
      (reg as { handler: ToolRegistration['handler'] }).handler = original;
    }
  }
});
