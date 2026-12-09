// 卷宗索引化 + 按需读取 + 收束清账测试（Node 直跑，零测试框架依赖）
// 覆盖：上下文只注入索引（长条目不泄全文）、full 模式全文注入、read_chronicle 按册读取、
//       [卷宗删] 删行清账（命中/未命中/无该册）、索引条数上限提示。
// 运行：npx tsx --test tests/chronicle.test.ts
import { buildMemoryContext, buildSystemPrompt } from '../src/wanshi/core/prompt';
import { readDirectorHandoff } from '../src/wanshi/core/directorHandoff';
import { appendEvent } from '../src/wanshi/core/eventLog';
import { execTool, TOOL_DEFINITIONS } from '../src/wanshi/core/tools';
import { parseLine, newCtx } from '../src/wanshi/protocol/parser';
import { newGameState, type GameState } from '../src/wanshi/types';

let pass = 0;
let failCount = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' — ' + String(extra).slice(0, 400) : '')); }
}

const LONG_A = '赵继安：剑修会核心，与主角在试法场初识，欠主角一个人情，近期在筹备剑馆分舵，性情耿直但记仇，知道主角灵根秘密。';
const LONG_B = '谢临霜：丹药铺学徒，与主角有过一面之缘，尚未正式交谈，无预设感情，每日申时在后堂碾药。';

function seed(): GameState {
  const st = newGameState();
  st.chronicle = { 人物志: LONG_A + '\n' + LONG_B, 悬钩册: '第3幕埋：坊市失窃案真凶未明。' };
  return st;
}

console.log('== 1. 索引模式：上下文只带条目头，不带全文 ==');
{
  const m = buildMemoryContext(seed());
  check('1a 注入索引标题', m.includes('# 剧情卷宗索引'), m.slice(0, 120));
  check('1b 注入册名与条数', m.includes('【人物志】2 条') && m.includes('【悬钩册】1 条'));
  check('1c 条目头截断到 40 字符', m.includes(LONG_A.slice(0, 40)) && m.includes('…'));
  check('1d 长条目全文不进上下文', !m.includes(LONG_A) && !m.includes(LONG_B));
  check('1e 短条目全文即条目头', m.includes('第3幕埋：坊市失窃案真凶未明。'));
  check('1f 提示用 read_chronicle 读详情', m.includes('read_chronicle'));
}

console.log('== 2. full 模式（fallback 用）：全文注入 ==');
{
  const m = buildMemoryContext(seed(), true);
  check('2a 注入全册全文', m.includes(LONG_A) && m.includes(LONG_B));
  check('2b 不出现索引标题', !m.includes('# 剧情卷宗索引'));
}

console.log('== 3. buildSystemPrompt 正常模式走索引 ==');
{
  const st = seed();
  const sys = buildSystemPrompt(st, []);
  check('3a system 含索引不含长条目全文', sys.includes('# 剧情卷宗索引') && !sys.includes(LONG_A));
}

console.log('== 4. read_chronicle 工具 ==');
{
  const st = seed();
  const r1 = execTool(st, 'read_chronicle', { book: '人物志', line_from: 1, line_to: 1 });
  check('4a 按行返回详情', r1.includes(LONG_A) && !r1.includes(LONG_B) && r1.startsWith('【人物志】'));
  const r2 = execTool(st, 'read_chronicle', { book: '不存在的册' });
  check('4b 未知册返回现有册名', r2.includes('人物志') && r2.includes('悬钩册'));
  check('4c 工具定义已注册', TOOL_DEFINITIONS.some(tool => tool.name === 'read_chronicle'));
}

