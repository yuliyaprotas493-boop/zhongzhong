import assert from 'node:assert/strict';
import {contextPosition} from '../src/wanshi/ui/floatingPosition.ts';
import {chooseLayout} from '../src/wanshi/genui/resources/index.ts';
import {nextFocusIndex} from '../src/wanshi/ui/focusTrap.ts';
let cases=0;
for(const vw of [280,320,390,768,1280])for(const vh of [220,500,844])for(const x of [-20,0,vw/2,vw,vw+20])for(const y of [-20,0,vh/2,vh,vh+20])for(const w of [100,180])for(const h of [44,150]){
 const v={left:9,top:12,width:vw,height:vh};const p=contextPosition(x+9,y+12,w,h,v);
 assert(p.left>=17&&p.left+w<=9+vw-8);assert(p.top>=20&&p.top+h<=12+vh-8);cases++;
}
for(const width of [240,320,390,768,1280])for(let n=0;n<30;n++)for(const ratio of [undefined,NaN,0,.3,1,2,Infinity]){
 const o={width,ratios:Array.from({length:n},()=>ratio)};const layout=chooseLayout(o);assert.equal(n<=1,layout==='Single');if(n>=5)assert.equal(layout,'Carousel');cases++;
}
assert.equal(chooseLayout({width:390,ratios:[1,2,3],text:true}),'Image List');assert.equal(chooseLayout({width:390,ratios:[undefined,undefined],comparable:true}),'Comparison');assert.equal(chooseLayout({width:390,ratios:[1,1],sequence:true}),'Carousel');
assert.equal(nextFocusIndex(3,2,false),0);assert.equal(nextFocusIndex(3,0,true),2);
console.log(`PASS ${cases} geometry / media cases + 5 semantic / focus assertions`);
