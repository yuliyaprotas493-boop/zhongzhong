// v1.3.111：创角提交时核性别与身份打不打架（绽 2026-12-05 18:06 点的根子）。
// 背景：第 13 轮男 + 秀女待选一路走到第一章正文轮才炸，模型在思考里掂量 6014 字定不下来。
// v1.3.114：身份不再是玩家填的字段，改成程序随机抽；这里核的是抽到的身份（drawnIdentity），
// 不是答案里的字段。冲突时以性别为准，从池里重抽一个同性可用的，并明明白白告诉玩家。
// 校验只管创角提交这一步（runTurn 调 registerProtagonist 之前），正文轮默认值是另一道兜底。
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { validateCreationAnswers, type DrawnIdentity } from '../src/wanshi/core/creationValidation';
import { GENRES, getGenre } from '../src/wanshi/text/genres';
import { getIdentityPool } from '../src/wanshi/text/identityPools';

const dynasty = getGenre('history-imagined-dynasty');
const xianxia = getGenre('xianxia');
const haremPool = getIdentityPool('history-imagined-dynasty', 'harem')!;
const drawn = (value: string): DrawnIdentity => ({ field: haremPool.field, value });

// ① 男 + 抽到的秀女待选：按性别重抽一个同性可用的（太监/侍卫二选一，随机），且明明白白告诉玩家
// （v1.3.117 后宫是玩法：世界是架空王朝，玩法是后宫，入宫身份跟着玩法走）
test('创角校验：男 + 抽到秀女待选 → 重抽太监/侍卫 + 提示', () => {
  const r = validateCreationAnswers({ '姓名': '张飞', '性别': '男', '年龄': '16' }, dynasty, drawn('秀女待选'), 'harem');
  expect(['太监', '侍卫']).toContain(r.identity!.value);
  expect(r.identity!.field).toBe('入宫身份');
  expect(r.answers).toEqual({ '姓名': '张飞', '性别': '男', '年龄': '16' });
  expect(r.notice).toBe(`你选了男，抽到的身份秀女待选只录女子，已重抽为${r.identity!.value}`);
  expect(r.changedField).toBe('入宫身份');
  expect(r.original).toBe('秀女待选');
  expect(r.replacement).toBe(r.identity!.value);
});

// 复合值也命中：尚仪局女史含「女史」
test('创角校验：男 + 抽到尚仪局女史 → 重抽太监/侍卫', () => {
  const r = validateCreationAnswers({ '性别': '男' }, dynasty, drawn('尚仪局女史'), 'harem');
  expect(['太监', '侍卫']).toContain(r.identity!.value);
  expect(r.notice).toBe(`你选了男，抽到的身份尚仪局女史只录女子，已重抽为${r.identity!.value}`);
});

// 女 + 太监 → 嫔/宫女二选一
test('创角校验：女 + 抽到太监 → 重抽嫔/宫女 + 提示', () => {
  const r = validateCreationAnswers({ '性别': '女' }, dynasty, drawn('太监'), 'harem');
  expect(['嫔', '宫女']).toContain(r.identity!.value);
  expect(r.notice).toBe(`你选了女，抽到的身份太监只录男子，已重抽为${r.identity!.value}`);
});

// ② 性别身份匹配时原样通过
test('创角校验：性别身份匹配时一字不动', () => {
  const male = validateCreationAnswers({ '性别': '男' }, dynasty, drawn('侍卫'), 'harem');
  expect(male.answers).toEqual({ '性别': '男' });
  expect(male.identity).toEqual({ field: '入宫身份', value: '侍卫' });
  expect(male.notice).toBeUndefined();
  const female = validateCreationAnswers({ '性别': '女' }, dynasty, drawn('宫女'), 'harem');
  expect(female.answers).toEqual({ '性别': '女' });
  expect(female.identity).toEqual({ field: '入宫身份', value: '宫女' });
  expect(female.notice).toBeUndefined();
});

// 非后宫题材的身份不带性别，不拦
test('创角校验：修仙出身不带性别，原样通过', () => {
  const r = validateCreationAnswers({ '性别': '男' }, xianxia, { field: '出身', value: '世家旁系' });
  expect(r.answers).toEqual({ '性别': '男' });
  expect(r.identity).toEqual({ field: '出身', value: '世家旁系' });
  expect(r.notice).toBeUndefined();
});

