// P2-4：toApiMessages 图片窗口——最近 2 条带图消息保留附图，每条最多 5 个 part，超了末尾加“其余图片已省略”。
import { expect, test } from 'bun:test';
import { MAX_CONTENT_PARTS, MAX_IMAGE_MESSAGES, toApiMessages } from '../src/wanshi/core/engine';

const img = (n: number) => `https://example.com/img${n}.png`;
const user = (content: string, images?: string[]) => ({ role: 'user', content, images });
const asst = (content: string) => ({ role: 'assistant', content });
type Part = { type: string; text?: string; image_url?: { url: string } };

test('窗口：最近 2 条带图消息保留附图，更旧的只留省略说明', () => {
  expect(MAX_IMAGE_MESSAGES).toBe(2);
  const out = toApiMessages([
    user('第一条请结合本条消息所附图片内容', [img(1)]),
    asst('回'),
    user('第二条请结合本条消息所附图片内容', [img(2)]),
    asst('回'),
    user('第三条请结合本条消息所附图片内容', [img(3)]),
  ]);
  // 第一条超出窗口：正文里附图提示换成省略说明，content 仍是字符串。
  expect(typeof out[0].content).toBe('string');
  expect(out[0].content as string).toContain('原图已随对话历史省略');
  expect(out[0].content as string).not.toContain('请结合本条消息所附图片内容');
  // 第二、三条在窗口内：content 是 part 数组，含图。
  for (const i of [2, 4]) {
    const parts = out[i].content as Part[];
    expect(Array.isArray(parts)).toBe(true);
    expect(parts.some(p => p.type === 'image_url')).toBe(true);
  }
});

test('单条图数超限：part 数不超过上限，末尾加“其余图片已省略”', () => {
  expect(MAX_CONTENT_PARTS).toBe(5);
  const out = toApiMessages([user('六张图', [img(1), img(2), img(3), img(4), img(5), img(6)])]);
  const parts = out[0].content as Part[];
  expect(parts.length).toBe(MAX_CONTENT_PARTS);
  expect(parts[0]).toEqual({ type: 'text', text: '六张图' });
  expect(parts.filter(p => p.type === 'image_url').length).toBe(3);
  expect(parts[parts.length - 1]).toEqual({ type: 'text', text: '其余图片已省略' });
});

test('单条图数正好放得下时不加省略说明；无图消息原样过', () => {
  const four = toApiMessages([user('四张图', [img(1), img(2), img(3), img(4)])]) as { content: Part[] }[];
  expect(four[0].content.length).toBe(5);
  expect(four[0].content.filter(p => p.type === 'image_url').length).toBe(4);
  expect(four[0].content.some(p => p.text === '其余图片已省略')).toBe(false);
  const plain = toApiMessages([user('没图'), asst('回')]);
  expect(plain[0]).toEqual({ role: 'user', content: '没图' });
  expect(plain[1]).toEqual({ role: 'assistant', content: '回' });
});
