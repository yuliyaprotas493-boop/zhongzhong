import assert from 'node:assert/strict';
import {parseSceneMaterial,parseSceneGradient,sceneRoleColor,sceneTintColor} from '../src/wanshi/genui/primitives/scenePaint.ts';
import {renderScene} from '../src/wanshi/genui/primitives/sceneView.ts';
import {normalizeCompositionSpec} from '../src/wanshi/genui/normalizeComposition.ts';
import {validateCompositionFrame} from '../src/wanshi/genui/renderer/validation.ts';
import {toCanonicalDocument,validateCanonicalDocument} from '../src/wanshi/inpage/canonical.ts';
const all=(v,t)=>!v||typeof v!=='object'?[]:[...(v.type===t?[v]:[]),...(Array.isArray(v.children)?v.children.flatMap(x=>all(x,t)):[])];
const kinds=['matte','ceramic','metal','frost','glow','shadow'];
for(const kind of kinds)for(const strength of [0,.2,.5,.8,1])for(const angle of [-720,-90,0,45,90,180,359,360,720]){
 const g=parseSceneMaterial(`material(${kind};role-accent;$s;$a)`,{s:strength,a:angle});assert.ok(g);
 assert.ok(g.stops.length>=2&&g.stops.length<=8);
 assert.ok(g.stops.every((x,i)=>x.offset>=0&&x.offset<=1&&x.opacity>=0&&x.opacity<=1&&Math.abs(x.tint)<=1&&(!i||x.offset>=g.stops[i-1].offset)));
 for(const [k,v] of Object.entries(g.attrs))if(k!=='gradientUnits')assert.ok(Number.isFinite(v)&&v>=0&&v<=1);
}
assert.deepEqual(parseSceneMaterial('material(matte;p0;1;360)',{}),parseSceneMaterial('material(matte;p0;1;0)',{}));
assert.notDeepEqual(parseSceneMaterial('material(ceramic;p0;1;0)',{}),parseSceneMaterial('material(ceramic;p0;1;180)',{}));
assert.equal(sceneRoleColor('constructor'),null);assert.equal(sceneRoleColor('__proto__'),null);
assert.ok(parseSceneGradient('linear(0;0;1;1;0:role-accent;1:role-paper)',{}));
for(const raw of ['material(foo;p0;1;0)','material(matte;none;1;0)','material(matte;url(http://bad);1;0)','material(matte;var(--x);1;0)','material(matte;p0;2;0)','material(matte;p0;-1;0)','material(matte;p0;$missing;0)','material(matte;p0;1;div(1;0))','material(matte;p0;1;0;extra)'])assert.equal(parseSceneMaterial(raw,{}),null,raw);
assert.equal(sceneTintColor('currentColor',0),null);
assert.ok(parseSceneMaterial('material(shadow;role-ink;0.5;0)',{}).stops.every(x=>x.tint===-.9));
const animation={objects:['circle,50,40,14,material(ceramic;role-accent;0.9;$light)'],tracks:['duration=4','clock=on'],relations:['let light=mul($scene_progress;360)']};
assert.notEqual(all(renderScene(animation,{time:0}),'radialGradient')[0].props.cx,all(renderScene(animation,{time:2}),'radialGradient')[0].props.cx);
const props={label:'材质',params:['s=0.8:0:1:0.1:强度','a=45:0:360:15:光向'],objects:['ellipse,50,62,12,3,material(shadow;role-ink;$s;0)','circle,50,40,18,material(ceramic;role-accent;$s;$a)','circle,80,40,4,material(ceramic;role-accent;$s;$a)','textc,50,75,3,role-ink,光照方向','circle,10,10,4,material(glow;p1;0;0)','line,2,2,5,5,material(matte;p0;1;0)'],readouts:['方向|$a|度']};
const tree=renderScene(props,{resourcePrefix:'first',params:{s:.8,a:45}});
const other=renderScene(props,{resourcePrefix:'second',params:{s:.8,a:180}});
assert.equal(tree.props['data-invalid-count'],'1');
assert.equal(all(tree,'radialGradient').length,2); // shadow + shared ceramic; zero glow => none
assert.equal(all(tree,'circle')[2].props.fill,'none');
assert.equal(all(tree,'circle')[0].props.fill,all(tree,'circle')[1].props.fill);
assert.notEqual(all(tree,'circle')[0].props.fill,all(other,'circle')[0].props.fill);
assert.notEqual(all(tree,'radialGradient')[1].props.cx,all(other,'radialGradient')[1].props.cx);
assert.ok(all(tree,'stop').some(s=>s.props.style?.['stop-color']?.startsWith('color-mix(')));
assert.ok(all(tree,'text')[0].props.fill.includes('--universal-ink'));
assert.equal(all(tree,'dd')[0].children,'45 度');assert.equal(all(other,'dd')[0].children,'180 度');
const old=renderScene({objects:['circle,50,40,8,p0']});assert.equal(all(old,'defs').length,0);
const p=normalizeCompositionSpec({schema:'wanshi-composition',version:1,state:{},root:{type:'Scene',props:{objects:[{kind:'circle',cx:50,cy:40,r:12,fill:'material(ceramic;role-accent;0.8;45)'}]}}});validateCompositionFrame(p,{mode:'live'});assert.equal(validateCanonicalDocument(toCanonicalDocument(p)).count,1);assert.equal(p.root.props.objects[0],'circle,50,40,12,material(ceramic;role-accent;0.8;45)');
console.log('PASS R6.03: 270 material combinations, semantic roles, directional lighting, invalid input, scoped reuse, zero opacity, live readouts and canonical compatibility.');