// 没性别 / 性别判不出时放行
test('创角校验：没性别时放行', () => {
  const r = validateCreationAnswers({}, dynasty, drawn('秀女待选'), 'harem');
  expect(r.answers).toEqual({});
  expect(r.identity).toEqual({ field: '入宫身份', value: '秀女待选' });
  expect(r.notice).toBeUndefined();
});

// 没抽到就现抽一个（兜底；正常流程里引擎在创角轮发请求前已经抽好）
test('创角校验：没抽到身份就现抽一个池内值', () => {
  const r = validateCreationAnswers({ '性别': '男' }, dynasty, undefined, 'harem');
  expect(r.identity!.field).toBe('入宫身份');
  expect(haremPool.options).toContain(r.identity!.value);
  expect(r.notice).toBeUndefined();
});

// 没有身份字段的题材不抽身份
test('创角校验：没有身份字段的题材不抽身份', () => {
  const romance = getGenre('modern-romance');
  expect(getIdentityPool('modern-romance')).toBeUndefined();
  const r = validateCreationAnswers({ '姓名': '苏青', '性别': '女' }, romance);
  expect(r.identity).toBeUndefined();
  expect(r.notice).toBeUndefined();
});

// v1.3.113：古代言情补性别字段（绽 2026-12-05 18:25：性别不是后宫专属）。
// 家户身份决定可嫁可娶范围（嫁娶看性别），姓名用闺名，创角补充里写着受托女塾先生，
// 可创角字段里根本没有性别，模型只能靠名字猜。只加一项，其余 35 个题材不动。
// v1.3.114：家户身份从 fields 里拿掉（身份改程序抽），最终字段是姓名、往来名目、性别。
test('古代言情 fields 含性别、家户身份已拿掉，其余题材不动', () => {
  const romance = getGenre('historical-romance');
  expect(romance.fields).toEqual(['姓名', '往来名目', '性别']);
  const withGender = Object.values(GENRES).filter((g) => g.fields.includes('性别')).map((g) => g.id).sort();
  expect(withGender).toEqual(['historical-romance', 'wuxia', 'xianxia']);
  expect(Object.keys(GENRES).length).toBe(31);
});

// 古代言情的家户身份（嫡/庶/旁支/外来）本身不带性别，关键词表扫过去就是放行
test('创角校验：古代言情性别男/女 + 家户身份都原样放行', () => {
  const romance = getGenre('historical-romance');
  const male = validateCreationAnswers({ '性别': '男', '姓名': '沈青' }, romance, { field: '家户身份', value: '嫡' });
  expect(male.answers).toEqual({ '性别': '男', '姓名': '沈青' });
  expect(male.identity).toEqual({ field: '家户身份', value: '嫡' });
  expect(male.notice).toBeUndefined();
  const female = validateCreationAnswers({ '性别': '女', '姓名': '沈青' }, romance, { field: '家户身份', value: '庶' });
  expect(female.answers).toEqual({ '性别': '女', '姓名': '沈青' });
  expect(female.identity).toEqual({ field: '家户身份', value: '庶' });
  expect(female.notice).toBeUndefined();
});

// 接线：App.vue runTurn 在 registerProtagonist 之前调校验（带抽到的身份），改了就 notify，
// 抽到的身份写进 candidate.identityDraw 与 candidate.character
test('创角校验接线：runTurn 先校验再注册，改了就提示，身份写进 candidate', () => {
  const app = readFileSync(new URL('../src/wanshi/App.vue', import.meta.url), 'utf8');
  expect(app).toContain("import { validateCreationAnswers, type DrawnIdentity } from './core/creationValidation';");
  expect(app).toContain("import { getIdentityPool } from './text/identityPools';");
  const runTurn = app.slice(app.indexOf('async function runTurn'));
  const checkAt = runTurn.indexOf('validateCreationAnswers(turn.create.answers, genre.value, drawn, state.value.mechanism)');
  const registerAt = runTurn.indexOf('registerProtagonist(candidate)');
  expect(checkAt).toBeGreaterThan(-1);
  expect(registerAt).toBeGreaterThan(-1);
  expect(checkAt).toBeLessThan(registerAt);
  expect(runTurn).toContain('if (checked.notice) notify(checked.notice);');
  expect(runTurn).toContain('turn.create.answers = checked.answers;');
  expect(runTurn).toContain('candidate.identityDraw = checked.identity.value;');
  expect(runTurn).toContain('candidate.character[checked.identity.field] = checked.identity.value;');
});
