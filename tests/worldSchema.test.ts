import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execTool } from '../src/wanshi/core/tools';
import {
  formatWorldSchemaLines,
  parseInlineSchemaLine,
  resolveCategoryForKind,
  resolveWorldSchema,
  seedWorldSchema,
} from '../src/wanshi/core/worldSchema';
import {
  displayCategory,
  displayKind,
  heroEntry,
  personRole,
  publicEntryTip,
  slotRankLabel,
  visibleGrade,
} from '../src/wanshi/core/entryPresentation';
import { ensureTujian } from '../src/wanshi/core/tujian';
import { BlockParser, newCtx, readNarrativeBlocks } from '../src/wanshi/protocol/parser';
import { newGameState } from '../src/wanshi/types';

test('不同题材自带独立初始词表，不混用仙侠术语', () => {
  assert.equal(seedWorldSchema('xianxia').slots.person.rankLabel, '境界');
  assert.equal(seedWorldSchema('xianxia').slots.group.label, '宗门');

  const crime = seedWorldSchema('criminal-investigation');
  assert.equal(crime.slots.group.label, '机构');
  assert.equal(crime.slots.object.label, '证物');
  assert.equal(crime.slots.person.rankLabel, null);

  const court = seedWorldSchema('history-court-politics');
  assert.equal(court.slots.person.rankLabel, '品秩');
  assert.equal(court.slots.group.label, '衙署与派系');

  const horror = seedWorldSchema('east-rule-horror');
  assert.equal(horror.slots.object.rankLabel, '异常度');
  assert.equal(horror.slots.concept.label, '守则与线索');

  assert.equal(seedWorldSchema('modern-romance').slots.person.rankLabel, null);
});

test('模型可通过 world_define_schema 每轮自由改词表并同轮注册自定义类别与层级', () => {
  const st = newGameState('criminal-investigation');
  st.phase = 'life';

  const res = execTool(st, 'world_define_schema', {
    slots: {
      group: { label: '收容部', glyph: '收' },
      object: {
        label: '异常物',
        glyph: '异',
        rankLabel: '收容等级',
        tiers: ['安全', '警戒', '灭世'],
      },
      person: { rankLabel: null },
    },
    kinds: {
      异常物: { slot: 'object', glyph: '异', quoteLabel: '收容附录' },
      守则: { slot: 'concept', glyph: '则' },
    },
    note: '第二幕转为异常收容局',
  });
  assert.ok(res.includes('已更新世界词表'));

  assert.equal(displayCategory('宗门', st), '收容部');
  assert.equal(slotRankLabel('异常物', st), '收容等级');
  assert.equal(slotRankLabel('人物', st), '');
  assert.equal(resolveCategoryForKind(st.tujian, '异常物'), '物品');
  assert.equal(resolveCategoryForKind(st.tujian, '守则'), '其他');

  const regRes = execTool(st, 'tj_upsert_entry', {
    name: '红伞07',
    kind: '异常物',
    grade: '灭世',
    desc: '打开后会改变楼层编号的旧伞。',
  });
  assert.ok(regRes.includes('已注册：红伞07'));

  const entry = ensureTujian(st).entries['红伞07'];
  assert.equal(visibleGrade(entry, st), true);
  const tip = publicEntryTip(entry, st);
  assert.equal(tip.kind, '异常物');
  assert.equal(tip.glyph, '异');
  assert.equal(tip.tone, 'artifact');
  assert.equal(tip.quoteLabel, '收容附录');
  assert.equal(tip.grade, '灭世');

  const lines = formatWorldSchemaLines(st).join('\n');
  assert.ok(lines.includes('收容部'));
  assert.ok(lines.includes('收容等级:安全/警戒/灭世'));
  assert.ok(lines.includes('异常物→object'));
});

test('world_define_schema 非法参数拒绝且不污染存档', () => {
  const st = newGameState('modern-romance');
  const before = JSON.stringify(resolveWorldSchema(st));
  const err = execTool(st, 'world_define_schema', {});
  assert.ok(err.includes('至少需要提供'));
  assert.equal(JSON.stringify(resolveWorldSchema(st)), before);
  assert.equal(st.tujian?.schema, undefined);
});

