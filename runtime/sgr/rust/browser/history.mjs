// Browser reference for Rust history.rs. Not a second production authority.
export class HeightIndex {
  constructor(){this.h=[];this.t=[]}
  get len(){return this.h.length}
  prefix(n){let i=Math.min(n,this.len),s=0;while(i>0){s+=this.t[i-1];i-=i&-i}return s}
  height(i){return this.h[i]}
 get total(){return this.prefix(this.len)}
  valid(h){if(!Number.isInteger(h)||h<24||h>100000)throw Error('height')}
  push(h){this.valid(h);if(this.len>=100000)throw Error('capacity');let n=this.len+1;this.t.push(this.prefix(n-1)-this.prefix(n-(n&-n))+h);this.h.push(h);return n-1}
  measure(i,h){this.valid(h);if(!Number.isInteger(i)||i<0||i>=this.len)throw Error('index');let d=h-this.h[i];for(let n=i+1;n<=this.len;n+=n&-n)this.t[n-1]+=d;this.h[i]=h}
  locate(y){let i=0,s=0,k=1;while(k<=this.len/2)k*=2;for(;k>0;k=Math.floor(k/2)){let n=i+k;if(n<=this.len&&s+this.t[n-1]<=y){s+=this.t[n-1];i=n}}return i}
  window(y,v,o){if(!this.len||v<=0||y>=this.total)return [this.len,this.len];return [this.locate(Math.max(0,y-o)),Math.min(this.len,this.locate(Math.min(this.total,y+v+o)-1)+1)]}
  anchor(y){let i=this.locate(y);return i<this.len?{i,offset:y-this.prefix(i)}:null}
  restore(a){return a?this.prefix(a.i)+Math.min(a.offset,this.h[a.i]-1):null}
}
// A view owns only mounted projections. Records and draft ownership stay with the host.
export class HistoryView {
 constructor(view,canvas,make,options={}){this.view=view;this.canvas=canvas;this.make=make;this.overscan=options.overscan??500;this.estimate=options.estimate??260;this.index=options.index??new HeightIndex();this.mounted=new Map();this.drafts=new Map();this.faults=new Map();this.onFault=options.onFault??(()=>{});this.failed=false;this.frame=0;this.disposed=false;this.mountCount=0;this.onScroll=()=>this.schedule();view.addEventListener('scroll',this.onScroll,{passive:true});this.onFocus=()=>this.schedule();canvas.addEventListener('focusout',this.onFocus);this.nativeObserver=typeof globalThis.ResizeObserver==='function'&&!options.forceMeasureFallback;this.ro=this.nativeObserver?new ResizeObserver(entries=>this.guard(()=>this.measure(entries))):{observe(){},unobserve(){},disconnect(){}};this.viewportObserver=this.nativeObserver?new ResizeObserver(()=>this.schedule()):{observe(){},disconnect(){}};this.viewportObserver.observe(view);this.onResize=()=>this.schedule();if(!this.nativeObserver)window.addEventListener('resize',this.onResize);}
 append(count=1){if(!Number.isInteger(count)||count<0||count>100000-this.index.len)throw Error('capacity');for(let i=0;i<count;i++)this.index.push(this.estimate);this.canvas.style.height=`${this.index.total}px`;this.schedule()}
 report(i,stage){try{this.onFault({row:i,stage})}catch{}}
 guard(fn){if(this.failed||this.disposed)return;try{return fn()}catch{this.failed=true;this.view.dataset.historyFailed='true';this.report(null,'geometry')}}
 quarantine(i,stage){if(!this.faults.has(i)){this.faults.set(i,stage);this.report(i,stage)}}
 fallback(el,i){el.replaceChildren();el.dataset.fault='true';const msg=document.createElement('p');msg.setAttribute('role','status');msg.textContent=`第 ${i+1} 轮暂无法显示，原始记录未被修改。`;el.append(msg)}
 schedule(){if(!this.disposed&&!this.failed&&!this.frame)this.frame=requestAnimationFrame(()=>{this.frame=0;this.guard(()=>this.render())})}
 measure(entries){if(this.disposed||this.failed)return;const a=this.index.anchor(Math.floor(this.view.scrollTop));let changed=false;for(const e of entries){const i=Number(e.target.dataset.historyIndex);if(this.mounted.get(i)?.el!==e.target)continue;let h=Math.max(24,Math.ceil(e.borderBoxSize?.[0]?.blockSize??e.target.getBoundingClientRect().height));if(!Number.isFinite(h)||h>100000){const m=this.mounted.get(i);if(m.projection){try{const d=m.projection.snapshotDrafts();if(d.length)this.drafts.set(i,d)}catch{}}this.quarantine(i,'height');this.fallback(m.el,i);m.projection=null;h=Math.max(24,Math.min(100000,Math.ceil(m.el.getBoundingClientRect().height)||this.estimate))}if(h!==this.index.height(i)){this.index.measure(i,h);changed=true}}if(changed){this.canvas.style.height=`${this.index.total}px`;for(const [i,m] of this.mounted)m.el.style.top=`${this.index.prefix(i)}px`;if(a)this.view.scrollTop=this.index.restore(a);this.schedule()}}
 render(){if(this.disposed||this.failed)return;const [s,e]=this.index.window(Math.floor(this.view.scrollTop),Math.ceil(this.view.clientHeight),this.overscan);const wanted=new Set();for(let i=s;i<e;i++)wanted.add(i);for(const [i,m] of this.mounted){if(m.el.contains(document.activeElement))wanted.add(i);if(!wanted.has(i)){if(m.projection){try{const d=m.projection.snapshotDrafts();if(d.length)this.drafts.set(i,d);else this.drafts.delete(i)}catch{this.quarantine(i,'draft-snapshot')}}this.ro.unobserve(m.el);m.el.remove();this.mounted.delete(i)}}for(const i of wanted){if(this.mounted.has(i))continue;const el=document.createElement('section');el.className='history-row';el.dataset.historyIndex=String(i);el.style.top=`${this.index.prefix(i)}px`;let projection=null;if(this.faults.has(i)){this.fallback(el,i)}else{try{projection=this.make(el,i);projection.restoreDrafts(this.drafts.get(i)??[])}catch{this.quarantine(i,'projection');this.fallback(el,i);projection=null}}const before=[...this.canvas.children].find(x=>Number(x.dataset.historyIndex)>i);this.canvas.insertBefore(el,before??null);this.mounted.set(i,{el,projection});this.mountCount++;this.ro.observe(el)}
 this.canvas.dataset.mounted=String(this.mounted.size);if(!this.nativeObserver)this.measure([...this.mounted.values()].map(m=>({target:m.el})));
 }
 retry(i){if(this.failed||!this.faults.has(i))return false;const m=this.mounted.get(i);if(m){this.ro.unobserve(m.el);m.el.remove();this.mounted.delete(i)}this.faults.delete(i);this.schedule();return true}
 jump(i){if(!Number.isInteger(i)||i<0||i>=this.index.len)throw Error('index');this.view.scrollTop=this.index.prefix(i);this.guard(()=>this.render())}
 dispose(){if(this.disposed)return;this.disposed=true;cancelAnimationFrame(this.frame);this.ro.disconnect();this.viewportObserver.disconnect();this.view.removeEventListener('scroll',this.onScroll);this.canvas.removeEventListener('focusout',this.onFocus);this.canvas.replaceChildren();this.mounted.clear();this.drafts.clear();this.faults.clear();window.removeEventListener('resize',this.onResize);this.index.dispose?.()}
}

// Optional actual WASM geometry adapter. Construct with compiled HistoryGeometry.
// No fallback inside the adapter; host chooses one index at construction.
export class WasmHistoryIndex {
 constructor(core){this.core=core}
 get len(){return this.core.len()}
 get total(){return Number(this.core.total())}
 height(i){return this.core.height(i)}
 prefix(i){return Number(this.core.prefix(i))}
 push(h){return this.core.push(h)}
 measure(i,h){return this.core.measure(i,h)}
 locate(y){return this.core.locate(BigInt(y))}
 window(y,v,o){return Array.from(this.core.window(BigInt(y),BigInt(v),BigInt(o)))}
 anchor(y){const a=this.core.anchor(BigInt(y));return a.length?{i:a[0],offset:a[1]}:null}
 restore(a){return a?Number(this.core.restore(a.i,a.offset)):null}
 dispose(){this.core.free()}
}
