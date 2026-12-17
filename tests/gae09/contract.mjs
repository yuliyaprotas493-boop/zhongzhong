import assert from 'node:assert/strict';
import {egiProtocolFor,egiSlimProtocolFor} from '../../src/wanshi/text/egiProtocol.ts';
import {EXPRESSION_COMPOSITION,EXPRESSION_TAIL_INDEX} from '../../src/wanshi/text/expressionIntent.ts';
import {audit} from './audit.mjs';
import {cases} from './cases.mjs';
const p=[egiProtocolFor('life'),egiProtocolFor('character'),egiSlimProtocolFor()];
const envelope=s=>JSON.parse(s.match(/：({"schema":"wanshi-composition".*?})。节点/)[1]);
for(const s of p){assert.ok(s.includes(EXPRESSION_COMPOSITION));assert.ok(s.includes('不代表推荐构图'));assert.ok(s.includes('不画成已知事实'));assert.ok(s.includes('不拿通用色块加名称冒充对象'));}
for(const s of [p[0],p[2]]){const e=envelope(s);assert.equal(e.root.type,'Text');assert.equal(e.root.children,undefined);assert.equal(e.root.props.action,undefined);}
assert.equal(envelope(p[1]).root.children[1].props.action.value,'落笔定命');assert.ok(p[2].length<p[0].length/2);assert.ok(EXPRESSION_TAIL_INDEX.includes('焦点、阅读顺序'));
assert.equal(audit('').status,'missing-output');assert.equal(audit('她望着旧屋。').strict.proseOnly,true);assert.equal(audit('她望着旧屋。').humanReview,'pending');
const sample='```wanshi-ui\n'+JSON.stringify(envelope(p[0]))+'\n```';const report=audit(sample);assert.equal(report.strict.validatedFrames,1);assert.equal(report.strict.frames[0].submit,0);assert.equal(report.strict.frames[0].pruned.length,0);assert.equal(report.humanReview,'pending');
const broken=audit('```wanshi-ui\n{ broken\n```');assert.equal(broken.strict.parserFailed,true);assert.equal(broken.strict.proseOnly,false);
assert.equal(audit(JSON.stringify(envelope(p[0]))).strict.parserFailed,true);assert.equal(audit(JSON.stringify(envelope(p[0]))).recovered.validatedFrames,1);
assert.equal(new Set(cases.map(c=>c.id)).size,8);assert.ok(cases.every(c=>!/(组件|卡片|图表|滑块|排版)/.test(c.input)));
console.log('PASS neutral examples, shared editorial knowledge, slim budget, raw audit strict/recovery/missing/prose, 8 held-out cases');
