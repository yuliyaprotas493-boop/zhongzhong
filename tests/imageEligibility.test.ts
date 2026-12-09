// 生图门槛测试（2026-11-24 绽定）：在 5 个不同事件里出现过，或资料记齐（人物九项；非人物品阶+构成/来历/短板）
// 运行：bun test --isolate tests/imageEligibility.test.ts
import { qualifiesForImage } from '../src/wanshi/core/imageEligibility';
import { appendEvent } from '../src/wanshi/core/eventLog';
import { newGameState } from '../src/wanshi/types';
import type { TujianEntry } from '../src/wanshi/core/tujian';

let pass = 0;
let failCount = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' — ' + JSON.stringify(extra) : '')); }
}

function personEntry(over: Partial<TujianEntry> = {}): TujianEntry {
  return { name: '赵继安', kind: '人物', grade: '凡品', desc: '药材铺掌柜', ...over };
}
function itemEntry(over: Partial<TujianEntry> = {}): TujianEntry {
  return {
    name: '断岳剑', kind: '法宝', grade: '玄阶下品',
    desc: '构成：千年玄铁掺星辰砂铸成；来历：上古剑冢之中掘出；短板：遇水则锈，须以火灵温养',
    ...over,
  };
}
function addEvents(g: ReturnType<typeof newGameState>, name: string, n: number) {
  const base = g.eventLog?.events.length || 0;
  for (let i = 0; i < n; i++) {
    appendEvent(g, { kind: 'relationship', summary: `事件${base + i + 1}`, entities: [name], importance: 2, turn: base + i + 1, source: 'ai' });
  }
}

const FULL_PROFILE = '性别：男儿身形挺拔如松；年龄及外貌年龄：年约三旬外貌二十许；脸型与五官：方脸浓眉，眼角有一道旧疤；发型与发色：黑发高束，以青玉簪固定；体态：身高八尺，肩宽体壮步履沉稳；服饰：青布长袍，袖口磨得发白；随身配件：腰间悬一柄断刃短剑；人物气质：沉默寡言，眼神冷峻如霜；当前伤势或特殊状态：左臂旧伤，阴雨天便隐隐作痛';

console.log('== 1. 出现次数路 ==');
{
  const g = newGameState();
  const e = personEntry();
  check('1a 4 个事件 → 不配画', !qualifiesForImage(g, e));
  addEvents(g, '赵继安', 4);
  check('1b 4 个事件 → 不配画', !qualifiesForImage(g, e));
  addEvents(g, '赵继安', 1);
  check('1c 第 5 个事件 → 配画', qualifiesForImage(g, e));
}
{
  const g = newGameState();
  const e = personEntry();
  addEvents(g, '赵继安', 4);
  g.eventLog!.events[0].status = 'void';
  check('1d 作废事件不计数（4 有效 + 1 作废 → 不配画）', !qualifiesForImage(g, e));
  addEvents(g, '赵继安', 2);
  check('1e 补 2 个有效事件 → 配画', qualifiesForImage(g, e));
}
{
  const g = newGameState();
  const e = personEntry();
  addEvents(g, '赵继安', 4);
  g.eventLog!.events[0].interrupted = true;
  check('1f 中断事件不计数', !qualifiesForImage(g, e));
}
{
  const g = newGameState();
  const e = personEntry({ aliases: ['老赵'] });
  addEvents(g, '老赵', 5);
  check('1g 别名出现也计数', qualifiesForImage(g, e));
}
{
  const g = newGameState();
  const e = itemEntry();
  addEvents(g, '断岳剑', 5);
  check('1h 次数路不分人物/非人物', qualifiesForImage(g, e));
}

console.log('== 2. 人物九项资料路 ==');
{
  const g = newGameState();
  check('2a 九项齐全 → 配画（0 事件）', qualifiesForImage(g, personEntry({ desc: FULL_PROFILE })));
  const missing = FULL_PROFILE.replace('；人物气质：沉默寡言，眼神冷峻如霜', '');
  check('2b 缺一项 → 不配画', !qualifiesForImage(g, personEntry({ desc: missing })));
  const placeholder = FULL_PROFILE.replace('沉默寡言，眼神冷峻如霜', '未记录');
  check('2c 占位词 → 不配画', !qualifiesForImage(g, personEntry({ desc: placeholder })));
  const duplicate = FULL_PROFILE.replace('青布长袍，袖口磨得发白', '身高八尺，肩宽体壮步履沉稳');
  check('2d 两项内容重复 → 不配画', !qualifiesForImage(g, personEntry({ desc: duplicate })));
}

console.log('== 3. 非人物四项资料路 ==');
{
  const g = newGameState();
  check('3a 品阶+构成/来历/短板齐全 → 配画（0 事件）', qualifiesForImage(g, itemEntry()));
  const missing = '构成：千年玄铁掺星辰砂铸成；来历：上古剑冢之中掘出';
  check('3b 缺短板 → 不配画', !qualifiesForImage(g, itemEntry({ desc: missing })));
  const short = '构成：玄铁铸成；来历：上古剑冢之中掘出；短板：遇水则锈，须以火灵温养';
  check('3c 构成不足 8 字 → 不配画', !qualifiesForImage(g, itemEntry({ desc: short })));
  check('3d 品阶为空 → 不配画', !qualifiesForImage(g, itemEntry({ grade: '' })));
  check('3e 品阶占位 → 不配画', !qualifiesForImage(g, itemEntry({ grade: '未知' })));
  const g2 = newGameState();
  addEvents(g2, '断岳剑', 4);
  check('3f 4 个事件且无资料 → 不配画', !qualifiesForImage(g2, itemEntry({ desc: '一把断剑' })));
}

console.log(`\n结果：通过 ${pass}，失败 ${failCount}`);
if (failCount > 0) throw new Error(failCount + ' 项断言失败');
