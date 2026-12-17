"""Read-only browser geometry for one GenUI response; no focus, input or scrolling.

sight(page, rootLocator, marks=("exact visible phrase",)) returns marks by phrase,
control centers, peer overlaps, and separate raw/painted horizontal overflow.
Only visible peers in the same layout/stacking layer are compared. A finding
is evidence for the caller's gate, not a universal aesthetics score.
"""
READ = r"""
(root, phrases) => {
  const doc=root.ownerDocument, win=doc.defaultView, html=doc.documentElement;
  const group=root.closest('.assistant-group'), feed=root.closest('.feed');
  const hidden='[hidden],[aria-hidden="true"]';
  const occluder='.composer,.composer-wrap,.tabbar';
  const controls='button,input:not([type="hidden"]),select,textarea,summary,a[href],[role="button"],[role="slider"],[role="tab"],[role="checkbox"],[role="radio"],[role="switch"],[role="combobox"],[role="spinbutton"],[role="listbox"]';
  const layouts='.g-composition,.story-composition,.g-column,.g-row,.g-flow,.g-grid,.g-switch-panel';
  const TOL=2, MAX=140;
  const style=new WeakMap(), boxes=new WeakMap(), obscure=new WeakMap();
  const css=e=>{if(!style.has(e))style.set(e,win.getComputedStyle(e));return style.get(e)};
  const box=e=>{if(!boxes.has(e))boxes.set(e,e.getBoundingClientRect());return boxes.get(e)};
  const px=n=>Number.isFinite(n)?Math.round(n*100)/100:null;
  const rect=(left,top,right,bottom)=>({left,top,right,bottom,width:right-left,height:bottom-top});
  const pack=b=>b?Object.fromEntries(['left','top','right','bottom','width','height'].map(k=>[k,px(b[k])])):null;
  const mix=(a,b,x=true,y=true)=>rect(x?Math.max(a.left,b.left):a.left,y?Math.max(a.top,b.top):a.top,
    x?Math.min(a.right,b.right):a.right,y?Math.min(a.bottom,b.bottom):a.bottom);
  const positive=b=>b&&b.width>.2&&b.height>.2;
  const at=(b,x,y)=>x>=b.left&&x<b.right&&y>=b.top&&y<b.bottom;
  const outX=(b,r)=>Math.max(0,r.left-b.left,b.right-r.right);
  const crop=(b,r)=>b.left<r.left-TOL||b.right>r.right+TOL||b.top<r.top-TOL||b.bottom>r.bottom+TOL;
  const who=e=>e?{tag:e.localName,classes:[...e.classList].slice(0,5).join(' '),
    ...(e.getAttribute('role')?{role:e.getAttribute('role')}:{}),
    ...(e.getAttribute('aria-label')?{label:e.getAttribute('aria-label').slice(0,130)}:{})}:null;
  const viewport=rect(win.visualViewport?.offsetLeft??0,win.visualViewport?.offsetTop??0,
    (win.visualViewport?.offsetLeft??0)+(win.visualViewport?.width??html.clientWidth),
    (win.visualViewport?.offsetTop??0)+(win.visualViewport?.height??html.clientHeight));
  const port=e=>{
    const b=box(e);
    if(!e.clientWidth||!e.clientHeight||!e.offsetWidth||!e.offsetHeight)return b;
    const sx=b.width/e.offsetWidth,sy=b.height/e.offsetHeight;
    const l=b.left+e.clientLeft*sx,t=b.top+e.clientTop*sy;
    return rect(l,t,l+e.clientWidth*sx,t+e.clientHeight*sy);
  };
  function gone(e){
    if(!e||e.nodeType!==1)return false;
    if(!obscure.has(e)){
      const s=css(e);
      obscure.set(e,e.matches(hidden)||s.display==='none'||s.contentVisibility==='hidden'||parseFloat(s.opacity)<=.01||gone(e.parentElement));
    }
    return obscure.get(e);
  }
  const rendered=e=>!gone(e)&&css(e).visibility==='visible';
  const clipped=s=>/^(scroll|auto|overlay|hidden|clip)$/.test(s);
  const rail=e=>/^(scroll|auto|overlay)$/.test(css(e).overflowX)&&e.scrollWidth>e.clientWidth+TOL;
  function clipFor(e,audit=false){
    let b=audit?rect(-Infinity,viewport.top,Infinity,viewport.bottom):viewport;
    let localRail=false, masked=false;
    for(let p=e.parentElement;p;p=p.parentElement){
      if(p===html&&!audit) continue;
      const s=css(p), shell=p===html||p===doc.body||p===group||p===feed;
      const localPort=p!==root||p.matches('.g-table-scroll,.g-chart-scroll,.g-page-rail');
      const inRail=!shell&&localPort&&rail(p);
      localRail ||= inRail;
      const outer=shell||p===root||p.contains(root);
      const paint=/(?:^| )(?:paint|strict|content)(?: |$)/.test(s.contain);
      const x=(paint||clipped(s.overflowX))&&(!audit||!outer||inRail);
      const y=paint||clipped(s.overflowY)||p===feed;
      if(x||y){
        const q=port(p);
        if(y&&(b.top<q.top||b.bottom>q.bottom)||x&&(b.left<q.left||b.right>q.right)) masked=true;
        b=mix(b,q,x,y);
      }
    }
    return {b,localRail,masked};
  }
  const visibleBox=e=>mix(box(e),clipFor(e).b);
  const overlayHit=e=>{
    const a=e?.closest(occluder);
    if(!a||!rendered(a))return null;
    // An empty transparent composer wrapper is only a geometric candidate.
    if(a.matches('.composer-wrap')&&!a.matches('.composer,.tabbar')&&
       /^(transparent|rgba\(.*?,\s*0\))$/.test(css(a).backgroundColor))return null;
    return a;
  };
  const overlayNodes=[...doc.querySelectorAll(occluder)].filter(e=>rendered(e)&&positive(visibleBox(e)));
  const overlays=overlayNodes.map(e=>({element:who(e),rect:pack(visibleBox(e)),background:css(e).backgroundColor}));
  function hitAt(e,x,y,label=false){
    if(!at(viewport,x,y))return {kind:'offscreen',element:null};
    const hit=doc.elementFromPoint(x,y), ov=overlayHit(hit);
    const matches=hit===e||e.contains(hit)||(label&&hit?.closest('label')?.control===e);
    return {kind:matches?'target':ov?'overlay':hit?.contains(e)?'ancestor':'other',element:who(hit),overlay:who(ov)};
  }
  function glyph(e,r){
    if(!positive(r))return {state:'no-ink',rect:pack(r)};
    const clip=clipFor(e), b=mix(r,clip.b), view=mix(r,viewport);
    const point=positive(b)?[(b.left+b.right)/2,(b.top+b.bottom)/2]:null;
    const hits=point?[[.5,.5],[.15,.18],[.85,.18],[.15,.82],[.85,.82]]
      .map(([dx,dy])=>hitAt(e,b.left+dx*b.width,b.top+dy*b.height)):[];
    const overlap=overlayNodes.filter(o=>positive(mix(b,visibleBox(o)))).map(who);
    const covered=hits.find(h=>h.kind==='overlay');
    return {state:!positive(view)?'offscreen':!point?(clip.localRail?'rail-clipped':'clipped'):
        covered?'covered':crop(r,clip.b)?'partial':'visible',
      rect:pack(r),visibleRect:positive(b)?pack(b):null,hit:hits[0]??null,cover:covered?.overlay??null,
      overlayCandidates:overlap,domOutsideViewport:crop(r,viewport),domOutsideFeed:feed?crop(r,port(feed)):null};
  }
  const markRanks={visible:7,partial:6,covered:5,clipped:4,'rail-clipped':3,offscreen:2,'no-ink':1};
  function marks(){
    if(!phrases.length||!group)return Object.fromEntries(phrases.map(key=>[key,{state:'missing',count:0}]));
    const walker=doc.createTreeWalker(group,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT,{acceptNode(n){
      if(n.nodeType===1){
        if(n.matches('svg,canvas,script,style,template,noscript')||gone(n)||n.matches('.assistant-group'))return NodeFilter.FILTER_REJECT;
        return n.localName==='br'?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_SKIP;
      }
      return n.data&&rendered(n.parentElement)?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_SKIP;
    }});
    const inline=e=>/^(inline|contents|ruby)/.test(css(e).display);
    const runs=[];let current;
    for(let n=walker.nextNode();n;n=walker.nextNode()){
      if(n.nodeType!==3){current=null;continue}
      let block=n.parentElement;
      while(block!==group&&inline(block))block=block.parentElement;
      if(current?.block!==block){current={block,s:'',pieces:[]};runs.push(current)}
      const i=current.s.length;current.s+=n.data;current.pieces.push({i,z:current.s.length,n});
    }
    const segment=typeof Intl.Segmenter==='function'?new Intl.Segmenter(undefined,{granularity:'grapheme'}):null;
    const glyphAt=(run,a,z)=>{
      const first=run.pieces.find(n=>n.i<=a&&a<n.z);
      const last=run.pieces.find(n=>n.i<z&&z<=n.z);
      if(!first||!last)return {state:'no-ink',rect:null};
      const r=doc.createRange();r.setStart(first.n,a-first.i);r.setEnd(last.n,z-last.i);
      const boxes=[...r.getClientRects()].filter(positive);
      return glyph(first.n.parentElement,boxes[0]??r.getBoundingClientRect());
    };
    return Object.fromEntries(phrases.map(phrase=>{
      const g=segment?[...segment.segment(phrase)].map(p=>p.segment):Array.from(phrase);
      let n=0,best=null,rank=-Infinity;
      const occurrences=[];
      for(const run of runs)for(let i=run.s.indexOf(phrase);i>=0;i=run.s.indexOf(phrase,i+1)){
        n++;
        const start=glyphAt(run,i,i+g[0].length), z=i+phrase.length;
        const end=g.length===1?start:glyphAt(run,z-g.at(-1).length,z);
        const state=markRanks[start.state]<=markRanks[end.state]?start.state:end.state;
        const one={state,first:start,last:end,block:who(run.block)};
        if(occurrences.length<12)occurrences.push(one);
        if(markRanks[state]>rank){best=one;rank=markRanks[state];}
      }
      return [phrase,best?{...best,count:n,occurrences}:{state:'missing',count:0,occurrences}];
    }));
  }
  const controlRows=[], blocked=[];let disabled=0,offscreen=0;
  for(const e of root.querySelectorAll(controls)){
    if(e.closest('svg,canvas')||!rendered(e))continue;
    if(e.matches(':disabled')||e.closest('[inert],[aria-disabled="true"]')){disabled++;continue}
    const b=box(e);if(!positive(b))continue;
    const x=(b.left+b.right)/2,y=(b.top+b.bottom)/2, clip=clipFor(e);
    if(!positive(mix(b,clip.b))||!at(viewport,x,y)||clip.localRail&&!at(clip.b,x,y)){offscreen++;continue}
    const hit=hitAt(e,x,y,true);
    const state=!at(clip.b,x,y)?'clipped-center':hit.kind==='target'?'reachable':hit.kind==='overlay'?'covered':'blocked';
    const row={element:who(e),text:e.textContent.trim().slice(0,80),state,rect:pack(b),point:[px(x),px(y)],hit};
    controlRows.push(row);if(state!=='reachable')blocked.push(row);
  }
  const overlaps=[];let compared=0;
  for(const scope of [root,...root.querySelectorAll(layouts)]){
    if(scope.closest('svg,canvas,table')||!rendered(scope))continue;
    const slots=[...scope.children].filter(e=>rendered(e)&&!e.matches('script,style,template')&&
      !/^(absolute|fixed|sticky)$/.test(css(e).position));
    const rows=slots.map(e=>({e,b:visibleBox(e)})).filter(a=>positive(a.b)).sort((a,b)=>a.b.top-b.b.top);
    for(let i=0;i<rows.length;i++)for(let j=i+1;j<rows.length&&rows[j].b.top<rows[i].b.bottom-TOL;j++){
      const a=rows[i],b=rows[j];
      // Explicitly stacked layers are not supposed to share the same plane.
      if(css(a.e).zIndex!==css(b.e).zIndex)continue;
      compared++;
      const overlap=mix(a.b,b.b);
      if(overlap.width>TOL&&overlap.height>TOL&&overlaps.length<MAX)
        overlaps.push({scope:who(scope),a:who(a.e),b:who(b.e),rect:pack(overlap)});
    }
  }
  const rootRect=port(root), offenders=[];
  let rootPx=0,viewportPx=0;
  for(const e of [root,...root.querySelectorAll('*')]){
    const drawing=e.closest('svg,canvas');
    if((drawing&&drawing!==e)||!rendered(e))continue;
    if(css(e).position==='fixed')continue;
    const bounds=e===root?box(e):mix(box(e),clipFor(e,true).b);
    if(!positive(bounds)||bounds.bottom<=viewport.top||bounds.top>=viewport.bottom)continue;
    const outside=e===root?0:outX(bounds,rootRect), overscreen=outX(bounds,viewport);
    rootPx=Math.max(rootPx,outside);viewportPx=Math.max(viewportPx,overscreen);
    if((outside>TOL||overscreen>TOL)&&offenders.length<MAX)
      offenders.push({element:who(e),rect:pack(bounds),outsideRootPx:px(outside),outsideViewportPx:px(overscreen)});
  }
  return {sameAssistantGroup:!!group,
    viewport:{layout:pack(rect(0,0,html.clientWidth,html.clientHeight)),visual:pack(viewport),scale:win.visualViewport?.scale??1},
    feed:feed?{rect:pack(port(feed)),scrollTop:px(feed.scrollTop),scrollLeft:px(feed.scrollLeft),scrollHeight:feed.scrollHeight}:null,
    root:{rect:pack(box(root)),visible:positive(visibleBox(root))?pack(visibleBox(root)):null,clientWidth:root.clientWidth,scrollWidth:root.scrollWidth},
    overlays,marks:marks(),
    controls:{reachable:controlRows.length-blocked.length,visible:controlRows.length,offscreen,disabled,blocked:blocked.slice(0,MAX),rows:controlRows.slice(0,MAX)},
    overlaps,compared,
    overflow:{rootPx:px(rootPx),viewportPx:px(viewportPx),pagePx:Math.max(0,html.scrollWidth-html.clientWidth),
      rawRootPx:Math.max(0,root.scrollWidth-root.clientWidth),offenders}};
}
"""

def sight(page, rootLocator, *, marks=()):
    """Measure only. Caller decides whether and how to change reading position."""
    phrases = list(dict.fromkeys(marks))
    if any(not isinstance(phrase, str) or not phrase.strip() for phrase in phrases):
        raise ValueError("marks must be non-empty exact visible phrases")
    return rootLocator.evaluate(READ, phrases)
