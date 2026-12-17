import assert from 'node:assert/strict';
import { visibleMarkedProse } from '../src/wanshi/protocol/proseMarker.ts';
import { isProseLine, hasProse } from '../src/wanshi/core/hookWorklist.ts';
const actual = '门开了。';
for (const mark of ['正文','叙事','故事']) {
  assert.equal(visibleMarkedProse('  ['+mark+']   '+actual),actual);
  assert.equal(isProseLine('['+mark+']'+actual),true);
  assert.equal(hasProse('[章]1 :: 回廊\n['+mark+']'+actual),true);
  assert.equal(isProseLine('['+mark+']   '),false);
  assert.equal(isProseLine('['+mark+'][状]身体:+10'),false);
  assert.equal(isProseLine('['+mark+'] > 他看见这行协议'),false);
  const fence=String.fromCharCode(96).repeat(3);
  assert.equal(hasProse(fence+'wanshi-ui\n['+mark+']'+actual+'\n'+fence),false);
}
assert.equal(visibleMarkedProse('[状态] 晨光。'),undefined);
assert.equal(isProseLine('[状] 身体:+10'),false);
assert.equal(isProseLine('# 独有标题'),false);
assert.equal(isProseLine(actual),true);
console.log('Three existing narrative aliases count only when they contain prose. Blank, quote, internal directives and fenced material do not.');