console.log('== 5. [卷宗删] 清账 ==');
{
  const st = seed();
  const ctx = newCtx(st);
  parseLine('[卷宗删] 人物志 :: 谢临霜', ctx);
  check('5a 命中条目被删', !st.chronicle['人物志'].includes('谢临霜') && st.chronicle['人物志'].includes(LONG_A));
  parseLine('[卷宗删] 人物志 :: 不存在的关键词', ctx);
  check('5b 未命中不改动', st.chronicle['人物志'].includes(LONG_A));
  parseLine('[卷宗删] 不存在的册 :: 任意', ctx);
  check('5c 无该册不报错不改动', st.chronicle['人物志'] && st.chronicle['人物志'].includes(LONG_A));
  parseLine('[卷宗删] 悬钩册 :: 坊市失窃案', ctx);
  check('5d 清空后该册为空串', (st.chronicle['悬钩册'] || '') === '');
  const m = buildMemoryContext(st);
  check('5e 清账后索引不再出现该条', !m.includes('坊市失窃案'));
}

console.log('== 6. 索引条数上限 ==');
{
  const st = newGameState();
  const lines: string[] = [];
  for (let i = 0; i < 35; i++) lines.push('条目' + i + '：内容若干，用于撑起条数上限的验证场景。');
  st.chronicle = { 人物志: lines.join('\n') };
  const m = buildMemoryContext(st);
  check('6a 超出 30 条提示另有条数', m.includes('另有 5 条'));
  check('6b 超限条目不进上下文', !m.includes('条目34'));
}

{
  const st = seed();
  st.phase = 'life';
  const entry = '阶段交接：找修炼地；持续授权及停点：只旁听；已发生：旧识已传信；待触发：名单公布或另寻去处';
  const other = '坊市失窃案真凶未明。';
  st.chronicle['悬钩册'] = entry + '｜' + other;
  st.messages = [{ role: 'assistant', content: '[卷宗] 悬钩册 :: ' + st.chronicle['悬钩册'] },
    ...Array.from({ length: 26 }, () => ({ role: 'user' as const, content: '继续' }))];
  for (const full of [false, true]) {
    const context = buildMemoryContext(st, full);
    check('消息窗口外的交接只注入一次，保留其余条目', context.includes('【已与主持原文核对】' + entry)
      && context.split(entry).length === 2 && context.includes(other));
  }
  st.chronicle['悬钩册'] = entry.replace('只旁听', '已拜师') + '｜' + other;
  const context = buildMemoryContext(st, true);
  check('未提交的卷宗条目不作事实或授权', context.includes('不作事实或授权】') && !context.includes('已与主持原文核对'));
}

{
  const st = seed();
  const hooks = Array.from({ length: 31 }, () => LONG_A).join('\n') + '\n末行线索';
  st.chronicle['悬钩册'] = hooks;
  check('悬钩册同样走索引', !buildMemoryContext(st).includes(hooks) && buildMemoryContext(st).includes('第 31–32 行'));
  st.chronicle['悬钩册'] = hooks + '\n' + '超限内容'.repeat(1000);
  const context = buildMemoryContext(st);
  check('悬钩册超限回落为索引', context.includes('【悬钩册】33 条') && !context.includes(LONG_A) && !context.includes('末行线索'));
}

{
  const st = newGameState();
  st.phase = 'life';
  for (const [summary, status] of [['黑种子来历未明', 'active'], ['旧案已经收束', 'closed'], ['错误伏笔作废', 'void']]) {
    appendEvent(st, { kind: 'foreshadow', summary, importance: 3, status, turn: 1, source: 'ai' });
  }
  for (const chronicle of [{}, { 悬钩册: '另有一条普通线索' }]) {
    st.chronicle = chronicle;
    const { context } = readDirectorHandoff(st);
    check('无阶段交接时只兜底未核对的未清算硬钩子', context.includes('黑种子来历未明') && context.includes('事件流水，未经核对')
      && !context.includes('无可用交接') && !context.includes('旧案已经收束') && !context.includes('错误伏笔作废'));
  }
}

console.log('\n结果：' + pass + ' 通过，' + failCount + ' 失败');
if (failCount) throw new Error(failCount + ' 项断言失败');
