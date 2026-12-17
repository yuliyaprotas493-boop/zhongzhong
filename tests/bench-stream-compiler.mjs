import { incrementalCompile, skeletonForType } from '../src/wanshi/genui/incrementalCompiler.ts';
import { normalizeCompositionSpec } from '../src/wanshi/genui/normalizeComposition.ts';
// 151 节点：root Column + 15 Card × (标题+8行) ≈ 151
function tree(tailText){
  const cards=[];
  for(let i=0;i<15;i++){
    const rows=[];
    for(let j=0;j<8;j++) rows.push({type:'Text',props:{text:(i===14&&j===7)?tailText:`第${i}卡第${j}行文字内容`}});
    cards.push({type:'Card',props:{title:`卡片${i}`},children:rows});
  }
  return {schema:'wanshi-composition',version:1,root:{type:'Column',children:cards}};
}
const ids={issue:s=>s};
const cache={};
let r=incrementalCompile(tree('尾'),['root.children[14].children[7]'],cache,ids);
console.log('首帧 stats',cache.stats);
const N=60; let inc=[],full=[];
for(let k=0;k<N;k++){
  const v=tree('尾巴生长'+k);
  let t0=performance.now(); r=incrementalCompile(v,['root.children[14].children[7]'],cache,ids); inc.push(performance.now()-t0);
  t0=performance.now(); normalizeCompositionSpec(structuredClone(v)); full.push(performance.now()-t0);
}
const avg=a=>a.reduce((x,y)=>x+y,0)/a.length;
console.log(`增量编译 avg ${avg(inc).toFixed(3)}ms max ${Math.max(...inc).toFixed(3)}ms stats`,cache.stats);
console.log(`全量normalize avg ${avg(full).toFixed(3)}ms max ${Math.max(...full).toFixed(3)}ms`);
// 复用引用断言：未变子树同引用
const a=incrementalCompile(tree('甲'),[],cache,ids).spec.root.children[0];
const b=incrementalCompile(tree('乙'),[],cache,ids).spec.root.children[0];
console.log('未变子树同引用复用:',a===b);
console.log('骨架类型:',['Slider','Radio','DataGrid','FChart','Card','Button',null].map(t=>skeletonForType(t,'k').type).join(','));
