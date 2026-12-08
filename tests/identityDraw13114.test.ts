// v1.3.114：身份随机抽 + 剪掉没用的身份（绽 2026-12-05 19:10）。
// 身份不再让玩家选，改成程序随机抽（identityDraw，照底牌首抽的机制）；
// 按「能不能推动本类型剧情」逐题材剪池子；底牌池 4 张平凡出身牌逐张判。
import { expect, test } from 'bun:test';
import { Engine } from '../src/wanshi/core/engine';
import { identityDraw } from '../src/wanshi/core/tools';
import { buildMemoryContext } from '../src/wanshi/core/prompt';
import { saveApiProfile } from '../src/wanshi/core/storage';
import { OPENING_CARDS } from '../src/wanshi/text/openingPool';
import { IDENTITY_POOLS, getIdentityPool } from '../src/wanshi/text/identityPools';
import { GENRES, findGenre, getGenre } from '../src/wanshi/text/genres';
import { creationRequest } from '../src/wanshi/text/genreHost';
import { CREATION_RULES } from '../src/wanshi/text/creationRules';
import { APP_VERSION } from '../src/wanshi/text/versionNotes';
import { newGameState } from '../src/wanshi/types';

// 本文件自己管 window.localStorage 模拟（照 openingDraw.test.ts 的做法）。
const mem = new Map<string, string>();
(globalThis as unknown as Record<string, unknown>).window = {
  localStorage: {
    getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
    setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  },
};

const fresh = (genreId: string) => {
  const st = newGameState(genreId);
  return st;
};

// 1. 版本号是 1.3.121
test('版本号是 1.3.121（APP_VERSION）', () => {
  expect(APP_VERSION).toBe('1.3.132');
});

// 2. 池子：17 个有身份字段的题材，每个池子的字段名与剪完的选项
// （v1.3.117 玩法从题材里剥离，快穿与时间循环的池子跟着题材一起撤了；后宫也是玩法，入宫身份跟着玩法走）
test('身份池：17 个题材，字段名与剪完的选项', () => {
  expect(Object.keys(IDENTITY_POOLS).sort()).toEqual([
    'business', 'campus', 'criminal-investigation', 'east-city-abilities', 'east-rule-horror',
    'entertainment', 'espionage', 'esports', 'forensics', 'historical-romance',
    'history-farming', 'online-game', 'post-apocalyptic-rebuilding', 'social-mystery',
    'treasure-expedition', 'wuxia', 'xianxia',
  ]);
  // 仙侠：坊市人家已剪（凡人市井身份，跟修仙剧情接不上）；凡俗入道留着。
  expect(IDENTITY_POOLS.xianxia).toEqual({ field: '出身', options: ['宗门嫡传', '世家旁系', '散修', '凡俗入道'] });
  expect(IDENTITY_POOLS.wuxia).toEqual({ field: '出身', options: ['门派', '世家', '散人', '镖局'] });
  expect(IDENTITY_POOLS['historical-romance']).toEqual({ field: '家户身份', options: ['嫡', '庶', '旁支', '外来'] });
  expect(IDENTITY_POOLS['history-farming']).toEqual({ field: '出身', options: ['本村', '外来', '逃荒'] });
  expect(IDENTITY_POOLS['post-apocalyptic-rebuilding']).toEqual({ field: '聚落身份', options: ['管理', '工匠', '农户', '外来'] });
  expect(IDENTITY_POOLS['treasure-expedition']).toEqual({ field: '考察身份', options: ['领队', '学者', '向导', '赞助'] });
  expect(IDENTITY_POOLS['online-game']).toEqual({ field: '公会身份', options: ['会长', '保管员', '会员', '散人'] });
  expect(IDENTITY_POOLS['social-mystery']).toEqual({ field: '调查身份', options: ['记者', '警察', '律师', '普通人'] });
  expect(IDENTITY_POOLS.espionage).toEqual({ field: '战时职务', options: ['情报员', '电台员', '联络员', '掩护'] });
  expect(IDENTITY_POOLS.entertainment).toEqual({ field: '演艺岗位', options: ['演员', '歌手', '主持', '练习生'] });
  expect(IDENTITY_POOLS.campus).toEqual({ field: '校园职务', options: ['班委', '社团', '课代表', '普通'] });
  expect(IDENTITY_POOLS.esports).toEqual({ field: '赛场职责', options: ['队长', '选手', '分析师', '替补'] });
  expect(IDENTITY_POOLS['criminal-investigation']).toEqual({ field: '办案分工', options: ['刑侦', '技侦', '法医', '内勤'] });
  expect(IDENTITY_POOLS.forensics).toEqual({ field: '鉴定岗位', options: ['法医', '助手', '技术员'] });
  expect(IDENTITY_POOLS.business).toEqual({ field: '创始分工', options: ['技术', '市场', '运营', '财务'] });
  expect(IDENTITY_POOLS['east-city-abilities']).toEqual({ field: '物业门禁', options: ['业主', '租客', '访客'] });
  expect(IDENTITY_POOLS['east-rule-horror']).toEqual({ field: '门禁点名', options: ['值班', '访客', '留宿'] });
});

