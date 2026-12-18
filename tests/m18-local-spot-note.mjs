import assert from 'node:assert/strict';
import { indexComposition } from '../src/wanshi/genui/state/scope.ts';
import { compileSignals } from '../src/wanshi/genui/renderer/sceneSignals.ts';

const object=()=>({type:'Scene',props:{objects:['circle,40,40,9,p1'],
 signals:['selection|spot'],params:['spot=0:0:3:1:位置'],spots:['spot,1,30,40,靠岸','spot,2,45,40,灯下']}});
const text=(n,s='在当前位置看到纸卷。')=>({type:'Text',props:{text:s},when:{op:'eq',args:[{ref:'selection'},{literal:n}]}});
const build=(...children)=>{
 const env={schema:'wanshi-composition',version:1,state:{selection:0},
  root:{type:'Container',children}};
 const compiled=compileSignals(env.root,indexComposition(env));
 return compiled?.();
};
{
 const s=object(),a=text(1),b=text(2,'另一条明确的短说明。');
 const f=build(s,a,b), sink=f.sinks.get(s);
 assert.equal(sink.spotNote('spot',1),'在当前位置看到纸卷。');
 assert.equal(sink.spotNote('spot',2),'另一条明确的短说明。');
 assert.equal(sink.spotNote('spot',3),undefined);
 assert.equal(sink.spotNote('selection',1),undefined);
 assert.equal(f.readers.get(a).ready(),false);
 sink.publish({spot:1});
 assert.equal(f.readers.get(a).view({get:()=>0,has:()=>true}).get('selection'),1);
}
{
 const s=object(),a=text(1),b=text(1,'另一条可能的说明。'),c=text(2,'甲'.repeat(101));
 const f=build(s,a,b,c), sink=f.sinks.get(s);
 assert.equal(sink.spotNote('spot',1),undefined);
 assert.equal(sink.spotNote('spot',2),undefined);
 assert.ok(f.readers.get(a)&&f.readers.get(b)&&f.readers.get(c));
}
{
 const s=object(),a=text(1),b=text(2);b.when.op='gt';
 const f=build(s,{type:'Column',children:[a]},b);
 assert.equal(f?.sinks.get(s)?.spotNote,undefined);
}
{
 const s=object(),a=text(1);delete s.props.spots;
 const f=build(s,a);
 assert.equal(f.sinks.get(s).spotNote,undefined);
}
{
 const s=object(),a=text(1);a.bind={text:{state:'selection'}};
 const f=build(s,a);
 assert.equal(f?.sinks.get(s)?.spotNote,undefined);
}
{
 const s=object(),a=text(1),writer={type:'Input',props:{type:'number'},bind:{value:{state:'selection'}}};
 const f=build(s,a,writer);
 assert.equal(f?.sinks.get(s)?.spotNote,undefined);
}
console.log('PASS spot note: same direct scope, exact numeric spot, mounted original still separate; ambiguous/long/cross-room/derived/writable no echo');
