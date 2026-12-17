// A fictional cross-section authored with the existing bounded graphic grammar.
// Not an external model result and not a prompt template.
export function tideGate(compact=true){
 const objects=[
 'rect,8,17,84,43,linear(0;0;0;1;0:#e0e9e5;1:#759c9d),round=3',
 'path,M 8 33|Q 29 35 50 33|Q 71 31 92 33|L 92 60|L 8 60|Z,#6a9ba1,o=0.47',
 'rect,8,53,84,7,material(matte;#9a8b74;0.6;90)',
 'rect,10,18,80,5,material(metal;#9d9889;0.8;90),round=1',
 'rect,10,22,80,2,#6a655b',
 'def,gate','rect,-5,0,10,29,material(metal;#8b8d83;0.72;0),s=#5d655f,w=0.4,round=1',
 'rect,-3,3,6,22,#e3dfc9,o=0.15',
 'line,-4,13,4,13,#d1c8ae,w=0.6','line,-4,24,4,24,#666d63,w=0.6','end',
 ... (compact?['repeat:5:use,gate,add(18;mul($i;16)),24,1,1,0']:Array.from({length:5},(_,i)=>`use,gate,${18+i*16},24,1,1,0`)),
 ... (compact?['repeat:20:circle,add(12;mul($i;4)),20.5,0.65,#524f44']:Array.from({length:20},(_,i)=>`circle,${12+4*i},20.5,0.65,#524f44`)),
 ... (compact?['repeat:6:line,12,add(35;mul($i;3)),88,add(35;mul($i;3)),#deefea,o=0.25,w=0.3']:Array.from({length:6},(_,i)=>`line,12,${35+3*i},88,${35+3*i},#deefea,o=0.25,w=0.3`)),
 'line,50,10,50,16,role-muted,w=0.35','textc,50,8,3,role-ink,横梁与铆钉',
 'line,4,34,12,34,role-muted,w=0.35','line,86,64,86,60,role-muted,w=0.35','textc,76,69,3,role-ink,石质基座',
 'text,10,29,3,#374d4d,上游水面','textc,50,76,3,role-muted,五道闸板 · 结构示意'
 ];
 return {schema:'wanshi-composition',version:1,state:{},root:{type:'Column',props:{gap:3},children:[
 {type:'Caption',props:{text:'旧渡口 · 水工遗迹'}},
 {type:'Title',props:{level:2,text:'潮水之下的五道闸'}},
 {type:'Text',props:{text:'石拱下还有一排铁闸，潮水已经漫过了闸板中段。你能看清横梁上的铆钉，却看不到水下的锁扣。'}},
 {type:'Scene',props:{presentation:'illustration',framing:'canvas',objects}},
 {type:'Text',props:{format:'inline',text:'**尚未查明：** 闸板是否仍能升降，石座下有无暗渠。图中只呈现眼前可辨认的结构。',size:'sm',tone:'muted'}}]}};
}