// 3. 没有身份字段的 14 个题材不抽身份（v1.3.117 玩法从题材里剥离，无限流/穿越/重生/系统四个题材撤了）
test('没有身份字段的 14 个题材不抽身份', () => {
  const noIdentity = Object.values(GENRES).filter((g) => !getIdentityPool(g.id)).map((g) => g.id).sort();
  expect(noIdentity).toEqual([
    'apocalypse-survival', 'east-folklore', 'east-haunted-tales', 'east-myth', 'history-commerce',
    'history-court-drama', 'history-court-politics', 'history-household-drama', 'history-imagined-dynasty',
    'history-military', 'marriage', 'modern-romance', 'psychological-mystery', 'youth-romance',
  ]);
  expect(noIdentity.length).toBe(14);
});

// 4. fields 里已经没有身份字段（19 个题材），创角请求也不列身份
test('创角 fields 里没有身份字段，创角请求也不列身份', () => {
  expect(getGenre('xianxia').fields).toEqual(['灵根', '天赋', '姓名', '性别', '年龄', '容貌特征']);
  expect(getGenre('wuxia').fields).toEqual(['已有身手', '姓名', '性别', '年龄', '容貌特征']);
  // v1.3.117 后宫是玩法：入宫身份是玩法的身份字段，不在任何世界的 fields 里
  expect(findGenre('palace')).toBeUndefined();
  for (const genre of Object.values(GENRES)) {
    expect(genre.fields).not.toContain('入宫身份');
  }
  expect(getGenre('historical-romance').fields).toEqual(['姓名', '往来名目', '性别']);
  for (const genre of Object.values(GENRES)) {
    const pool = getIdentityPool(genre.id);
    if (!pool) continue;
    expect(genre.fields).not.toContain(pool.field);
    expect(creationRequest(genre.id)).not.toContain(pool.field);
  }
});

// 5. 机制：创角阶段抽一次，抽到的值写进 st.identityDraw，再抽原样返回
test('身份抽：创角阶段抽一次，写进 state，再抽原样返回', () => {
  mem.clear();
  const st = fresh('xianxia');
  const value = identityDraw(st);
  expect(IDENTITY_POOLS.xianxia.options).toContain(value);
  expect(st.identityDraw).toBe(value);
  expect(identityDraw(st)).toBe(value);
  expect(st.identityDraw).toBe(value);
});

// 6. 机制：没有身份字段的题材不抽；非创角阶段不抽
test('身份抽：没有身份字段的题材不抽，非创角阶段不抽', () => {
  mem.clear();
  const noPool = fresh('modern-romance');
  expect(identityDraw(noPool)).toBe('');
  expect(noPool.identityDraw).toBeUndefined();
  const life = fresh('xianxia');
  life.phase = 'life';
  expect(identityDraw(life)).toBe('');
  const keep = fresh('xianxia');
  keep.phase = 'life';
  keep.identityDraw = '散修';
  expect(identityDraw(keep)).toBe('散修');
});

