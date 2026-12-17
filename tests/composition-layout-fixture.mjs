// Independent browser fixture generated from the actual production layout decision.
// It mirrors native roots of a subset of primitives; it is not a Vue build.
import {compositionProfiles,layoutAttributes,gridChildBasis} from '../src/wanshi/genui/art-policy/compositionLayout.ts';
import {sourcePresentation} from '../src/wanshi/genui/art-policy/sourcePresentation.ts';
const after=process.argv[2]!=='before';
const text=(v)=>({type:'Text',props:{text:v}}),caption=(v)=>({type:'Caption',props:{text:v}}),title=(v)=>({type:'Title',props:{text:v,level:3}}),metric=(label,value,id)=>({type:'Metric',props:{label,value},id}),input=(name,id)=>({type:'Input',props:{name,placeholder:'填写'+name},id});
const group=(type,children,props={},id)=>({type,props,children,id});
const prose='北岭以东，旧驿道沿江延伸。昔年水涨，山中的旧桥被洪流冲断，商旅不得不绕行至洗砚庐附近。沿江几处村落与渡口相望，渡船开放时间随潮汐而变。若要在天黑之前抵达，须先向守桥人确认道路。';
const table={type:'Table',id:'nested-table',props:{columns:['地点','子时','丑时','寅时','卯时','辰时'].map((label,i)=>({key:'k'+i,label})),rows:[['东港','−3.58','−3.64','−2.71','−1.42','0.31'],['西岸','−2.87','−3.22','−1.68','−0.93','1.12'],['旧堤','−1.85','−2.16','−0.81','0.34','2.04']].map(row=>Object.fromEntries(row.map((v,i)=>['k'+i,v])))}};
const tree=group('Column',[
 text('船夫将手中的旧册递给你。各处潮位和沿途可落脚的地方都记在里面。'),
 group('Grid',[metric('同行','2 人','metric-1'),metric('余粮','5 日','metric-2'),metric('路程','18 里','metric-3'),
   group('Row',[group('Column',[group('Container',[caption(prose)])])],{gap:2},'deep-reading'),
   group('Row',[group('Container',[table])],{gap:2},'deep-table')],{columns:3,gap:2},'adaptive-grid'),
 text('你从资料中摘出两处可以落脚的地方。'),
 group('Sequence',[group('Column',[title('北岭驿站'),text(prose),caption('来源：沿江旧志（虚构演示资料）')]),group('Column',[title('洗砚庐'),text('距渡口三里，可借宿。'),caption('来源：船夫口述（虚构演示资料）')])]),
 group('Grid',[input('同行人','field-a'),input('约定时辰','field-b'),group('Column',[title('行程说明'),text(prose),caption('来源：https://example.org/river-record')],{},'long-record')],{columns:2,gap:2},'field-grid'),
 group('Grid',[metric('余粮','5 日','mixed-short'),text('当前行程预计需要经过两处尚未确认开放时间的渡口')],{columns:2,gap:2},'mixed-pressure'),
 group('Sequence',[text('先确认船期。'),text('再准备过夜物品。')],{ordered:true},'ordered-list'),
 text('江面逐渐明亮起来。你把旧册收好，打算等同行的人到来。')
],{gap:3},'adaptive-fixture');
const profiles=compositionProfiles(tree);const esc=x=>String(x??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const attrs=(o)=>Object.entries(o).filter(([,v])=>v!==undefined).map(([k,v])=>` ${k}="${esc(typeof v==='object'?Object.entries(v).map(([a,b])=>`${a}:${b}`).join(';'):v)}"`).join('');
const measure=s=>/[\r\n]/.test(s)||[...s].reduce((n,c)=>n+(c<='~'?.6:1),0)>40?'prose':s.length<=5?'term':s.length<=14?'phrase':'line';
function render(n,basis){const p=n.props??{},pr=profiles.get(n),a=after?layoutAttributes(pr,basis):{},style=a.style??{};delete a.style;const c='g g-'+n.type.toLowerCase();const childBasis=gridChildBasis(n,pr);const inner=()=>n.children?.map(x=>render(x,childBasis)).join('')??'';const attr=(extra={})=>attrs({...a,id:n.id,class:c,...extra,style:{...style,...extra.style}});
 function textContent(value){const source=after?sourcePresentation(value):{text:value};return source.url?esc(source.prefix)+`<a class="g-source-link" href="${esc(source.url)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${esc(source.url)}</a>`:esc(source.text);}
 if(['Grid','Row','Column','Container'].includes(n.type))return `<div${attr({style:{gap:((p.gap??0)*4)+'px',...(n.type==='Grid'?{'--g-columns':p.columns??1,'--g-gap':((p.gap??0)*4)+'px'}:{})}})}>${inner()}</div>`;
 if(n.type==='Text'||n.type==='Caption'||n.type==='Title'){const tag=n.type==='Text'?'p':n.type==='Caption'?'small':'h3';return `<${tag}${attr({'data-copy':measure(p.text)})}>${textContent(p.text)}</${tag}>`;}
 if(n.type==='Metric')return `<div${attr()}><span class="g-metric-label">${esc(p.label)}</span><span class="g-metric-value">${esc(p.value)}</span></div>`;
 if(n.type==='Input')return `<label${attr({class:'g g-field','data-copy':'term'})}><span class="g-field-label">${esc(p.name)}</span><input class="g g-input" placeholder="${esc(p.placeholder)}" aria-label="${esc(p.name)}"></label>`;
 if(n.type==='Sequence'){const tag=p.ordered?'ol':'ul';return `<${tag}${attr({class:'g g-sequence g-list','data-series':after?(pr.records?'records':undefined):'records'})}>${n.children.map(x=>`<li>${render(x)}</li>`).join('')}</${tag}>`;}
 if(n.type==='Table')return `<div${attr({class:'composition-rail','data-rail-kind':'comparison'})}><div role="region" aria-label="潮位" class="g-table-scroll"><table class="g g-table" style="min-width:32em;table-layout:fixed"><thead><tr>${p.columns.map(col=>`<th scope="col">${esc(col.label)}</th>`).join('')}</tr></thead><tbody>${p.rows.map(row=>`<tr>${p.columns.map((col,i)=>`<${i?'td':'th'}${i?' class="g-align-end" data-number=""':' scope="row"'}>${esc(row[col.key])}</${i?'td':'th'}>`).join('')}</tr>`).join('')}</tbody></table></div></div>`;
 throw new Error(n.type);
}
console.log(`<div class="story-composition" data-purpose="input"><div class="g-composition">${render(tree)}</div></div>`);
