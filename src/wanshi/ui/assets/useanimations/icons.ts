/** useAnimations MIT, derived from original Lottie geometry/keyframes. See LICENSE and SOURCES.md. */
type Frame = [number, number[], number|null,number|null,number|null,number|null];
type Prop = number | number[] | Frame[];
type Layer = {p:Prop;a:number[];r:Prop;s:Prop;sh:string[]};
type Asset = {op:number;layers:Layer[]};
const F=(t:number,v:number[],x=0,y=0,i=.58,j=1):Frame=>[t,v,x,y,i,j];
const E=(t:number,v:number[]):Frame=>[t,v,null,null,null,null];
const scale=(delay:number):Frame[]=>[F(delay,[100,100,100]),F(delay+4,[80,80,100]),F(delay+10,[110,110,100],.42),F(delay+16,[97,97,100],.42),E(delay+22,[100,100,100])];
const pageRight='M22 3C22 3 16 3 16 3C13.791 3 12 4.791 12 7C12 7 12 21 12 21C12 19.343 13.343 18 15 18C15 18 22 18 22 18C22 18 22 3 22 3Z';
const pageLeft='M2 3C2 3 8 3 8 3C10.209 3 12 4.791 12 7C12 7 12 21 12 21C12 19.343 10.657 18 9 18C9 18 2 18 2 18C2 18 2 3 2 3Z';
const page=(d:number):Frame[]=>[F(0,[100,100,100],.42),F(d,[100,100,100],.42,0,1,1),F(d+9,[0,104,100]),E(d+18,[-100,100,100])];
const fixed=(sh:string[], p:number[]=[16,16,0], a:number[]=[12,12,0]):Layer=>({p,a,r:0,s:[100,100,100],sh});
const assets:Record<string,Asset>={
 messageCircle:{op:34,layers:[{p:[8,24,0],a:[4,20,0],r:[F(0,[0]),F(4,[3]),F(10,[-4],.42),F(16,[1.5],.42),E(22,[0])],s:[F(0,[100,100,100]),F(4,[90,90,100]),F(10,[110,110,100],.42),F(16,[97,97,100],.42),E(22,[100,100,100])],sh:['M21 11.5C21.003 12.82 20.695 14.122 20.1 15.3C18.661 18.179 15.719 19.999 12.5 20C11.18 20.003 9.878 19.695 8.7 19.1C8.7 19.1 3 21 3 21C3 21 4.9 15.3 4.9 15.3C4.305 14.122 3.997 12.82 4 11.5C4.001 8.281 5.821 5.339 8.7 3.9C9.878 3.305 11.18 2.997 12.5 3C12.5 3 13 3 13 3C17.316 3.238 20.762 6.684 21 11C21 11 21 11.5 21 11.5Z']}]},
 users:{op:38,layers:[
 {...fixed(['M9 3C11.209 3 13 4.791 13 7C13 9.209 11.209 11 9 11C6.791 11 5 9.209 5 7C5 4.791 6.791 3 9 3Z']),p:[F(0,[16,16,0]),F(5,[16,17,0]),F(12,[16,14,0],.42),F(19,[16,16.4,0],.42),E(25,[16,16,0])]},
 {...fixed(['M17 21C17 21 17 19 17 19C17 16.791 15.209 15 13 15C13 15 5 15 5 15C2.791 15 1 16.791 1 19C1 19 1 21 1 21'],[13,25,0],[9,21,0]),s:[F(0,[100,100,100]),F(5,[104,96,100]),F(12,[98,102,100],.42),E(18,[100,100,100])]},
 {...fixed(['M16 3.13C17.77 3.583 19.008 5.178 19.008 7.005C19.008 8.832 17.77 10.427 16 10.88']),p:[F(0,[16,16,0],.42),F(4,[16,16,0]),F(9,[16,17,0]),F(16,[16,14,0],.42),F(23,[16,16.4,0],.42),E(29,[16,16,0])]},
 {...fixed(['M23 21C23 21 23 19 23 19C22.999 17.177 21.765 15.586 20 15.13'],[25,25,0],[21,21,0]),s:[F(0,[100,100,100],.42),F(4,[100,100,100]),F(9,[104,96,100]),F(16,[98,102,100],.42),E(22,[100,100,100])]}]},
 bookOpen:{op:44,layers:[{...fixed([pageRight]),s:page(2)},{...fixed([pageRight]),s:page(9)},fixed([pageLeft]),fixed([pageRight])]},
 image:{op:36,layers:[{...fixed(['M8.5 7C9.328 7 10 7.672 10 8.5C10 9.328 9.328 10 8.5 10C7.672 10 7 9.328 7 8.5C7 7.672 7.672 7 8.5 7Z'],[12.5,12.5,0],[8.5,8.5,0]),p:[F(0,[12.5,12.5,0]),F(5,[12.5,13.7,0]),F(13,[12.5,11.3,0],.42),F(20,[12.5,12.8,0],.42),E(26,[12.5,12.5,0])],s:[F(5,[100,100,100]),F(9,[85,85,100]),F(15,[118,118,100],.42),F(21,[95.5,95.5,100],.42),E(27,[100,100,100])]},fixed(['M21 15C21 15 16 10 16 10C16 10 5 21 5 21']),fixed(['M5 3C5 3 19 3 19 3C20.105 3 21 3.895 21 5C21 5 21 19 21 19C21 20.105 20.105 21 19 21C19 21 5 21 5 21C3.895 21 3 20.105 3 19C3 19 3 5 3 5C3 3.895 3.895 3 5 3Z'])]},
 grid:{op:40,layers:[{...fixed(['M3 3C3 3 10 3 10 3C10 3 10 10 10 10C10 10 3 10 3 10C3 10 3 3 3 3Z'],[10.5,10.5,0],[6.5,6.5,0]),s:scale(0)},{...fixed(['M14 3C14 3 21 3 21 3C21 3 21 10 21 10C21 10 14 10 14 10C14 10 14 3 14 3Z'],[21.5,10.5,0],[17.5,6.5,0]),s:scale(3)},{...fixed(['M14 14C14 14 21 14 21 14C21 14 21 21 21 21C21 21 14 21 14 21C14 21 14 14 14 14Z'],[21.5,21.5,0],[17.5,17.5,0]),s:scale(6)},{...fixed(['M3 14C3 14 10 14 10 14C10 14 10 21 10 21C10 21 3 21 3 21C3 21 3 14 3 14Z'],[10.5,21.5,0],[6.5,17.5,0]),s:scale(9)}]},
};
export type AssetIconName='messageCircle'|'users'|'bookOpen'|'image'|'grid';
function isAnimated(p:Prop):p is Frame[]{return Array.isArray(p)&&Array.isArray(p[0]);}
function format(type:string,v:number[]|number){const a=Array.isArray(v)?v:[v];return type==='scale'?`${a[0]/100} ${a[1]/100}`:type==='translate'?`${a[0]} ${a[1]}`:`${a[0]}`;}
function group(type:string,p:Prop,op:number,inside:string){const initial=isAnimated(p)?p[0][1]:p;let anim='';if(isAnimated(p)){
 const fs=p.slice();if(fs[0][0]>0)fs.unshift(F(0,fs[0][1]));if(fs[fs.length-1][0]<op)fs.push(E(op,fs[fs.length-1][1]));
 const values=fs.map(k=>format(type,k[1])).join(';');const times=fs.map(k=>k[0]/op).join(';');const splines=fs.slice(0,-1).map(k=>k[2]===null?'0 0 1 1':`${k[2]} ${k[3]} ${k[4]} ${k[5]}`).join(';');
 anim=`<animateTransform attributeName="transform" type="${type}" values="${values}" keyTimes="${times}" keySplines="${splines}" calcMode="spline" begin="indefinite" dur="${op/30}s" restart="always" fill="remove"/>`;
 }return `<g transform="${type}(${format(type,initial)})">${anim}${inside}</g>`;}
export function iconMarkup(name:AssetIconName){const a=assets[name];const layers=a.layers.slice().reverse().map(l=>group('translate',l.p,a.op,group('rotate',l.r,a.op,group('scale',l.s,a.op,`<g transform="translate(${-l.a[0]} ${-l.a[1]})">${l.sh.map(d=>`<path d="${d}"/>`).join('')}</g>`)))).join('');return `<svg class="ua-asset${name==='bookOpen'?' tab-reader':''}" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${layers}</svg>`;}
type MotionElement=SVGElement&{beginElement?:()=>void;endElement?:()=>void};
export function stopAsset(root:Element|null){root?.querySelectorAll<MotionElement>('animateTransform').forEach(a=>a.endElement?.());}
export function playAsset(root:Element|null){if(!root||document.hidden||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;root.querySelectorAll<MotionElement>('animateTransform').forEach(a=>a.beginElement?.());}
