// 157 号 read_chronicle 单次行数上限：一次最多 100 行，超了只回指引、不给正文行。
// 口子背景见 152 报告第 2 节：只有 read_chronicle 能被模型自定范围一次读出超大回执，
// 35,000 字截断取开头 4,000 字，砍掉的恰是范围末尾最新、最有用的行。
import { expect, test} from 'bun:test';
import { execTool, TOOL_DEFINITIONS} from '../src/wanshi/core/tools';
import { newGameState, type GameState} from '../src/wanshi/types';

function stateWithBook(totalLines: number): GameState {
const st = newGameState();
st.chronicle = {
人物志: Array.from({ length: totalLines}, (_, i) => `第${i + 1}行内容`).join('\n'),
};
return st;
}

test('100 行整：1–100 正常返回 100 行', () => {
const st = stateWithBook(200);
const r = execTool(st, 'read_chronicle', { book: '人物志', line_from: 1, line_to: 100});
expect(r).toContain('第 1–100 行');
expect(r).toContain('第1行内容');
expect(r).toContain('第100行内容');
expect(r).not.toContain('第101行内容');
});

test('99 行：1–99 正常返回', () => {
const st = stateWithBook(200);
const r = execTool(st, 'read_chronicle', { book: '人物志', line_from: 1, line_to: 99});
expect(r).toContain('第 1–99 行');
expect(r).toContain('第99行内容');
expect(r).not.toContain('第100行内容');
});

test('101 行：1–101 不给正文行，只回指引（含总行数与要的范围行数）', () => {
const st = stateWithBook(200);
const r = execTool(st, 'read_chronicle', { book: '人物志', line_from: 1, line_to: 101});
expect(r).toContain('100 行');
expect(r).toContain('分段');
expect(r).toContain('共 200 行');
expect(r).toContain('101 行');
expect(r).not.toContain('第1行内容');
expect(r).not.toContain('第101行内容');
});

test('200 行：1–200 回指引，不给正文行', () => {
const st = stateWithBook(200);
const r = execTool(st, 'read_chronicle', { book: '人物志', line_from: 1, line_to: 200});
expect(r).toContain('100 行');
expect(r).toContain('分段');
expect(r).toContain('200 行');
expect(r).not.toContain('第1行内容');
expect(r).not.toContain('第200行内容');
});

test('边界：50–149 正好 100 行正常返回，50–150 共 101 行回指引', () => {
const st = stateWithBook(200);
const ok = execTool(st, 'read_chronicle', { book: '人物志', line_from: 50, line_to: 149});
expect(ok).toContain('第 50–149 行');
expect(ok).toContain('第50行内容');
expect(ok).toContain('第149行内容');
const over = execTool(st, 'read_chronicle', { book: '人物志', line_from: 50, line_to: 150});
expect(over).toContain('100 行');
expect(over).toContain('分段');
expect(over).toContain('101 行');
expect(over).not.toContain('第50行内容');
expect(over).not.toContain('第150行内容');
});

test('非法范围仍走原有回执，不被新上限盖掉', () => {
const st = stateWithBook(200);
const bad = (args: Record<string, unknown>) =>
execTool(st, 'read_chronicle', { book: '人物志',...args});
// from/to 不是数
expect(bad({ line_from: 'a', line_to: 10})).toContain('请用 line_from 和 line_to 指定有效行范围');
expect(bad({ line_from: 1, line_to: 'b'})).toContain('请用 line_from 和 line_to 指定有效行范围');
// from < 1、to < from、to 超总行数
expect(bad({ line_from: 0, line_to: 10})).toContain('请用 line_from 和 line_to 指定有效行范围');
expect(bad({ line_from: 10, line_to: 5})).toContain('请用 line_from 和 line_to 指定有效行范围');
expect(bad({ line_from: 1, line_to: 201})).toContain('请用 line_from 和 line_to 指定有效行范围');
// 不填范围也走原有回执
expect(bad({})).toContain('请用 line_from 和 line_to 指定有效行范围');
});

test('不存在的册名仍回原有“没有这一册”，超限指引不抢先', () => {
const st = stateWithBook(200);
const r = execTool(st, 'read_chronicle', { book: '没有的册', line_from: 1, line_to: 101});
expect(r).toContain('没有「没有的册」这一册');
expect(r).toContain('人物志');
expect(r).not.toContain('分段');
});

test('工具 spec 写明 100 行上限', () => {
const def = TOOL_DEFINITIONS.find(d => d.name === 'read_chronicle');
expect(def).toBeDefined();
expect(def!.description).toContain('100 行');
expect(def!.description).toContain('分段');
});