// 7. 机制：程序真随机——多局抽下来不只一个值
test('身份抽：程序真随机，多局抽下来不只一个值', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 30; i++) {
    mem.clear();
    seen.add(identityDraw(fresh('xianxia')));
  }
  expect(seen.size).toBeGreaterThan(1);
});

// 8. 机制：每题材最近 5 局不重复——最近 3 局抽过 3 个，下一局只能抽剩下的 1 个
test('身份抽：最近 5 局不重复', () => {
  mem.clear();
  mem.set('wanshi_identity_last_xianxia', JSON.stringify(['宗门嫡传', '世家旁系', '散修']));
  for (let i = 0; i < 30; i++) {
    const st = fresh('xianxia');
    expect(identityDraw(st)).toBe('凡俗入道');
    mem.clear();
    mem.set('wanshi_identity_last_xianxia', JSON.stringify(['宗门嫡传', '世家旁系', '散修']));
  }
  // 抽完记进最近 5 局，最多 5 条
  const st = fresh('xianxia');
  identityDraw(st);
  const recent = JSON.parse(mem.get('wanshi_identity_last_xianxia') || '[]') as string[];
  expect(recent.length).toBeLessThanOrEqual(5);
  expect(recent[0]).toBe(st.identityDraw);
});

// 9. 底牌池：删坊市人家、江湖匠户两张，剩 24 张；行商随队、凡俗状元留着
test('底牌池：删坊市人家、江湖匠户，剩 24 张', () => {
  expect(OPENING_CARDS.length).toBe(24);
  const names = OPENING_CARDS.map((c) => c.name);
  expect(names).not.toContain('坊市人家');
  expect(names).not.toContain('江湖匠户');
  expect(names).toContain('行商随队');
  expect(names).toContain('凡俗状元');
  expect(OPENING_CARDS.some((c) => c.text.startsWith('平凡出身'))).toBe(true);
  expect(OPENING_CARDS.some((c) => !c.text.startsWith('平凡出身'))).toBe(true);
});

// 10. 提示词注入：创角轮 + 前 6 轮看得见抽定身份
test('提示词注入：创角轮看得见抽定身份', () => {
  const st = fresh('xianxia');
  st.identityDraw = '散修';
  const ctx = buildMemoryContext(st);
  expect(ctx).toContain('本局抽定身份');
  expect(ctx).toContain('出身：散修');
});

// 11. CREATION_RULES：身份例外——不做单选、不做下拉，只展示
test('创角格式：身份例外，不做单选不做下拉只展示', () => {
  expect(CREATION_RULES).toContain('身份由程序随机抽定，不做[单选]/[下拉]，只展示抽到的身份。');
});

// 12. 接线：engine 在创角阶段发请求前程序补抽身份（照底牌首抽）
test('接线：engine 创角阶段发请求前补抽身份', async () => {
  saveApiProfile({ name: 'test', url: 'https://example.invalid/v1', key: 'mock', model: 'mock' });
  const prevFetch = globalThis.fetch;
  const requests: { messages: { role: string; content: string }[] }[] = [];
  globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)));
    return new Response(
      'data: ' + JSON.stringify({ choices: [{ delta: { content: '创角正文' }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n',
    );
  }) as typeof fetch;
  try {
    mem.clear();
    const noop = () => {};
    const engine = new Engine({
      onDelta: noop, onThinkToken: noop, onStatus: noop, onThinking: noop,
      onClearThinking: noop, onPhase: noop, onError: (e) => { throw new Error(e); }, onNotice: noop, onDone: noop,
    });
    const state = fresh('xianxia');
    await engine.send(state, '开始创角');
    expect(state.identityDraw).toBeTruthy();
    expect(IDENTITY_POOLS.xianxia.options).toContain(state.identityDraw!);
    expect(requests[0].messages[0].content).toContain('本局抽定身份');
    expect(requests[0].messages[0].content).toContain(state.identityDraw!);
  } finally {
    globalThis.fetch = prevFetch;
  }
});
