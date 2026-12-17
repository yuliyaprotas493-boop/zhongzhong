// Real Vue VNode contract; can also use the isolated VNode stub in a dependency-less environment.
import assert from 'node:assert/strict';
import {renderScene} from '../src/wanshi/genui/primitives/sceneView.ts';
const props={label:'覆盖范围推演（假设）',objects:['circle,50,40,$r,none,s=p2,w=1.4','line,50,40,add(50;$r),40,p2,w=0.7','circle,50,40,2,p0','text,44,35,4,currentColor,阵核'],params:['r=20:10:35:1:覆盖半径'],readouts:['直径|mul($r;2)|步']};
function all(v,tag){return !v||typeof v!=='object'?[]:[...(v.type===tag?[v]:[]),...(Array.isArray(v.children)?v.children.flatMap(x=>all(x,tag)):[])];}
for(const r of [20,30]){
 const v=renderScene(props,{params:{r}});
 const ring=all(v,'circle')[0]; assert.equal(ring.props.r,r);assert.equal(ring.props.fill,'none');assert.equal(ring.props['stroke-width'],1.4);assert.ok(ring.props.stroke);
 assert.equal(all(v,'line')[0].props.x2,50+r);assert.equal(all(v,'dd')[0].children,`${r*2} 步`);assert.equal(all(v,'text')[0].props['font-size'],4);
 assert.equal(v.props['data-invalid-count'],undefined);
}
const broken=renderScene({...props,objects:['circle,50,40,$missing,p0',props.objects[2]]});assert.equal(broken.props['data-invalid-count'],'1');assert.ok(all(broken,'p').some(n=>String(n.children).includes('图形不完整')));
const blank=renderScene({...props,objects:['bad']});assert.equal(all(blank,'svg').length,0);assert.ok(all(blank,'p').some(n=>String(n.children).includes('图形无法呈现')));
const legacy=renderScene({objects:['circle,50,40,10,p2','rect,5,5,10,8,p1,o=0']});assert.equal(all(legacy,'circle')[0].props.r,10);assert.equal(all(legacy,'rect')[0].props.opacity,0);
console.log('PASS: geometry/readout agreement, outline, labels, partial/all invalid diagnostic, legacy intentional opacity.');