test('正文内联 [词表] 指令静默生效、不产出可见块且可重复解析', () => {
  assert.deepEqual(parseInlineSchemaLine('group=调查局 | object=遗物(危险度:低/中/高) | person=人物(无)'), {
    slots: {
      group: { label: '调查局' },
      object: { label: '遗物', rankLabel: '危险度', tiers: [{ name: '低' }, { name: '中' }, { name: '高' }] },
      person: { label: '人物', rankLabel: null },
    },
  });

  const st = newGameState('east-haunted-tales');
  const ctx = newCtx(st);
  const parser = new BlockParser(ctx);
  parser.push('[词表] group=守夜司 | object=旧物(禁忌度:微/危/禁)\n', true);
  assert.equal(ctx.blocks.length, 0);
  assert.equal(displayCategory('宗门', st), '守夜司');
  assert.equal(displayKind('宗门', st), '守夜司');
  assert.equal(slotRankLabel('物品', st), '禁忌度');

  assert.deepEqual(readNarrativeBlocks('[词表] group=守夜司 | object=旧物(禁忌度:微/危/禁)\n'), []);

  const stBoundary = newGameState('east-haunted-tales');
  stBoundary.timeline = { ...(stBoundary.timeline || { epochs: [], currentEpoch: 0 }), boundary: 2 } as typeof stBoundary.timeline;
  const ctxBoundary = newCtx(stBoundary);
  ctxBoundary.replayTurn = 1;
  const parserBoundary = new BlockParser(ctxBoundary);
  parserBoundary.push('[词表] group=旧司\n', true);
  assert.equal(stBoundary.tujian?.schema, undefined);
  assert.notEqual(displayCategory('宗门', stBoundary), '旧司');
});

test('displayCategory 保留非槽位 UI 标签原名', () => {
  for (const genre of ['xianxia', 'criminal-investigation', 'modern-romance'] as const) {
    const st = newGameState(genre);
    assert.equal(displayCategory('全部', st), '全部');
    assert.equal(displayCategory('见闻', st), '见闻');
    assert.equal(displayCategory('夹页', st), '夹页');
  }
  const custom = newGameState('criminal-investigation');
  custom.phase = 'life';
  execTool(custom, 'world_define_schema', {
    slots: { concept: { label: '案情档案' } },
  });
  assert.equal(displayCategory('其他', custom), '案情档案');
  assert.equal(displayCategory('全部', custom), '全部');
  assert.equal(displayCategory('见闻', custom), '见闻');
  assert.equal(displayCategory('夹页', custom), '夹页');
});

test('自定义 person 类别完整贯穿分类、主角判定、身份与气泡', () => {
  const st = newGameState('espionage');
  st.phase = 'life';
  st.character = { 姓名: '周沉' };
  st.dash.people = [{ name: '顾影', role: '联络员', val: 50, note: '只用左撇子写暗记' }];

  const schemaRes = execTool(st, 'world_define_schema', {
    kinds: { 干员: { slot: 'person', label: '特勤干员' } },
  });
  assert.ok(schemaRes.includes('已更新世界词表'));
  assert.equal(resolveCategoryForKind(st.tujian, '干员'), '人物');

  const hero = { name: '周沉', kind: '干员', grade: '凡品', desc: '潜伏组' };
  assert.equal(heroEntry(hero, st), true);
  assert.equal(personRole(hero, st), '主角');

  const npc = { name: '顾影', kind: '干员', grade: '凡品', desc: '茶楼掌柜。' };
  assert.equal(heroEntry(npc, st), false);
  assert.equal(personRole(npc, st), '联络员');

  const tip = publicEntryTip(npc, st);
  assert.equal(tip.tone, 'person');
  assert.equal(tip.kind, '特勤干员');
  assert.equal(tip.subtitle, '联络员');
  assert.equal(tip.note, '只用左撇子写暗记');
  assert.equal('grade' in tip, false);
});

test('publicEntryTip 透传公开卡面图 image，绝不泄露 imagePrompt', () => {
  const st = newGameState('xianxia');
  const tip = publicEntryTip({
    name: '青岚',
    kind: '人物',
    grade: '筑基·初期',
    desc: '山门外执事。',
    image: 'https://example.invalid/qinglan.webp',
    imagePrompt: '秘密提示词不应出现',
  }, st);
  assert.equal(tip.image, 'https://example.invalid/qinglan.webp');
  assert.equal('imagePrompt' in tip, false);
});
