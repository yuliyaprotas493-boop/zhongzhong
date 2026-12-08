import { describe, expect, test } from 'bun:test';
import { createStreamSplitter, splitProse } from '../src/wanshi/ui/prose';

// 流式分段缓存：增量喂文本的结果必须和整段重分一模一样
describe('createStreamSplitter', () => {
  test('incremental feed equals full split', () => {
    const text = '第一段写了很长很长的一段话，超过二十五个字才不会被合并。\n第二段也是很长很长的一段话，同样超过二十五个字。\n第三段短。\n第四段写了很长很长的一段话，超过二十五个字才不会被合并。\n尾巴还没写完';
    const splitter = createStreamSplitter();
    let out: string[] = [];
    for (let i = 1; i <= text.length; i += 7) {
      out = splitter(text.slice(0, i));
      expect(out).toEqual(splitProse(text.slice(0, i)));
    }
    expect(splitter(text)).toEqual(splitProse(text));
  });

  test('replacement resets the cache', () => {
    const splitter = createStreamSplitter();
    splitter('第一段写了很长很长的一段话，超过二十五个字。\n第二段。');
    const other = '完全不同的文本第一段很长很长超过二十五个字。\n第二段不同。';
    expect(splitter(other)).toEqual(splitProse(other));
  });

  test('single line without newline falls back to full split', () => {
    const splitter = createStreamSplitter();
    expect(splitter('没有换行的短文本')).toEqual(splitProse('没有换行的短文本'));
  });
});
