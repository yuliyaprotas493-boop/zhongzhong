// SGR R10 experimental DOM receiver. No model HTML, CSS, scripts or action eval.
// A packet is preflighted against a small overlay, then applied synchronously.
// Unexpected DOM exception is fail-stop: never ACK, discard this projection.
const tags={Group:'section',Row:'div',Column:'div',Text:'p',Title:'h3',Caption:'small',Quote:'blockquote',Emphasis:'strong',Label:'span',Toggle:'label',Table:'table',TableHead:'tr',TableRow:'tr',TableHeader:'th',TableCell:'td',Chart:'div',Bar:'div',Map:'div',MapPoint:'button',MapRoute:'div',Choice:'div',Option:'button',Range:'label',Stat:'div'};
const containers=new Set(['Group','Row','Column','Table','TableHead','TableRow','Chart','Map','Choice']);
const isId=x=>Number.isInteger(x)&&x>0&&x<=0xffffffff;
const decimal=x=>typeof x==='string'&&/^(0|[1-9]\d{0,19})$/.test(x)&&BigInt(x)<=18446744073709551615n;
const must=(v,msg='invalid packet')=>{if(!v)throw new Error(msg)};

const richLeaves=new Set(['Bar','MapPoint','MapRoute','Option','Range','Stat']);
const restricted={TableHead:'Table',TableRow:'Table',TableHeader:'TableHead',TableCell:'TableRow',Bar:'Chart',MapPoint:'Map',MapRoute:'Map',Option:'Choice'};
const specialized=new Set(['Table','TableHead','TableRow','Chart','Map','Choice']);
const textOK=x=>typeof x==='string'&&x.length>0&&x.length<=160;
const finite=(x,min,max)=>Number.isInteger(x)&&x>=min&&x<=max;
function validData(kind,d){
 if(!richLeaves.has(kind)) return d===undefined||d===null;
 if(!d||typeof d!=='object'||Array.isArray(d))return false;
 const keys={Bar:['label','value','max'],MapPoint:['label','note','x','y'],MapRoute:['x1','y1','x2','y2'],Option:['label'],Range:['label','min','max','value'],Stat:['label','value','unit']}[kind];
 if(Object.keys(d).length!==keys.length||!keys.every(k=>Object.hasOwn(d,k)))return false;
 switch(kind){
 case 'Bar':return textOK(d.label)&&finite(d.max,1,1000000)&&finite(d.value,0,d.max);
 case 'MapPoint':return textOK(d.label)&&textOK(d.note)&&finite(d.x,8,92)&&finite(d.y,8,92);
 case 'MapRoute':return ['x1','y1','x2','y2'].every(k=>finite(d[k],0,100));
 case 'Option':return textOK(d.label);
 case 'Range':return textOK(d.label)&&Number.isInteger(d.min)&&Number.isInteger(d.max)&&finite(d.min,0,1000)&&finite(d.max,d.min+1,1000)&&Number.isInteger(d.value)&&finite(d.value,d.min,d.max);
 case 'Stat':return textOK(d.label)&&finite(d.value,0,1000000)&&textOK(d.unit);
 }
}
function elText(tag,cls,text){const e=document.createElement(tag);e.className=cls;e.textContent=text;return e;}
// Per-parent selection index; never scan all sibling elements on input.
const selectedByParent=new WeakMap();
function selectLocal(parent,el){
 const prior=selectedByParent.get(parent);
 if(prior===el)return;
 if(prior)prior.setAttribute('aria-pressed','false');
 el.setAttribute('aria-pressed','true');selectedByParent.set(parent,el);
}
function localNote(el,message){const scope=el.closest('[data-sgr-scope]');const note=scope?scope.querySelector('[data-sgr-note]'):el.ownerDocument.querySelector('#local-note');if(note)note.textContent=message;}
function setupRich(n,p,parent){
 const e=n.el,d=p.data;
 if(p.kind==='TableHeader'){e.scope='col';return false;}
 if(p.kind==='Map'){e.setAttribute('aria-label','示意路线图');return true;}
 if(p.kind==='Choice'){e.setAttribute('role','group');e.setAttribute('aria-label','本地行动草稿');return true;}
 if(!richLeaves.has(p.kind))return false;
 if(p.kind==='Bar'){
  const top=document.createElement('div');top.className='bar-label';top.append(elText('span','',d.label),elText('span','bar-number',`${d.value}/${d.max}`));
  const track=document.createElement('div');track.className='bar-track';const fill=document.createElement('div');fill.className='bar-fill';fill.style.width=`${100*d.value/d.max}%`;track.append(fill);e.append(top,track);e.setAttribute('role','img');e.setAttribute('aria-label',`${d.label} ${d.value}/${d.max}`);
 }else if(p.kind==='MapRoute'){
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),line=document.createElementNS(ns,'line');svg.setAttribute('viewBox','0 0 100 100');svg.setAttribute('preserveAspectRatio','none');svg.setAttribute('aria-hidden','true');for(const k of ['x1','y1','x2','y2'])line.setAttribute(k,String(d[k]));line.setAttribute('vector-effect','non-scaling-stroke');svg.append(line);e.append(svg);
 }else if(p.kind==='MapPoint'){
  e.type='button';e.style.left=`${d.x}%`;e.style.top=`${d.y}%`;e.append(elText('i','map-dot',''),elText('span','map-label',d.label));e.setAttribute('aria-pressed','false');e.addEventListener('click',()=>{selectLocal(parent,e);localNote(e,`${d.label} · ${d.note}`);});
 }else if(p.kind==='Option'){
  e.type='button';e.textContent=d.label;e.setAttribute('aria-pressed','false');e.addEventListener('click',()=>{selectLocal(parent,e);localNote(e,`行动草稿：${d.label}（未提交剧情）`);});
 }else if(p.kind==='Range'){
  const top=document.createElement('div');top.className='range-top';const val=elText('output','range-value',String(d.value));top.append(elText('span','',d.label),val);const input=document.createElement('input');input.type='range';input.min=d.min;input.max=d.max;input.value=d.value;n.initialRange=String(d.value);input.setAttribute('aria-label',d.label);input.addEventListener('input',()=>{val.value=input.value;});e.append(top,input);
 }else if(p.kind==='Stat'){
  const value=elText('strong','stat-value',String(d.value));const unit=elText('span','stat-unit',d.unit);const line=document.createElement('div');line.append(value,unit);e.append(elText('small','stat-label',d.label),line);
 }
 return true;
}

