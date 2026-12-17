/** P-B pure host-side policy. Not a model schema, renderer, scheduler or store. */
export type Role = 'reading'|'fixed-control'|'overview'|'narrative'|'environment'|'context-control';
export type Shape = 'entry'|'summary'|'full';
export interface Form { id: string; shape: Shape; width: number; height: number; hitWidth: number; hitHeight: number; }
export interface Category { id: string; displayType: string; authorized: boolean; essential?: boolean; hasInformation: boolean; forms: readonly Form[]; }
export interface Preference { hiddenObjects?: readonly string[]; hiddenTypes?: readonly string[]; chosen?: Readonly<Record<string,string>>; }
export interface Constraints { width: number; height: number; gap: number; maxRows?: 2|3; touchMin?: number; busy?: boolean; accessibilityChanged?: boolean; authorizedChanged?: boolean; previousIds?: readonly string[]; previousForms?: Readonly<Record<string,string>>; }
export interface Placement { id: string; formId: string; row: number; x: number; y: number; width: number; height: number; }
export type Result = { status:'ready'; placements:Placement[]; overflow:string[]; requiredOutside:string[]; hidden:string[]; empty:string[]; denied:string[]; rows:number; usedHeight:number } | { status:'defer'; reason:'interaction' } | { status:'invalidate'; reason:'authorization'|'accessibility' };
const positive=(x:number)=>Number.isFinite(x)&&x>0;
const idOK=(x:unknown): x is string=>typeof x==='string'&&x.trim().length>0&&x.length<=160&&!['__proto__','prototype','constructor'].includes(x);
const has=(o:object|undefined,k:string)=>!!o&&Object.prototype.hasOwnProperty.call(o,k);
function check(cats:readonly Category[], c:Constraints) {
  if(!positive(c.width)||!positive(c.height)||!Number.isFinite(c.gap)||c.gap<0||!positive(c.touchMin??44)||![2,3].includes(c.maxRows??3)) throw Error('invalid geometry');
  if(cats.length>120)throw Error('overview candidate limit');
  const ids=new Set<string>();
  for(const cat of cats){if(!idOK(cat.id)||!idOK(cat.displayType)||ids.has(cat.id)||cat.forms.length>8)throw Error('invalid category identity'); ids.add(cat.id);const fids=new Set<string>();for(const f of cat.forms){if(!idOK(f.id)||fids.has(f.id)||!['entry','summary','full'].includes(f.shape)||![f.width,f.height,f.hitWidth,f.hitHeight].every(positive)||f.hitWidth>f.width||f.hitHeight>f.height)throw Error('invalid form');fids.add(f.id)}}
}
/** Shared visibility rules for measured planning and existing CSS-owned layouts. */
export function categoryDisposition(cat:Pick<Category,'id'|'displayType'|'authorized'|'essential'|'hasInformation'>, p:Preference={}):'visible'|'denied'|'hidden'|'empty' {
  if(!cat.authorized)return 'denied';
  if(!cat.essential&&(p.hiddenObjects?.includes(cat.id)||p.hiddenTypes?.includes(cat.displayType)))return 'hidden';
  if(!cat.hasInformation&&!cat.essential)return 'empty';
  return 'visible';
}
/** Same order as the trusted host; no rank inferred from story content. */
export function planOverview(cats:readonly Category[], c:Constraints, p:Preference={}):Result {
  check(cats,c);
  // Host owns authorization and immediately removes revoked UI, even during gestures.
  if(c.authorizedChanged||c.previousIds?.some(id=>!cats.some(x=>x.id===id&&x.authorized)))return {status:'invalidate',reason:'authorization'};
  if(c.accessibilityChanged)return {status:'invalidate',reason:'accessibility'};
  if(c.busy)return {status:'defer',reason:'interaction'};
  const placements:Placement[]=[], overflow:string[]=[], requiredOutside:string[]=[], hidden:string[]=[], empty:string[]=[], denied:string[]=[];
  const touch=c.touchMin??44, maxRows=c.maxRows??3;
  let rowLimit:2|3=2;
  const route=(id:string)=>{(cats.find(x=>x.id===id)?.essential?requiredOutside:overflow).push(id)};
  const candidates: {id:string; options:Form[]; explicit:boolean}[]=[];
  for(const cat of cats){
    const disposition=categoryDisposition(cat,p);
    if(disposition==='denied'){denied.push(cat.id);continue;}
    if(disposition==='hidden'){hidden.push(cat.id);continue;}
    if(disposition==='empty'){empty.push(cat.id);continue;}
    const options=cat.forms.filter(f=>f.width<=c.width&&f.height<=c.height&&f.hitWidth>=touch&&f.hitHeight>=touch&&(cat.hasInformation||f.shape==='entry'));
    // Explicit player selection is not silently overridden. If unfit, expose via existing overflow route.
    const wanted=has(p.chosen,cat.id)?p.chosen![cat.id]:undefined;
    const chosen=wanted?options.find(f=>f.id===wanted):undefined;
    if(wanted&&!chosen){route(cat.id);continue;}
    const rank=(s:Shape)=>s==='full'?2:s==='summary'?1:0;
    options.sort((a,b)=>a.width*a.height-b.width*b.height||rank(a.shape)-rank(b.shape)||(a.id<b.id?-1:a.id>b.id?1:0));
    if(!options.length){route(cat.id);continue;}
    candidates.push({id:cat.id,options:chosen?[chosen]:options,explicit:!!chosen});
  }
  type Selected={id:string;form:Form};
  function pack(items:Selected[]):{places:Placement[];rows:number;height:number}|null {
    if(!items.length)return {places:[],rows:0,height:0};
    let row=0,x=0,y=0,rowHeight=0;const places:Placement[]=[];
    for(const item of items){const f=item.form;if(x&&x+f.width>c.width){y+=rowHeight+c.gap;row++;x=0;rowHeight=0;}if(row>=rowLimit||y+f.height>c.height)return null;places.push({id:item.id,formId:f.id,row,x,y,width:f.width,height:f.height});x+=f.width+c.gap;rowHeight=Math.max(rowHeight,f.height);}
    const height=y+rowHeight;return height<=c.height?{places,rows:row+1,height}:null;
  }
  const selected:Selected[]=[];
  // Two passes: include categories first, then spend remaining area on information-rich forms.
  for(const item of candidates){let added=false;const tryFit=()=>{for(const f of item.options){const next=[...selected,{id:item.id,form:f}];if(pack(next)){selected.push({id:item.id,form:f});return true;}}return false;};added=tryFit();if(!added&&rowLimit<maxRows){rowLimit=3;added=tryFit();if(!added)rowLimit=2;}if(!added)route(item.id);}
  for(let i=0;i<selected.length;i++){const s=selected[i],candidate=candidates.find(x=>x.id===s.id)!;if(candidate.explicit)continue;
    const rank=(f:Form)=>f.shape==='full'?2:f.shape==='summary'?1:0;
    const previous=has(c.previousForms,s.id)?c.previousForms![s.id]:undefined;
    const better=candidate.options.filter(f=>rank(f)>rank(s.form)).sort((a,b)=>rank(b)-rank(a)||Number(b.id===previous)-Number(a.id===previous)||a.width*a.height-b.width*b.height);
    for(const f of better){const next=selected.map((x,j)=>j===i?{id:x.id,form:f}:x);if(pack(next)){selected[i]=next[i];break;}}
  }
  const result=pack(selected)!;placements.push(...result.places);
  return {status:'ready',placements,overflow,requiredOutside,hidden,empty,denied,rows:result.rows,usedHeight:result.height};
}
/** Translate stable host-authored form identity to the *existing* Vue/K3 Levels index. Never change bound state. */
export function levelIndex(formIds:readonly string[], selected:string):number|null {
  if(!formIds.length||formIds.some(x=>!idOK(x))||new Set(formIds).size!==formIds.length)return null;
  const i=formIds.indexOf(selected);return i<0?null:i;
}
export type Evidence = { kind:'number'; value:number }|{ kind:'series'; points:readonly number[] }|{ kind:'relation'; nodes:readonly string[]; edges:readonly (readonly [string,string])[] }|{ kind:'text'; value:string }|{ kind:'none' };
/** Vue Levels accepts labels/children and index. Only unbound local levels may use this suggestion. */
export function suggestLocalLevel(node:{type:string;props?:Record<string,unknown>;bind?:Record<string,unknown>;children?:readonly {id?:string}[]},selected:string):number|null {
  if(node.type!=='Levels'||has(node.bind,'index')||!Array.isArray(node.props?.labels)||!node.children||node.props.labels.length!==node.children.length)return null;
  const ids=node.children.map(x=>x.id);if(!ids.every(idOK))return null;return levelIndex(ids,selected);
}
/** Evidence must be already authorized by host visibleFacts. This is not an authorization boundary. */
export function informationMark(e:Evidence):'metric'|'trend'|'network'|'summary'|'entry' {
  switch(e.kind){case 'number':return Number.isFinite(e.value)?'metric':'entry';case 'series':return e.points.length>=2&&e.points.every(Number.isFinite)?'trend':e.points.length===1&&Number.isFinite(e.points[0])?'metric':'entry';case 'relation':return e.nodes.every(idOK)&&new Set(e.nodes).size===e.nodes.length&&e.edges.length>0&&e.edges.every(([a,b])=>a!==b&&e.nodes.includes(a)&&e.nodes.includes(b))?'network':'entry';case 'text':return e.value.trim()?'summary':'entry';default:return 'entry';}
}
/** No tokens are written. Renderer consumes existing J / host theme and P-A opt-ins. */
export function materialIntent(role:Role, opts:{reducedTransparency?:boolean; contrastVerified?:boolean; opticalAvailable?:boolean; performanceOK?:boolean}={}):'inherit'|'solid'|'tonal'|'optical-candidate' {
  if(role==='reading'||role==='narrative'||role==='environment')return 'inherit';
  if(role==='overview')return 'tonal';
  if(!opts.reducedTransparency&&opts.contrastVerified===true&&opts.opticalAvailable===true&&opts.performanceOK===true)return 'optical-candidate';
  return 'solid';
}
