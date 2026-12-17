// Hand-authored visual composition, not a model output or a prescribed template.
const n=(type,props={},children)=>({type,props,...(children?{children}:{})});
export const work=()=>({schema:'wanshi-composition',version:1,state:{},root:n('Column',{gap:3},[
 n('Caption',{text:'雨夜 · 渡口'}),n('Text',{text:'雨终于停了。隔江灯火映进水里，远处的山隐在雾中；岸边搁着一盏尚未熄灭的铜灯。'}),
 n('Scene',{presentation:'illustration',framing:'canvas',palette:'mineral',objects:[
 'rect,0,0,100,80,linear(0;0;0;1;0:#253b47;0.55:#607d81;1:#233d48)',
 'circle,77,14,8,material(glow;#f8d5a3;0.7;0)','circle,77,14,2.4,#e9dbb5,fo=0.8',
 'path,M 0 44|Q 12 25 22 30|Q 38 13 50 34|Q 65 29 76 38|Q 87 22 100 33|L 100 61|L 0 61|Z,#415e67,fo=0.75',
 'path,M 0 48|Q 13 41 26 44|Q 35 31 49 43|Q 62 46 76 39|Q 86 30 100 40|L 100 66|L 0 66|Z,#2c4a53',
 'rect,0,51,100,29,linear(0;0;0;1;0:#496b73;1:#1b343e)',
 'repeat:10:line,add(5;mul($i;7)),add(55;mul($i;1.7)),add(25;mul($i;7)),add(55;mul($i;1.7)),#a2b7b4,w=0.24,o=0.28',
 'path,M 0 71|Q 23 63 42 73|L 57 80|L 0 80|Z,#26373a',
 'ellipse,22,70,15,4,material(shadow;#223132;0.8;0)',
 'circle,22,48,15,material(glow;#efbb71;0.65;0)',
 'rect,15,40,14,24,material(metal;#8f6844;0.85;35),round=2,s=#5b4838,w=0.4',
 'rect,17,43,10,17,material(glow;#ffd08a;1;0),round=1.5',
 'rect,18,44,8,15,radial(0.5;0.6;0.8;0:#fff2be;0.45:#eec481;1:#835333),round=1',
 'path,M 15 40|Q 22 31 29 40|L 15 40|Z,material(metal;#a77d4f;0.9;35),s=#5b4838,w=0.3',
 'line,22,44,22,59,#8f6844,w=0.5','line,16,60,28,60,#654b34,w=0.6',
 'repeat:5:circle,add(19;mul($i;4.8)),add(67;mul($i;1)),0.3,#d5a66f,o=0.4',
 ]}),n('Quote',{text:'此岸夜深，彼岸尚有归人。'}),
 n('Scene',{label:'八个类别色槽 · 验证用',presentation:'illustration',framing:'content',palette:'mineral',objects:['repeat:8:circle,add(8;mul($i;12)),35,4,role-ink',...Array.from({length:8},(_,i)=>`circle,${8+i*12},35,3.8,p${i}`)]})
 ])});
