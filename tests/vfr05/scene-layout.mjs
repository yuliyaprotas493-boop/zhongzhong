// Run with existing tests/egi-scene-node-loader.mjs. No Vue/browser integration.
import assert from 'node:assert/strict';
import Scene from '../../src/wanshi/genui/primitives/Scene.ts';
import { compositionProfiles, layoutRootAttributes } from '../../src/wanshi/genui/art-policy/compositionLayout.ts';
const n={type:'Scene',props:{objects:['circle,50,40,10,p0']}};
const profile=compositionProfiles(n).get(n);
const attrs={layoutProfile:profile,layoutChildBasis:'100%',onClick:()=>{throw Error('not allowed')},class:'foreign',style:{width:'999px'}};
const actual=Scene.setup(n.props,{attrs})();
assert.equal(actual.props['data-layout-lane'],'full');
assert.equal(actual.props.style['--adaptive-child-basis'],'100%');
assert.equal(actual.props.class,'g-scene-wrap');
assert.equal(actual.props.onClick,undefined);
assert.equal(actual.props.style.width,undefined);
assert.deepEqual(layoutRootAttributes({onClick:attrs.onClick}),{});
assert.ok(actual.props.ref);
console.log('PASS Scene root inherits only layout metadata; ref and own class retained');
