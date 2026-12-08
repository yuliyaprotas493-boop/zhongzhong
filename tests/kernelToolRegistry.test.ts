// 批 A：工具注册表——三档曝光、步前冻结、作用域分层、schema 白名单投影。
// 验收：direct 与 deferred 都须加载后才进请求（唯独 tool_search 常驻）、hidden 模型看不到也调不到但 dispatch 表里有它；
// 步中新增的工具下一圈进请求，当圈直接调也能执行（v1.3.68 自动加载）；restrict 取交集、空过滤器与未知名报错；
// schema 只发 name / description / parameters；保留名不可注册。
import { expect, test} from 'bun:test';
import {
ToolRegistry, toolRegistry, GAME_TOOL_REGISTRATIONS, toLegacyDefinition, createToolsJson,
type ToolRegistration,
} from '../src/wanshi/core/kernel/toolRegistry';
import { getTurnTools, searchTools} from '../src/wanshi/core/tools';
import { saveApiProfile} from '../src/wanshi/core/storage';

/* —— localStorage 内存 mock（须在任何存储调用前就位） —— */
const mem = new Map<string, string>();
const ls = {
getItem: (k: string) => (mem.has(k)? (mem.get(k) as string): null),
setItem: (k: string, v: string) => { mem.set(String(k), String(v));},
removeItem: (k: string) => { mem.delete(String(k));},
};
(globalThis as unknown as Record<string, unknown>).localStorage = ls;
(globalThis as unknown as Record<string, unknown>).window = { localStorage: ls};

saveApiProfile({ name: '测试接口', url: 'https://api.test', key: 'k', model: 'm'});
saveApiProfile({ name: '图接口', url: 'https://api.siliconflow.cn/v1', key: 'k', model: 'm'}, null, true);

function freshGameRegistry(): ToolRegistry {
const registry = new ToolRegistry();
for (const reg of GAME_TOOL_REGISTRATIONS) registry.register(reg);
return registry;
}

function stubRegistration(overrides: Partial<ToolRegistration> & { name: string}): ToolRegistration {
return {
spec: { description: '测试工具', parameters: { type: 'object', properties: {}, required: []}},
exposure: 'direct',
handler: () => 'stub-ok',
phases: ['character', 'life'],
...overrides,
};
}

test('direct 须搜后加载：没搜过不在本圈清单里，只有 tool_search 永远常驻', () => {
  const { names } = getTurnTools(new Set(), 'xianxia', 'life');
  expect(names.has('tool_search')).toBe(true);
  expect(names.has('ev_query')).toBe(false);
  expect(names.has('ev_record')).toBe(false);
  // 搜到后下一圈才进清单
  const after = getTurnTools(new Set(['ev_query', 'ev_record']), 'xianxia', 'life').names;
  expect(after.has('ev_query')).toBe(true);
  expect(after.has('ev_record')).toBe(true);
});

test('deferred 搜后加载：没搜过不在清单里，搜过下一圈才进', () => {
const loaded = new Set<string>();
expect(getTurnTools(loaded, 'xianxia', 'life').names.has('ev_close')).toBe(false);
const found = searchTools('ev_close', loaded, 'xianxia', 'life');
expect(found).toContain('ev_close');
expect(loaded.has('ev_close')).toBe(true);
// 同一 loaded 集合、下一圈 resolve 才进清单（搜完本圈的快照里还没有它）
expect(getTurnTools(loaded, 'xianxia', 'life').names.has('ev_close')).toBe(true);
});

test('hidden：模型看不到、冻结集里调不到，但 dispatch 表里有它', () => {
const registry = freshGameRegistry();
registry.register(stubRegistration({ name: 'hidden_recalc', exposure: 'hidden', handler: () => 'hidden-ok'}));
const toolSet = registry.resolve({ phase: 'life', loadedNames: new Set()});
expect(toolSet.names.has('hidden_recalc')).toBe(false);
expect(toolSet.executable('hidden_recalc')).toBeUndefined();
expect(JSON.stringify(registry.schemas(undefined, toolSet))).not.toContain('hidden_recalc');
// dispatch 表按名能查到，处理函数本身能跑（只给内部用，不给模型）
const reg = registry.get('hidden_recalc');
expect(reg).toBeDefined();
expect(reg!.handler({} as never, {}, { name: 'hidden_recalc'})).toBe('hidden-ok');
});