export class Projection {
  constructor(root,epoch,edit=()=>{}){must(decimal(epoch)&&epoch!=='0');this.root=root;this.epoch=epoch;this.cursor=0n;this.generations=new Map();this.cells=new Map();this.bindings=new Map();this.edit=edit;this.broken=false;}
  receive(packet){
    must(!this.broken,'projection failed');const {stamp}=packet;must(stamp?.epoch===this.epoch&&decimal(stamp.seq),'epoch/stamp');const seq=BigInt(stamp.seq);if(seq<=this.cursor)return 'duplicate';must(seq===this.cursor+1n,'gap');
    // This adapter covers generation-local trees + local boolean cells only.
    must(packet.topology===null,'persistent topology adapter not installed');must(Array.isArray(packet.frames)&&Array.isArray(packet.state));
    // Same-node append-only hot path. Validate the entire packet before writes.
    // Mixed packets retain the original transactional overlay.
    if(packet.state.length===0&&packet.frames.length===1){
      const f=packet.frames[0];
      if(decimal(f.generation)&&f.generation!=='0'&&Array.isArray(f.patches)&&f.patches.length&&f.patches[0].op==='append'){
        const id=f.patches[0].id;
        let same=true,delta='',units=0;
        for(const p of f.patches){
          if(p.op!=='append'||p.id!==id){same=false;break;}
          must(typeof p.text==='string'&&p.text.length>0,'append');
          units+=p.text.length;must(units<=2000,'append');delta+=p.text;
        }
        if(same){
          const g=this.generations.get(f.generation),n=g?.nodes.get(id);
          must(g?.status==='active'&&n&&!n.closed&&!containers.has(n.kind)&&n.kind!=='Toggle'&&!richLeaves.has(n.kind)&&n.units+units<=2000,'append');
          try{n.text.appendData(delta);n.units+=units;this.cursor=seq;return 'applied';}
          catch(e){this.broken=true;throw e;}
        }
      }
    }
    const shadows=new Map(),cellChanges=new Map();
    const shadow=g=>{if(!shadows.has(g)){const old=this.generations.get(g);shadows.set(g,{old,status:old?.status??'active',nodes:new Map(),seen:old?.nodes.size??0,open:old?.open??0});}return shadows.get(g)};
    const get=(s,id)=>s.nodes.get(id)??s.old?.nodes.get(id);
    const touch=(s,id)=>{const n=get(s,id);must(n,'unknown node');if(!s.nodes.has(id))s.nodes.set(id,{...n});return s.nodes.get(id)};
    for(const c of packet.state){must(isId(c.field)&&c.owner==='Player'&&typeof c.value==='boolean'&&decimal(c.version)&&!cellChanges.has(c.field),'unsupported cell');const old=this.cells.get(c.field);must(!old||BigInt(c.version)>BigInt(old.version),'stale cell');cellChanges.set(c.field,c)}
    for(const f of packet.frames){must(decimal(f.generation)&&f.generation!=='0'&&Array.isArray(f.patches));const s=shadow(f.generation);for(const p of f.patches){must(s.status==='active','terminal generation');if(p.op==='mount'){
      must(isId(p.id)&&!get(s,p.id)&&Object.hasOwn(tags,p.kind)&&++s.seen<=120,'mount');let depth=1;
      if(p.parent!==null){must(isId(p.parent));const n=touch(s,p.parent);must(containers.has(n.kind)&&!n.closed,'parent');must(restricted[p.kind]?restricted[p.kind]===n.kind:!specialized.has(n.kind),'typed parent');n.openChildren++;depth=n.depth+1;}else must(!restricted[p.kind],'required parent');must(depth<=10);must(validData(p.kind,p.data),'typed data');
      if(p.kind==='Toggle'){const b=p.binding;must(b&&isId(b.field)&&typeof b.label==='string'&&b.label.length>0&&b.label.length<=200&&typeof b.value==='boolean'&&decimal(b.version),'binding');}else must(p.binding===null,'binding');
      s.open++;s.nodes.set(p.id,{kind:p.kind,parent:p.parent,depth,closed:false,openChildren:0,units:0,binding:p.binding});
    }else if(p.op==='append'){const n=touch(s,p.id);must(!n.closed&&!containers.has(n.kind)&&n.kind!=='Toggle'&&!richLeaves.has(n.kind)&&typeof p.text==='string'&&p.text.length>0&&n.units+p.text.length<=2000,'append');n.units+=p.text.length;
    }else if(p.op==='close'){const n=touch(s,p.id);must(!n.closed&&n.openChildren===0,'close');n.closed=true;s.open--;if(n.parent!==null)touch(s,n.parent).openChildren--;
    }else if(p.op==='commit'){must(s.seen>0&&s.open===0,'unfinished');s.status='committed';
    }else if(p.op==='abort'){s.status='aborted';}else throw new Error('unknown patch');}}
    try{
      for(const c of cellChanges.values()){this.cells.set(c.field,c);this.refresh(c.field)}
      for(const f of packet.frames){let g=this.generations.get(f.generation);if(!g){const el=document.createElement('article');el.dataset.generation=f.generation;this.root.append(el);g={el,nodes:new Map(),status:'active',open:0};this.generations.set(f.generation,g)}
        for(const p of f.patches){if(p.op==='mount'){
          const el=document.createElement(tags[p.kind]);el.className='sgr-'+p.kind.toLowerCase();el.dataset.id=String(p.id);const n={...shadows.get(f.generation).nodes.get(p.id),el};
          if(p.kind==='Toggle'){const b=p.binding;const input=document.createElement('input');input.type='checkbox';input.disabled=true;el.append(input,document.createTextNode(b.label));n.input=input;const old=this.cells.get(b.field);if(!old||BigInt(old.version)<BigInt(b.version))this.cells.set(b.field,{field:b.field,value:b.value,version:b.version});(this.bindings.get(b.field)??this.bindings.set(b.field,new Set()).get(b.field)).add(n);input.addEventListener('change',()=>{const c=this.cells.get(b.field);input.checked=c.value;if(g.status==='committed')this.edit(b.field,c.version,!c.value)});this.refresh(b.field);}
          else {const handled=setupRich(n,p,p.parent===null?g.el:g.nodes.get(p.parent).el);if(!handled&&!containers.has(p.kind)){n.text=document.createTextNode('');el.append(n.text)}}
          g.nodes.set(p.id,n);(p.parent===null?g.el:g.nodes.get(p.parent).el).append(el);
        }else if(p.op==='append'){g.nodes.get(p.id).text.appendData(p.text)}else if(p.op==='commit'){g.status='committed';for(const n of g.nodes.values())if(n.input)n.input.disabled=false;}else if(p.op==='abort'){g.status='aborted';for(const n of g.nodes.values())if(n.binding){const set=this.bindings.get(n.binding.field);set?.delete(n);if(set?.size===0)this.bindings.delete(n.binding.field)}g.nodes.clear();g.el.remove();}}
      }
      for(const [id,s] of shadows){const g=this.generations.get(id);g.open=s.open;if(g.status==='aborted')continue;for(const [nid,m] of s.nodes){const n=g.nodes.get(nid);Object.assign(n,{closed:m.closed,openChildren:m.openChildren,units:m.units});}}
      this.cursor=seq;return 'applied';
    }catch(e){this.broken=true;throw e}
  }
  // Local presentation drafts only; authoritative bound toggles are not archived here.
  snapshotDrafts(){
    const drafts=[];
    for(const [generation,g] of this.generations){
      must(g.status==='committed','archive requires committed generations');
      for(const [id,n] of g.nodes){
        must(!n.binding,'bound state needs host authority');
        if((n.kind==='Option'||n.kind==='MapPoint')&&n.el.getAttribute('aria-pressed')==='true')drafts.push({generation,id,kind:n.kind});
        if(n.kind==='Range'&&n.el.querySelector('input').value!==n.initialRange)drafts.push({generation,id,kind:n.kind,value:n.el.querySelector('input').value});
      }
    }return drafts;
  }
  restoreDrafts(drafts){
    for(const d of drafts){const g=this.generations.get(d.generation),n=g?.nodes.get(d.id);must(g?.status==='committed'&&n?.kind===d.kind,'draft identity');
      if(d.kind==='Option'||d.kind==='MapPoint')selectLocal(n.parent===null?g.el:g.nodes.get(n.parent).el,n.el);
      else if(d.kind==='Range'){const input=n.el.querySelector('input');must(typeof d.value==='string'&&/^[0-9]+$/.test(d.value)&&Number(d.value)>=Number(input.min)&&Number(d.value)<=Number(input.max),'draft value');input.value=d.value;n.el.querySelector('output').value=input.value;}
      else throw new Error('unsupported draft');
    }
  }
  refresh(field){const c=this.cells.get(field);for(const n of this.bindings.get(field)??[])n.input.checked=c.value;}
}