test('步前冻结：步中新增的工具本步查不到，下一圈重新 resolve 才进', () => {
const registry = freshGameRegistry();
const loaded = new Set<string>();
const frozen = registry.resolve({ phase: 'life', loadedNames: loaded});
expect(frozen.executable('ev_close')).toBeUndefined();
// 模拟步中 tool_search 把 ev_close 加进 loadedNames
loaded.add('ev_close');
expect(frozen.executable('ev_close')).toBeUndefined();
expect(frozen.names.has('ev_close')).toBe(false);
// 下一圈重新 resolve 才生效
const next = registry.resolve({ phase: 'life', loadedNames: loaded});
expect(next.executable('ev_close')).toBeDefined();
// dispose 后 view 为空、查不到
next.dispose();
expect(next.executable('ev_close')).toBeUndefined();
expect(next.view().size).toBe(0);
});

test('restrict 取交集：allow 再 deny，视图只剩交集', () => {
const registry = new ToolRegistry();
registry.register(stubRegistration({ name: 'a'}));
registry.register(stubRegistration({ name: 'b'}));
registry.register(stubRegistration({ name: 'c'}));
registry.restrict({ allow: ['a', 'b']}, 'wuxia');
registry.restrict({ deny: ['b']}, 'wuxia');
const view = registry.view('wuxia');
expect([...view.keys()].sort()).toEqual(['a']);
// 全局层不受作用域限制影响
expect([...registry.view().keys()].sort()).toEqual(['a', 'b', 'c']);
});

test('restrict 空过滤器与未知名直接报错', () => {
const registry = new ToolRegistry();
registry.register(stubRegistration({ name: 'a'}));
expect(() => registry.restrict({}, 'wuxia')).toThrow();
expect(() => registry.restrict({ allow: []}, 'wuxia')).toThrow();
expect(() => registry.restrict({ deny: []}, 'wuxia')).toThrow();
expect(() => registry.restrict({ allow: ['not-a-tool']}, 'wuxia')).toThrow();
});

test('保留名不可注册', () => {
const registry = new ToolRegistry();
expect(() => registry.register(stubRegistration({ name: 'run_code'}))).toThrow();
});

test('schema 白名单投影：只发 name / description / parameters', () => {
const registry = new ToolRegistry();
const reg = stubRegistration({
name: 'with_extras',
outputSchema: { type: 'string', pattern: '^ok$'},
writes: 'events',
timeoutMs: 5000,
});
registry.register(reg);
const toolSet = registry.resolve({ phase: 'life', loadedNames: new Set(['with_extras'])});
const schemas = registry.schemas(undefined, toolSet);
expect(schemas).toHaveLength(1);
const json = JSON.stringify(schemas);
expect(json).not.toContain('timeoutMs');
expect(json).not.toContain('outputSchema');
expect(json).not.toContain('writes');
expect(json).not.toContain('handler');
// 投影与旧 createToolsJson 对同一批定义的结果一致
expect(schemas).toEqual(createToolsJson([toLegacyDefinition(reg)]));
});

test('when 步时条件：false 永不进清单，true 才进', () => {
const registry = new ToolRegistry();
registry.register(stubRegistration({ name: 'gated_off', when: () => false}));
registry.register(stubRegistration({ name: 'gated_on', when: () => true}));
const toolSet = registry.resolve({ phase: 'life', loadedNames: new Set(['gated_off', 'gated_on'])});
expect(toolSet.names.has('gated_off')).toBe(false);
expect(toolSet.names.has('gated_on')).toBe(true);
});

test('题材作用域：非修仙局只见 genreTools，两处影子定义是题材适配版', () => {
const wuxia = toolRegistry.view('wuxia');
expect(wuxia.size).toBe(19);
expect(wuxia.has('read_skill')).toBe(true);
expect(wuxia.has('plan_update')).toBe(true);
expect(wuxia.has('read_story')).toBe(false);
expect(wuxia.has('read_plot')).toBe(false);
expect(wuxia.has('opening_draw')).toBe(false);
expect(wuxia.has('tj_generate_image')).toBe(false);
expect(wuxia.get('read_components')!.spec.description).toBe(
'【按需查阅】读取《导演合同参考手册》（v2.0.1 全文，导演合同的完整参考版）。写到哪条规矩拿不准时查阅，结果随本次正文生成的工具回执提供。',
);
expect(wuxia.get('read_world_logic')!.spec.description).toBe('查阅本局题材的世界规则、人物所知和时间代价。');
expect(toolRegistry.view('xianxia').size).toBe(23);
expect(toolRegistry.view().size).toBe(23);
});
