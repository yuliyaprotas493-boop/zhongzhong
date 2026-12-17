// @ts-nocheck
/**
 * 宽容流式解析器（SOURCE K3 实验室 prefix-stream.js 原文移植，A20–A184 定格）。
 * 总控裁决 2026-12-12：相邻形状波次停，登记候选只留档待审判，不再逐族收。
 * 本体一字未改（仅去 'use strict'、CommonJS 导出换 ESM）；类型检查豁免，
 * 对外只暴露下方 tolerantParseFenceBody 的类型化入口，类本身供流式宿主用。
 * 宽容口径（单引号/未引键/裸短语/尾随逗号/全角标点/注释等）是否掩盖
 * 模型错误，待独立审判裁决；调用方必须再过信封标记与渲染校验才可提交。
 */
// SOURCE K4-A: committable-prefix streaming over K3 FrameStream semantics.
// Prose streams per chunk; only a line-start prefix that could become a fence
// (<=15 chars) is held. JSON frame: each completed top-level node in the
// top-level "nodes" array is emitted PROVISIONAL (display-only, no intent).
// Frame close runs full validation; mismatch/illegal/truncated => rollback,
// zero commit. Top-level key scan ignores "nodes" inside strings/nesting.
const FENCE=':::inpage ', KINDS=['json','tag','call','page'];
// A119: fence whitespace is any Unicode space (NBSP/thin/ideographic...),
// not only ASCII+U+3000 — NBSP-indented fences leaked whole frames.
// A120: fullwidth Latin (ｉｎｐａｇｅ ｊｓｏｎ, Chinese IME) is the
// same fence word; normalize only for matching, prose stays verbatim.
const normFw=x=>x.replace(/[\uff21-\uff3a\uff41-\uff5a]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xfee0));
const fwPat=w=>[...w].map(c=>'['+c+'\\u'+(c.charCodeAt(0)+0xfee0).toString(16)+']').join('');
const INPAGE_PAT=fwPat('inpage'), KIND_PAT='('+KINDS.map(fwPat).join('|')+')';
// A135: single/smart-quoted strings are model variance (IME/JS
// habit); every string scanner tracks which quote opened.
const QUOTE_CLOSE={'"':'"',"'":"'",'\u201c':'\u201d','`':'`'};
const isQuote=c=>c==='"'||c==="'"||c==='\u201c'||c==='`';
// A145: apostrophe after a letter (don't, bare value) never opens
// a single-quoted string; a real opener follows : [ , { = or space.
// A153: leading elision ('tis/'cause/'til...) is an apostrophe, not
// an opener — word-boundary lookahead; end-of-text prefix of an
// elision also stays closed (chunk split inside the word).
const ELISIONS=['tis','twas','twere','cause','til','em','round','bout','fraid','sup','gainst','neer','eer','oer','nuff','spose','scuse'];
const elisionAt=(t,i)=>{if(t[i]!=="'")return false;
  let j=i+1;while(j<t.length&&/[A-Za-z]/.test(t[j]))j++;
  const w=t.slice(i+1,j).toLowerCase();
  if(j===t.length)return ELISIONS.some(e=>e.startsWith(w)&&w.length>0);
  return ELISIONS.includes(w)&&/[\s,;:}\].!?]/.test(t[j])};
const quoteOpens=(t,i)=>isQuote(t[i])&&!(t[i]==="'"&&/[A-Za-z\u00c0-\u024f]/.test(t[i-1]||''))&&!elisionAt(t,i);
// A146 fullwidth brackets (IME) are the same brackets outside strings.
const FW_OPEN={'\uff5b':'{','\uff3b':'['},FW_CLOSE={'\uff5d':'}','\uff3d':']'};
// A151 bare URL value (http://x): // after a scheme colon is not a
// comment start. Real comments never have scheme: immediately before.
const urlSlash=(t,i)=>{if(t[i]!=='/'||t[i+1]!=='/'||!/[A-Za-z0-9]/.test(t[i+2]||''))return false;
  let j=i-1;if(t[j]!==':')return false;j--;
  while(j>=0&&/[A-Za-z0-9+.-]/.test(t[j]))j--;
  return j<i-2&&/[A-Za-z]/.test(t[j+1]||'')};
const isWs=c=>c===' '||c==='\t'||c==='\u00a0'||c==='\u1680'||(c>='\u2000'&&c<='\u200a')||c==='\u202f'||c==='\u205f'||c==='\u3000'||c==='\u200b'||c==='\ufeff'||c==='\u200d'||c==='\u2060'||c==='\u00ad';
class PrefixStream{
  constructor(h){Object.assign(this,h);this.buf='';this.frame=null;this.closed=false;this.total=0;this.atLineStart=true;this.check='';
    this.depth=0;this.queue=[];this.destroyed=false;this.dropped=0;this.held='';this.skip=false;this.skipTail='';this.skipClose=false;this.skipOpening=false;
    this.callbackErrors=0;this.destroyRequested=false;this.skipLineStart=false;this.heldCR=false;this.heldLS='';
    this.skipInStr=false;this.skipEsc=false;this.skipKind=null;this.skipOpeningLine='';this.skipEofTail=''}
  // A111: JSON string state at a position, incremental cache on the
  // frame (text only appends, candidates only move forward): a
  // }::: / ]::: inside a string value is content, not a close.
  // A133: JSON comments (// and /* */) are model variance; every
  // string-state scanner must be comment-aware or a quote/brace
  // inside a comment corrupts string/depth state. Comment state:
  // null|'slash'|'line'|'block'|'blockStar' (split-chunk safe).
  stepComment(st,c){ // returns true if c consumed by comment
    if(st.comment==='slash'){st.comment=c==='/'?'line':c==='*'?'block':null;
      return st.comment!==null}
    if(st.comment==='line'){if(c==='\n')st.comment=null;return true}
    if(st.comment==='block'){if(c==='*')st.comment='blockStar';return true}
    if(st.comment==='blockStar'){st.comment=c==='/'?null:c==='*'?'blockStar':'block';return true}
    return false}
  inStringAt(f,t,pos){
    if(f.vPos===undefined||pos<f.vPos){f.vPos=0;f.vInStr=false;f.vEsc=false;f.vComment=null;f.vQuote='"'}
    const st={comment:f.vComment};
    for(let i=f.vPos;i<pos;i++){const c=t[i];
      if(f.vInStr){if(f.vEsc)f.vEsc=false;else if(c==='\\')f.vEsc=true;else if(c===QUOTE_CLOSE[f.vQuote])f.vInStr=false}
      else if(this.stepComment(st,c))continue;
      else if(quoteOpens(t,i)){f.vInStr=true;f.vQuote=c}
      else if(c==='/'&&!urlSlash(t,i))st.comment='slash'}
    f.vComment=st.comment;f.vPos=pos;return f.vInStr}
  // String state after scanning text[from..to) from a seed state.
  scanState(text,from,to,st){
    let{inStr,esc}=st,quote=st.quote||'"';const cs={comment:st.comment||null};
    for(let i=from;i<to;i++){const c=text[i];
      if(inStr){if(esc)esc=false;else if(c==='\\')esc=true;else if(c===QUOTE_CLOSE[quote])inStr=false}
      else if(this.stepComment(cs,c))continue;
      else if(quoteOpens(text,i)){inStr=true;quote=c}
      else if(c==='/'&&!urlSlash(text,i))cs.comment='slash'}
    return{inStr,esc,comment:cs.comment,quote}}
  resetSkipState(){this.skipInStr=false;this.skipEsc=false;this.skipQuote='"';this.skipComment=null;this.skipKind=null;this.skipOpeningLine='';this.skipEofTail=''}
  // A67: host callbacks (onText/onProvisional/onDocument/onError) may
  // push/newTurn/finish reentrantly. Running them inline corrupts
  // frameSeq identity (inner frame reuses f<seq>) and scan state
  // (inner close -> outer drainFrame re-commits / null frame).
  // Queue FIFO, run after the outer operation settles.
  // A130: U+2028/U+2029/pure-CR as fence line separators leaked
  // whole frames (042 registered). Convert ONLY fence-adjacent
  // boundaries to \n: boundary ending a fence-start line, or
  // boundary right before a fence-start line. Prose CR/U2028 and
  // JSON-string content stay verbatim (A108 prose CR preserved).
  // A130: boundary inside a JSON string whose frame opens in this
  // same chunk (this.frame not set yet at normalize time).
  inChunkString(chunk,i){
    let bodyStart=-1;
    if(/[:：]{3,8}[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]*inpage(?:[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]+(json|tag|call|page))?/i.test(this.check||''))bodyStart=0;
    const re=/(?:^|\n)[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]{0,8}\ufeff?[:：]{3,8}[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]*inpage(?:[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]+(json|tag|call|page)[.:,;]?(?:[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]+[\w\u4e00-\u9fff-]+[.:,;]?)*)?[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]*(?:\n|\r|\u2028|\u2029)/gi;
    let m;while((m=re.exec(chunk))&&m.index+m[0].length<=i)bodyStart=m.index+m[0].length;
    if(bodyStart<0||bodyStart>i)return false;
    return this.scanState(chunk,bodyStart,i,{inStr:false,esc:false}).inStr}
  normalizeBoundaries(chunk){
    if(!/[\r\u2028\u2029]/.test(chunk))return chunk;
    const ctx=this.check||(this.frame?this.frame.text.slice(this.frame.text.lastIndexOf('\n')+1)
      :(this.skipTail||(this.atLineStart?'':'x')));
    const combined=ctx+chunk,out=chunk.split('');
    const fenceStart=/^[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]{0,8}\ufeff?[:：]{3,8}/;
    let lastBreak=-1; // converted boundary is a line break for later segs
    for(let i=0;i<chunk.length;i++){const c=chunk[i];
      if(c!=='\r'&&c!=='\u2028'&&c!=='\u2029')continue;
      if(chunk[i+1]==='\n')continue; // CRLF already handled
      if(this.frame&&this.frame.kind==='json'&&
        this.inStringAt(this.frame,this.frame.text+chunk,this.frame.text.length+i))continue;
      if(!this.frame&&this.inChunkString(chunk,i))continue; // A111 string content, frame opens in this same chunk
      const pos=ctx.length+i;
      const seg=combined.slice(Math.max(combined.lastIndexOf('\n',pos-1),lastBreak)+1,pos);
      if(fenceStart.test(seg)||fenceStart.test(chunk.slice(i+1))){out[i]='\n';lastBreak=pos}}
    return out.join('')}
  run(op,arg){
    if(this.depth>0){this.queue.push([op,arg]);return}
    this.depth++;
    try{this['_'+op](arg)}finally{this.depth--}
    while(this.queue.length){const [o,a]=this.queue.shift();
      this.depth++;try{this['_'+o](a)}finally{this.depth--}}
  }
  // A107: idle budget reset must not require empty check — a held
  // fence candidate (:::inp) kept 400k of already-emitted prose
  // counted, next 200k frame falsely hit budget (chunk-boundary
  // dependent; A104 same bug on skip path). Candidate chars stay.
  idleReset(){if(!this.frame&&!this.buf)this.total=this.check.length}
  err(m){try{if(this.onError)this.onError(m)}catch(e){this.callbackErrors++}} // A106 host onError throw was the one callback error never counted (A80/A90 observability)
  // A80: host display/rollback callbacks throwing must not throw through push
  // (standalone PrefixStream had no IdentityStream wrapper).
  safeText(t){try{if(this.onText)this.onText(t)}catch(e){this.callbackErrors++}}
  push(chunk){
    if(typeof chunk!=='string'){this.dropped++;return} // A82 network null chunk: count+drop, never throw into host
    this.run('push',chunk);
  }
  _push(chunk){this.budgetErr=false; // A122 one budget signal per push
    // A72: late chunk after finish/destroy (network race vs unmount)
    // is counted and dropped, never thrown into the host.
    if(this.closed||this.destroyed||this.destroyRequested){this.dropped++;return} // A121 queued push after destroy request still ran budget path (err+rollback after terminal request, A78 incomplete)
    // A69: chunk split inside a surrogate pair must not emit a lone
    // half to the renderer; hold a trailing high surrogate.
    chunk=this.held+chunk;this.held='';
    const last=chunk.charCodeAt(chunk.length-1);
    if(last>=0xd800&&last<=0xdbff){this.held=chunk.slice(-1);chunk=chunk.slice(0,-1)}
    if(!chunk)return;
    // A108: chunk split inside CRLF emitted the CR as prose
    // ("abc\r" + "\n" -> text "abc\r",""); same-chunk CRLF
    // strips it. Hold a trailing CR like the surrogate half:
    // dropped if next chunk opens with \n, else restored.
    if(this.heldCR){this.heldCR=false;if(!chunk.startsWith('\n'))chunk='\r'+chunk}
    if(chunk.endsWith('\r')){this.heldCR=true;chunk=chunk.slice(0,-1);if(!chunk)return}
    // A130: trailing U+2028/2029 held like CR — next chunk may
    // open with a fence line, making it a fence separator.
    if(this.heldLS){chunk=this.heldLS+chunk;this.heldLS=''}
    if(chunk.endsWith('\u2028')||chunk.endsWith('\u2029')){
      this.heldLS=chunk.slice(-1);chunk=chunk.slice(0,-1);if(!chunk)return}
    chunk=this.normalizeBoundaries(chunk);
    if(this.skip)return this.drainSkip(chunk);
    // A74: oversize frame/turn must not throw and poison the stream
    // (every later push threw, frame never closed). Signal once,
    // roll the frame back, skip to its closing fence, resync.
    if(this.total+chunk.length>500000){
      this.total=0;this.budgetErr=true;this.err('stream budget');
      if(this.destroyRequested)return; // A121 onError destroy: queued _destroy rolls frame back once
      if(this.frame){const f=this.frame;this.frame=null;
        this.rollback(f);this.skip=true;
        // A92/A95: seed skip with frame-tail context — a closing
        // fence split across the budget boundary (}::: / \n::: /
        // partial close line / }+spaces / indent / :: / }::) was
        // unrecognizable, tail prose swallowed.
        const ctx=this.skipContext(f.text);
        this.skipKind=f.kind;
        const endSt=this.scanState(f.text,0,f.text.length,{inStr:false,esc:false});
        this.skipInStr=endSt.inStr;this.skipEsc=endSt.esc;this.skipQuote=endSt.quote;this.skipComment=endSt.comment; // A112/A133 carried into drainSkip
        // A112: ctx.close from a }::: inside a string is content,
        // not a close line in progress; line-form close still counts.
        let close=ctx.close;
        if(close&&f.kind==='json'){
          const ll=f.text.slice(f.text.lastIndexOf('\n')+1);
          const bm=/[}\]｝］][ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]*[:：]{3,8}/.exec(ll);
          const lineForm=/^[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]{0,8}\ufeff?[:：]{3,8}/.test(ll);
          if(bm&&!lineForm&&this.inStringAt(f,f.text,f.text.length-ll.length+bm.index))close=false}
        this.skipClose=close;this.skipTail=close?'':ctx.tail;
        return this.drainSkip(chunk)}
      return this.oversizeProse(chunk);
    }
    this.total+=chunk.length;
    this.buf+=chunk;this.drain(false);
    this.idleReset(); // A86/A107 budget is per-frame, streamed prose must not accumulate to cap
  }
  // A93/A96: oversize chunk with no open frame. Frame inside it:
  // resync AFTER its opening fence line (old code matched the
  // OPENING fence as the close, leaked frame body as prose).
  // A96: a pending candidate (this.check, e.g. ':::inp') completed
  // by the huge chunk must join the probe — old code dropped the
  // chunk, leaked the candidate at finish, swallowed tail prose.
  // A105: tail line may only enter skipOpening if it is a true
  // prefix of an opening fence (split inside colons/inpage/kind).
  // Broad candidate (:::hello) entered skip and swallowed prose
  // until the next ::: line.
  isOpeningPrefix(line){
    line=normFw(line); // A120
    if(!line)return false; // empty tail (chunk ended \n) is not a split opening: skipOpening swallowed prose to next :::
    const m=/^[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]{0,8}\ufeff?([:：]{1,8})(.*)$/.exec(line);
    if(!m)return /^[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]{0,8}\ufeff?$/.test(line);
    let r=m[2];
    if(r&&m[1].length<3)return false; // colons already followed by letters can never grow to a 3-colon fence (::inpage)
    while(r&&isWs(r[0]))r=r.slice(1); // A115/A119/A123 ws run after colons
    const sp=[...r].findIndex(isWs);
    const word=(sp<0?r:r.slice(0,sp)).toLowerCase();
    if(!'inpage'.startsWith(word))return false;
    if(sp<0)return true;
    if(word!=='inpage')return false;
    const kind=(r.slice(sp).trim().toLowerCase().split(/\s+/)[0]||'').replace(/[.:,;]$/,''); // A128/A132 trailing words after kind ignored
    return KINDS.some(k=>k.startsWith(kind));
  }
  oversizeProse(chunk){
    const probe=this.check?this.check+chunk:chunk;this.check='';
    const om=new RegExp('(?:^|\\n)[ \\t\\u00a0\\u1680\\u2000-\\u200a\\u202f\\u205f\\u3000\\u200b\\ufeff\\u200d\\u2060\\u00ad]{0,8}\\ufeff?[:：]{3,8}[ \\t\\u00a0\\u1680\\u2000-\\u200a\\u202f\\u205f\\u3000\\u200b\\ufeff\\u200d\\u2060\\u00ad]*'+INPAGE_PAT+'(?:[ \\t\\u00a0\\u1680\\u2000-\\u200a\\u202f\\u205f\\u3000\\u200b\\ufeff\\u200d\\u2060\\u00ad]+'+KIND_PAT+'[.:,;]?(?:[ \\t\\u00a0\\u1680\\u2000-\\u200a\\u202f\\u205f\\u3000\\u200b\\ufeff\\u200d\\u2060\\u00ad]+[\\w\\u4e00-\\u9fff-]+[.:,;]?)*)?[ \\t\\u00a0\\u1680\\u2000-\\u200a\\u202f\\u205f\\u3000\\u200b\\ufeff\\u200d\\u2060\\u00ad]*\\r?\\n','i').exec(probe); // A120
    if(om){this.skip=true;this.skipTail='';this.skipClose=false;this.skipOpening=false;
      this.resetSkipState();this.skipKind=om[1]?normFw(om[1]).toLowerCase():'json'; // A112/A120/A131
      this.skipLineStart=true; // A99 body starts at line start: empty-body close ::: at s[0] had no \n/} before it, never matched, tail swallowed
      return this.drainSkip(probe.slice(om.index+om[0].length))}
    const tailLine=probe.slice(probe.lastIndexOf('\n')+1);
    if(this.isOpeningPrefix(tailLine.replace(/\r$/,''))&&tailLine.length<=512){ // A105
      this.skip=true;this.skipTail='';this.skipOpening=true;
      this.resetSkipState();this.skipOpeningLine=tailLine;return} // opening line split at chunk end; kind parsed when line completes (A112)
    this.atLineStart=probe.endsWith('\n'); // A101 dropped chunk ending in \n: next fence is line-start (was leaked as prose); mid-line end keeps fence prose
    return; // prose over budget: drop chunk, stream stays usable
  }
  // A95: context a split closing fence needs from the text before
  // the boundary, compressed (} + any spaces + <=2 colons keeps
  // one space; indent/partial-colon line keeps its \n). Manual
  // end-walk: regex over a 500k-space tail backtracks.
  skipContext(t){
    const lastLine=t.slice(t.lastIndexOf('\n')+1);
    if(/^[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]{0,8}\ufeff?[:：]{3,8}/.test(lastLine)||
       /[}\]｝］][ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]*[:：]{3,8}[^\n]*$/.test(lastLine))return{close:true,tail:''};
    if(/^[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]{0,8}\ufeff?[:：]{1,2}$/.test(lastLine)||
       /^[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]{0,8}\ufeff?$/.test(lastLine))
      return{close:false,tail:'\n'+lastLine};
    let i=t.length,colons='';
    while(i>0&&(t[i-1]===':'||t[i-1]==='：')&&colons.length<3){colons=t[i-1]+colons;i--}
    let spaces=false;
    while(i>0&&isWs(t[i-1])){spaces=true;i--} // A115/A119
    const c=i>0?t[i-1]:'';
    if((c==='}'||c===']'||c==='\uff5d'||c==='\uff3d')&&colons.length<=2)
      return{close:false,tail:c+(spaces?' ':'')+colons};
    return{close:false,tail:''};
  }
  // A97: rest after a skipped frame re-enters budget accounting —
  // a second huge frame in the same oversize chunk committed
  // unchecked (budget only gated _push entry).
  afterSkip(rest){
    // A122: afterSkip->oversizeProse->drainSkip->afterSkip recursed
    // per frame; one oversize chunk with 20k small frames threw
    // RangeError through push and spammed budget errors. Trampoline:
    // nested calls stash rest, outermost loops. Budget signals once
    // per push (A74).
    if(this.afterSkipDepth){this.pendingAfterSkip=rest;return}
    this.afterSkipDepth=1;
    try{let cur=rest;
      while(cur!==undefined){this.afterSkipOnce(cur);cur=this.pendingAfterSkip;this.pendingAfterSkip=undefined}}
    finally{this.afterSkipDepth=0}
  }
  afterSkipOnce(rest){
    this.atLineStart=true;
    if(rest.length>500000){if(!this.budgetErr){this.budgetErr=true;this.err('stream budget')}
      if(this.destroyRequested)return;return this.oversizeProse(rest)}
    this.total=rest.length; // A100 seed budget with rest: a frame opened in rest grew unchecked (400k in rest + 400k next chunk = 800k frame committed)
    this.buf+=rest;this.drain(false);
    this.idleReset(); // A104/A107 skip-origin drain bypasses _push idle reset (A86)
  }
  drainSkip(chunk){
    let s=this.skipTail+chunk;this.skipTail='';
    // A93: opening fence line was split at huge-chunk end; discard
    // its remainder, then search body for the real close.
    if(this.skipOpening){const nl=s.indexOf('\n');
      // A117: opening line split then endless no-newline chunks grew
      // skipOpeningLine unbounded (only the kind word is ever read).
      if(nl<0){if(this.skipOpeningLine.length<512)this.skipOpeningLine=(this.skipOpeningLine+s).slice(0,512);return}
      const km=new RegExp(INPAGE_PAT+'(?:[ \\t\\u00a0\\u1680\\u2000-\\u200a\\u202f\\u205f\\u3000\\u200b\\ufeff\\u200d\\u2060\\u00ad]+'+KIND_PAT+')?','i').exec(this.skipOpeningLine+s.slice(0,Math.min(nl,512))); // A120
      this.skipKind=km&&km[1]?normFw(km[1]).toLowerCase():(km?'json':null);this.skipOpeningLine=''; // A112
      this.skipOpening=false;s=s.slice(nl+1);this.skipLineStart=true} // A99 empty body after split opening
    // A92: close line in progress (fence + trailing text, no \n
    // yet): discard trailing until \n, rest is prose. Old 32-char
    // skipTail truncation lost long close lines, tail swallowed.
    if(this.skipClose){const nl=s.indexOf('\n');
      // A116: close-line tail at EOF (no trailing \n) was swallowed;
      // stash it (capped) for finish, discard as before once \n lands.
      if(nl<0){if(this.skipEofTail.length<4096)this.skipEofTail=(this.skipEofTail+s).slice(0,4096);return}
      this.skipClose=false;this.skip=false;this.resetSkipState();
      return this.afterSkip(s.slice(nl+1))}
    // A112: a }::: / ]::: inside a JSON string in the skipped body
    // resynced early and leaked the real close fence as prose.
    // Brace-form candidates are checked against carried string
    // state; line-form close (literal \n) cannot be in a valid
    // JSON string and still resyncs.
    const re=this.skipLineStart?/^(?:[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]{0,8}\ufeff?[:：]{3,8}[^\n]*\n)|\n[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]{0,8}\ufeff?[:：]{3,8}[^\n]*\n|[}\]｝］][ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]*[:：]{3,8}[^\n]*\n/g
      :/\n[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]{0,8}\ufeff?[:：]{3,8}[^\n]*\n|[}\]｝］][ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]*[:：]{3,8}[^\n]*\n/g; // A81/A99
    this.skipLineStart=false;
    const startSt={inStr:this.skipInStr,esc:this.skipEsc,comment:this.skipComment,quote:this.skipQuote};
    let m=null,st={...startSt},scanned=0,cand;
    while((cand=re.exec(s))){
      if((cand[0][0]==='}'||cand[0][0]===']')&&this.skipKind==='json'){
        st=this.scanState(s,scanned,cand.index,st);scanned=cand.index;
        if(st.inStr){re.lastIndex=cand.index+1;continue}}
      m=cand;break}
    if(!m){
      st=this.scanState(s,scanned,s.length,st);
      this.skipInStr=st.inStr;this.skipEsc=st.esc;this.skipQuote=st.quote;this.skipComment=st.comment;
      // A95: retain compressed split-fence context, not last 32
      // chars (} + 100 spaces lost the } to truncation).
      const ctx=this.skipContext(s);
      let close=ctx.close;
      if(close){
        // A116: remember text after the fence on the close line so
        // finish can emit it when no trailing \n ever arrives.
        const ll=s.slice(s.lastIndexOf('\n')+1);
        const lm=/^[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]{0,8}\ufeff?[:：]{3,8}/.exec(ll);
        if(lm)this.skipEofTail=ll.slice(lm[0].length).slice(0,4096);
        else{const bre=/[}\]｝］][ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]*[:：]{3,8}/g;let bm,found=false;
          while((bm=bre.exec(ll))){
            if(this.skipKind==='json'&&
              this.scanState(s,0,s.length-ll.length+bm.index,startSt).inStr)continue;
            this.skipEofTail=ll.slice(bm.index+bm[0].length).slice(0,4096);found=true;break}
          if(!found)close=false}} // A112 brace fence only inside a string: not a close
      if(close)this.skipClose=true;else this.skipTail=ctx.close?'':ctx.tail;
      return}
    this.skip=false;this.skipTail='';this.resetSkipState();
    return this.afterSkip(s.slice(m.index+m[0].length));
  }
  finish(){this.run('finish')}
  _finish(){
    if(this.closed||this.destroyed||this.destroyRequested)return; // A102 finish queued before destroy in same callback committed after destroy request (drain(final) bypasses A78 guard)
    // A98: held surrogate half inside a skipped frame is frame
    // debris, not prose — emitting it leaked a lone surrogate.
    if(this.held||this.heldCR){if(!this.skip)this.buf+=(this.heldCR?'\r':'')+this.held;this.held='';this.heldCR=false} // A108
    if(this.heldLS){if(!this.skip)this.buf+=this.normalizeBoundaries(this.heldLS);this.heldLS=''} // A130
    const eofTail=this.skipClose?this.skipEofTail:''; // A116
    this.skip=false;this.skipTail='';this.skipClose=false;this.skipOpening=false;this.skipLineStart=false;this.resetSkipState();
    if(this.check){this.buf=this.check+this.buf;this.check=''} // A113 held candidate must reach final drain (buf empty returned early, opening fence leaked as prose)
    this.drain(true);
    if(eofTail)this.safeText(eofTail); // A116 close-line tail, EOF no \n
    if(this.check){this.safeText(this.check);this.check=''}
    if(this.frame){this.err('incomplete frame');this.rollback(this.frame);this.frame=null}
    this.closed=true;
  }
  destroy(silent){this.destroyRequested=true;this.run('destroy',silent)} // A78 terminal priority: no commit/drain after request, even queued
  _destroy(silent){
    if(this.destroyed)return;
    this.destroyed=true;this.closed=true;
    if(this.frame){const f=this.frame;this.frame=null;if(!silent)this.rollback(f)}
    this.buf='';this.check='';this.held='';this.heldCR=false;this.heldLS='';this.skip=false;this.skipTail='';this.skipClose=false;this.skipOpening=false;this.skipLineStart=false;this.resetSkipState();
  }
  // A64: always signal rollback (even zero provisional) so identity
  // frameSeq advances once per failed frame, never stalls/reuses.
  rollback(f){try{if(this.onRollback)this.onRollback(f.provisional.slice())}catch(e){this.callbackErrors++}}
  // Host starts a new model turn on the same long-lived bridge.
  newTurn(silent){this.run('newTurn',silent)}
  _newTurn(silent){if(this.destroyed)return; // destroy is terminal
    // A77: abandoning an open frame must signal rollback (frameSeq
    // advance at Identity layer), never vanish silently — even with
    // zero provisional emitted. Identity passes silent after its own.
    if(this.frame&&!silent)this.rollback(this.frame);
    this.closed=false;this.total=0;this.buf='';this.check='';
    this.frame=null;this.atLineStart=true;this.held='';this.heldCR=false;this.heldLS='';
    this.skip=false;this.skipTail='';this.skipClose=false;this.skipOpening=false;this.skipLineStart=false;this.resetSkipState()}
  drain(final){
    for(;;){
      if(this.destroyRequested&&!final)return; // A78
      if(this.atLineStart&&!this.check&&this.buf.startsWith('\ufeff'))
        this.buf=this.buf.slice(1); // A76 BOM before fence/prose
      if(this.frame){if(!this.drainFrame(final))return;continue}
      if(!this.buf)return;
      if(this.atLineStart){
        // accumulate candidate fence line
        const nl=this.buf.indexOf('\n');
        const cand=this.check+(nl<0?this.buf:this.buf.slice(0,nl));
        // A96: candidate split at \r|\n, indent+BOM, or long
        // trailing spaces (>24) streamed as prose, frame body
        // leaked. Hold fence-shaped candidates up to 512.
        const possible=/^[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]{0,8}\ufeff?[:：]{1,8}[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]*[a-zA-Z\uff21-\uff3a\uff41-\uff5a]*([ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]+[a-zA-Z0-9_\-\uff21-\uff3a\uff41-\uff5a\u4e00-\u9fff]*[.:,;]?)*[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]*\r?$/.test(cand)||/^[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]{1,3}\ufeff?$/.test(cand); // A81 indent/4-colon/fullwidth/space/case variants held as candidate
        if(nl<0&&possible&&cand.length<=512&&!final){this.check=cand;this.buf='';return}
        if(nl>=0){
          const line=cand.replace(/\r$/,'');this.check='';this.buf=this.buf.slice(nl+1);
          const m=/^[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]{0,8}\ufeff?[:：]{3,8}[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]*inpage(?:[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]+(json|tag|call|page)[.:,;]?(?:[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]+[\w\u4e00-\u9fff-]+[.:,;]?)*)?[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]*$/i.exec(normFw(line)); // A81/A120
          if(m){this.frame={kind:(m[1]||'json').toLowerCase(),text:'',provisional:[],scanPos:0,nodesStart:-1,depth:0,inStr:false,esc:false,nodeStart:-1,nodeKind:null};continue}
          this.safeText(line);this.atLineStart=true;continue;
        }
        // A113: a complete opening fence at EOF (no trailing \n)
        // leaked as prose, while the same line with \n opened a
        // frame and a closing fence at EOF already closes. Open
        // the frame; finish then signals incomplete + rollback.
        if(final){
          const om=/^[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]{0,8}\ufeff?[:：]{3,8}[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]*inpage(?:[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]+(json|tag|call|page)[.:,;]?(?:[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]+[\w\u4e00-\u9fff-]+[.:,;]?)*)?[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]*$/i
            .exec(normFw(cand.replace(/\r$/,''))); // A120
          if(om){this.check='';this.buf='';
            this.frame={kind:(om[1]||'json').toLowerCase(),text:'',provisional:[],scanPos:0,nodesStart:-1,depth:0,inStr:false,esc:false,nodeStart:-1,nodeKind:null};
            continue}}
        // no newline, cannot be fence (or final): stream it
        this.safeText(cand);this.check='';this.buf='';this.atLineStart=false;return;
      }
      const nl=this.buf.indexOf('\n');
      if(nl<0){this.safeText(this.buf);this.buf='';return}
      this.safeText(this.buf.slice(0,nl).replace(/\r$/,''));this.buf=this.buf.slice(nl+1);this.atLineStart=true;
    }
  }
  drainFrame(final){
    if(this.destroyRequested&&!final)return false; // A78 no commit after destroy request
    this.frame.text+=this.buf;this.buf='';
    this.scanNodes();
    if(this.destroyRequested&&!final)return false; // A78 destroy during scan
    const t=this.frame.text;
    // A94: every close form needs a trailing \n (non-final). If no
    // \n arrived since last failed scan, no close can complete —
    // skip the regex. Was O(n^2) on fence + huge trailing text
    // (window pinned at fence line, rescanned per chunk ~2.3s).
    if(!final&&this.frame.closeChecked!==undefined&&
      !t.slice(this.frame.closeChecked).includes('\n'))return false;
    // A75: CRLF / trailing-ws closing fence (opening already stripped
    // \r; closing required exact \n:::\n, CRLF frames never closed).
    // Also accept }::: on the body line (model variance).
    // A88: closing fence at frame-text start (empty body) must close,
    // else frame swallows all following prose. A91: search only from
    // last newline of previous scan (a match unfound before must end
    // in new data; its start is >= that newline) — was O(n^2) rescan
    // of whole frame per chunk.
    const from=this.frame.closeFrom||0,win=t.slice(from);
    let cut=-1,restLen=0,m=(from===0?/(?:^|\n)[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]{0,8}\ufeff?[:：]{3,8}[^\n]*\n/:/\n[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]{0,8}\ufeff?[:：]{3,8}[^\n]*\n/).exec(win); // A81 indent/BOM/fullwidth/trailing-text close
    if(m){cut=from+m.index;restLen=m[0].length}
    else{
      // A111: }::: / ]::: inside a JSON string value false-closed
      // the frame (whole frame rolled back, close fence leaked as
      // prose) whenever the real close had not arrived yet, and
      // even in one chunk when the real close was brace-form.
      // Brace candidates in strings are content; keep searching.
      // A113: brace close at EOF (no trailing \n) now closes like
      // the line-form final close already did.
      const re=final?/[}\]｝］][ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]*[:：]{3,8}[^\n]*(\n|$)/g:/[}\]｝］][ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]*[:：]{3,8}[^\n]*\n/g;
      let bm;while((bm=re.exec(win))){
        const pos=from+bm.index;
        if(this.frame.kind==='json'&&this.inStringAt(this.frame,t,pos)){
          re.lastIndex=bm.index+1;continue}
        cut=pos+1;restLen=bm[0].length-1;break}}
    if(cut<0&&final&&(m=(from===0?/(?:^|\n)[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]{0,8}\ufeff?[:：]{3,8}[^\n]*$/:/\n[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]{0,8}\ufeff?[:：]{3,8}[^\n]*$/).exec(win))){cut=from+m.index;restLen=m[0].length}
    if(cut<0){ // A91 advance window unless tail could still grow into
      // a closing fence (fence-like line after last newline, or
      // } / ] + partial colons); else future match starts in new data.
      let keep=t.length-16;const lnw=win.lastIndexOf('\n'),ln=lnw<0?-1:from+lnw;
      if(ln>=0&&/^[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]{0,8}\ufeff?[:：]/.test(t.slice(ln+1)))keep=Math.min(keep,ln);
      const brw=Math.max(win.lastIndexOf('}'),win.lastIndexOf(']'),win.lastIndexOf('\uff5d'),win.lastIndexOf('\uff3d')),br=brw<0?-1:from+brw;
      if(br>=0&&/^[}\]｝］][ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u200b\ufeff\u200d\u2060\u00ad]*[:：]{0,4}[^\n]*$/.test(t.slice(br)))keep=Math.min(keep,br);
      this.frame.closeFrom=Math.max(from,keep);this.frame.closeChecked=t.length;return false}
    const body=t.slice(0,cut),rest=t.slice(cut+restLen),f=this.frame;this.frame=null;
    // A64: rest/budget settle BEFORE callbacks; a throwing host
    // commit must not lose the rest or be re-caught as a parse error
    // (old catch rolled back a second time: frameSeq double-advance,
    // empty onRollback, commit error misreported via onError).
    this.buf=rest;this.atLineStart=true;
    this.total=rest.length; // A100 budget per frame, seeded with rest (frame opened in rest was unchecked); idle reset in _push keeps long novel under cap
    let doc;
    try{
      if(f.kind!=='json')throw Error('kind not in lab scope');
      doc=this.parseLenient(body.replace(/^[\s\ufeff]+/,'').replace(/[\s\ufeff]+$/,'')); // A109 BOM at body edge (after spaces / before close) is not JSON whitespace: provisional emitted then whole frame rolled back; BOM inside strings untouched
      // A134: top-level array is the nodes array; nodes as a
      // single object/value wraps; nodes:null means none. Zero
      // provisional for these shapes (findNodesArray dies), commit
      // still exact; authority layer judges node shapes.
      if(Array.isArray(doc))doc={nodes:doc};
      else if(doc&&typeof doc==='object'&&'nodes' in doc&&!Array.isArray(doc.nodes))
        doc={...doc,nodes:doc.nodes==null?[]:[doc.nodes]};
      if(!doc||!Array.isArray(doc.nodes))throw Error('missing nodes');
    }catch(e){this.rollback(f);this.err(String(e.message||e));return true}
    this.scanDupKeys(f,body); // A118 body only: frame text may hold rest+next frame
    // A70: deeply nested node makes JSON.stringify throw RangeError;
    // that is a bad frame (rollback), never a throw through push.
    let ok;try{ok=!f.poison&&f.provisional.length<=doc.nodes.length&&
      f.provisional.every((p,i)=>JSON.stringify(p)===JSON.stringify(doc.nodes[i]))}
    catch(e){ok=false}
    // Mismatch (e.g. primitive node shifts provisional indices):
    // rollback ONLY. Falling through to onDocument committed the
    // frame under a fresh frameSeq after retiring its identities
    // (A35: rollback+commit double-fire, remount, IME/anchor loss).
    // A118: duplicate top-level "nodes" key is ambiguous (provisional
    // follows the first array, JSON.parse the last; first-non-array
    // committed with zero provisional). Roll back every duplicate.
    if(f.dupNodes){this.rollback(f);this.err('duplicate nodes');return true}
    if(!ok){this.rollback(f);this.err('provisional mismatch');return true}
    // A64: host commit throw is signalled once via onError, never
    // re-rolled-back (A48 already retired identities + advanced
    // frameSeq); push contract stays non-throwing for frame content.
    // A114: a host that omits onDocument/onProvisional is not a
    // callback error (onText/onError/onRollback already guarded);
    // unguarded calls counted TypeErrors and signalled onError.
    if(this.onDocument)try{this.onDocument(doc)}
    catch(e){this.callbackErrors++;this.err(String(e&&e.message||e))} // A110 host commit throw was the last callback error not counted (A80/A90/A106)
    return true;
  }
  // A91: incremental top-level "nodes" key scan. Was full rescan per
  // chunk until found: nodes key after a 200k pad string in 100-char
  // chunks cost ~1.1s (O(n^2)). State lives on frame; returns start
  // index, -2 need more, -1 dead (nodes not array / bad key).
  findNodesArray(t){
    const f=this.frame;
    if(f.fnDead)return -1;
    if(f.fnPos===undefined){f.fnPos=0;f.fnDepth=0;f.fnInStr=false;f.fnEsc=false;f.fnQuote='"';f.fnStrStart=-1;f.fnState='scan';f.fnKey=null}
    let i=f.fnPos;
    for(;i<t.length;i++){const c=t[i];
      if(!f.fnInStr){ // A133 comments carry no key/depth
        if(f.fnComment){const cs={comment:f.fnComment};
          if(this.stepComment(cs,c)){f.fnComment=cs.comment;continue}f.fnComment=null}
        else if(c==='/'){if(i===t.length-1){f.fnPos=i;return -2}
          if((t[i+1]==='/'||t[i+1]==='*')&&!urlSlash(t,i)){f.fnComment=t[i+1]==='/'?'line':'block';continue}}}
      if(f.fnState==='awaitColon'){
        if(/\s/.test(c))continue;
        if(c===':'||c==='='||c==='：'||c==='['||c==='\uff3b'){let key;try{key=this.parseLenient(f.fnKey)}catch(e){f.fnDead=true;f.fnPos=i;return -1} // A141/A143/A147 missing colon before [
          if(c==='['||c==='\uff3b'){if(key!=='nodes'){f.fnDead=true;f.fnPos=i;return -1}f.fnPos=i+1;return i+1}
          f.fnState=key==='nodes'?'awaitBracket':'scan';continue}
        f.fnState='scan';i--;continue; // reprocess char in scan state
      }
      if(f.fnState==='awaitBracket'){
        if(/\s/.test(c))continue;
        if(c==='['||c==='\uff3b'){f.fnPos=i+1;return i+1} // A146
        if(c==='-'&&/^\s*$/.test(t.slice(t.lastIndexOf('\n',i-1)+1,i))){ // A148 YAML dash list
          if(i===t.length-1){f.fnPos=i;return -2}
          if(t[i+1]===' '||t[i+1]==='\t'){f.yamlNodes=true;f.fnPos=i;return i}}
        f.fnPos=i+1;f.fnDead=true;return -1;
      }
      if(f.fnInStr){if(f.fnEsc)f.fnEsc=false;else if(c==='\\')f.fnEsc=true;
        else if(c===QUOTE_CLOSE[f.fnQuote]){f.fnInStr=false;
          if(f.fnDepth<=1){f.fnKey=t.slice(f.fnStrStart,i+1);f.fnState='awaitColon'}} // A148 bare top map
        continue}
      if(quoteOpens(t,i)){f.fnInStr=true;f.fnQuote=c;f.fnStrStart=i;continue}
      // A136 unquoted top-level key (nodes:[...]): collect word,
      // hold at chunk end mid-word; awaitColon judges (values like
      // True fall through reprocess, never mistaken for keys).
      if(f.fnDepth<=1&&/[^\s{}\[\]｛｝［\],:;="'\u201c`\/：；，]/.test(c)){
        let j=i;while(j<t.length&&/[^\s{}\[\]｛｝［\],:;="'\u201c`\/：；，]/.test(t[j]))j++;
        if(j===t.length){f.fnPos=i;return -2}
        f.fnKey=JSON.stringify(t.slice(i,j));f.fnState='awaitColon';i=j-1;continue}
      if(c==='{'||c==='['||FW_OPEN[c])f.fnDepth++;else if(c==='}'||c===']'||FW_CLOSE[c])f.fnDepth--;
    }
    f.fnPos=i;return -2; // need more data
  }
  // A118: incremental top-level key count for "nodes" (independent
  // of findNodesArray, which stops at the first array / dies on a
  // non-array value and never sees a second key in the tail).
  scanDupKeys(f,t){
    if(f.dupPos===undefined){f.dupPos=0;f.dupDepth=0;f.dupInStr=false;f.dupEsc=false;
      f.dupStrStart=-1;f.dupQuote='"';f.dupPending=null;f.dupCount=0}
    const dupKeyOk=pos=>{ // A148 YAML item/continuation keys are not top keys
      const prefix=t.slice(t.lastIndexOf('\n',pos-1)+1,pos);
      if(/^\s*-\s+$/.test(prefix))return false;
      if(f.dupYamlDash!==undefined&&/^\s*$/.test(prefix)){
        if(prefix.length>f.dupYamlDash)return false;
        f.dupYamlDash=undefined}
      return true};
    for(let i=f.dupPos;i<t.length;i++){const c=t[i];
      if(!f.dupInStr){ // A133 "nodes": inside a comment is not a key
        if(f.dupComment){const cs={comment:f.dupComment};
          if(this.stepComment(cs,c)){f.dupComment=cs.comment;continue}f.dupComment=null}
        else if(c==='/'&&(t[i+1]==='/'||t[i+1]==='*')&&!urlSlash(t,i)){
          f.dupComment=t[i+1]==='/'?'line':'block';continue}}
      if(c==='-'&&/^\s*$/.test(t.slice(t.lastIndexOf('\n',i-1)+1,i))
        &&(t[i+1]===' '||t[i+1]==='\t'))f.dupYamlDash=i-(t.lastIndexOf('\n',i-1)+1); // A148
      if(f.dupPending!==null){
        if(/\s/.test(c))continue;
        if(c===':'||c==='='||c==='：'||c==='['||c==='\uff3b'){let key;try{key=this.parseLenient(f.dupPending)}catch(e){key=null} // A141/A143/A147
          if(key==='nodes'&&++f.dupCount>1)f.dupNodes=true;
          f.dupPending=null;if(c==='['||c==='\uff3b')f.dupDepth++;continue}
        f.dupPending=null;i--;continue}
      if(f.dupInStr){if(f.dupEsc)f.dupEsc=false;else if(c==='\\')f.dupEsc=true;
        else if(c===QUOTE_CLOSE[f.dupQuote]){f.dupInStr=false;
          if(f.dupDepth<=1&&dupKeyOk(f.dupStrStart))f.dupPending=t.slice(f.dupStrStart,i+1)}
        continue}
      if(quoteOpens(t,i)){f.dupInStr=true;f.dupQuote=c;f.dupStrStart=i;continue}
      if(f.dupDepth<=1&&dupKeyOk(i)&&/[^\s{}\[\]｛｝［\],:;="'\u201c`\/：；，]/.test(c)){ // A136/A148
        let j=i;while(j<t.length&&/[^\s{}\[\]｛｝［\],:;="'\u201c`\/：；，]/.test(t[j]))j++;
        f.dupPending=JSON.stringify(t.slice(i,j));i=j-1;continue}
      if(c==='{'||c==='['||FW_OPEN[c])f.dupDepth++;else if(c==='}'||c===']'||FW_CLOSE[c])f.dupDepth--}
    f.dupPos=t.length}
  // A126: model JSON with trailing commas ({...},] / {...,}) rolled
  // the whole frame back after provisional display. Strip commas
  // directly before } or ] outside strings; string content verbatim.
  // A133: strip // and /* */ comments outside strings (string
  // content verbatim, incl. "http://x" and "/*"). Line comment
  // keeps its \n; block comment becomes one space. Unterminated
  // block comment strips to end (commit then judges the rest).
  stripComments(t){
    let out='',inStr=false,esc=false,quote='"';
    for(let i=0;i<t.length;i++){const c=t[i];
      if(inStr){out+=c;if(esc)esc=false;else if(c==='\\')esc=true;else if(c===QUOTE_CLOSE[quote])inStr=false;continue}
      if(quoteOpens(t,i)){inStr=true;quote=c;out+=c;continue}
      if(c==='/'&&t[i+1]==='/'&&!urlSlash(t,i)){while(i<t.length&&t[i]!=='\n')i++;if(i<t.length)out+='\n';continue}
      if(c==='/'&&t[i+1]==='*'){i+=2;while(i<t.length&&!(t[i]==='*'&&t[i+1]==='/'))i++;i++;out+=' ';continue}
      out+=c}
    return out}
  parseLenient(t,skipYaml){return JSON.parse(this.stripTrailingCommas(this.normalizeLenient(this.stripComments(t),skipYaml)))} // A126/A133/A135-A145 commit and provisional parse the same leniency
  // A135 single/smart strings -> JSON strings (content decoded
  // then re-encoded; double-quoted strings verbatim). A136
  // unquoted keys quoted (prev significant { or , + word + colon).
  // A138 Python/JS literals True/False/None/undefined/NaN/
  // Infinity -> true/false/null (NaN/Infinity as null, JSON
  //.stringify semantics). Outside strings only.
  // A148 YAML dash list: `nodes:\n  - {a: 1}\n  - b: 2` (map item
  // wraps as object, continuation pairs join) and top-level dash
  // list. Only after a key-colon line or at body start, outside
  // strings; a dash line inside a string/bare phrase is content.
  yamlList(t){
    if(!/(^|\n)[ \t]*-\s/.test(t))return t;
    const lines=t.split('\n'),out=[];
    let st={inStr:false,esc:false},block=null;
    const mapRe=/^(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`|[\p{L}_][\p{L}\p{N}_-]*)\s*(?::(?![/])|=|：)(?:\s|$)/u;
    const lastEntry=()=>{for(let i=out.length-1;i>=0;i--)if(out[i].trim())return i;return -1};
    const closeItem=()=>{if(block&&block.itemMap&&block.itemOpen){
      const i=lastEntry();if(i>=0)out[i]=out[i].replace(/,$/,'},')}if(block)block.itemOpen=false};
    const closeBlock=()=>{if(!block)return;closeItem();
      out.push(' '.repeat(block.keyIndent)+']'+(block.wrapTop?'}':''));block=null};
    for(const line of lines){
      const startInStr=st.inStr;
      st=this.scanState(line+'\n',0,line.length+1,st);
      if(startInStr){const i=lastEntry();
        if(block&&i>=0)out[i]+='\n'+line;else out.push(line);continue}
      const dm=/^([ \t]*)-\s+(.*)$/.exec(line);
      if(dm){
        const indent=dm[1].length;
        if(block&&indent>block.dashIndent){ // nested dash: continuation, commit judges
          const i=lastEntry();if(i>=0)out[i]=out[i].replace(/,$/,'\n'+line+',');continue}
        if(!block){
          const i=lastEntry(),prev=i>=0?out[i].trim():'';
          if(i>=0&&/[:=：]$/.test(prev)){
            const wrapTop=out.slice(0,i).every(x=>!x.trim())&&!prev.startsWith('{'); // bare `nodes:` top map
            block={keyIndent:/^[ \t]*/.exec(out[i])[0].length,dashIndent:indent,itemMap:false,itemOpen:false,wrapTop};
            if(wrapTop)out[i]='{'+out[i];
            out[i]+='['}
          else if(i<0){block={keyIndent:0,dashIndent:indent,itemMap:false,itemOpen:false};out.push('[')}
          else{out.push(line);continue}
        }else if(indent!==block.dashIndent){closeBlock();out.push(line);continue}
        closeItem();
        const content=dm[2];
        block.itemMap=mapRe.test(content);block.itemOpen=true;
        out.push(' '.repeat(indent)+(block.itemMap?'{':'')+content+',');
        continue}
      if(block){
        if(!line.trim()){out.push(line);continue}
        const indent=/^[ \t]*/.exec(line)[0].length;
        if(indent>block.dashIndent){const i=lastEntry();
          if(i>=0)out[i]=out[i].replace(/,$/,(block.itemMap?',':' ')+line.trim()+',');
          continue}
        closeBlock()}
      out.push(line)}
    closeBlock();
    return out.join('\n')}
  normalizeLenient(t,skipYaml){
    // A139 number variants, A140 semicolon/fullwidth separators,
    // A141 = as colon, A142 missing comma, A143 fullwidth colon,
    // A144 backtick strings, A145 unquoted string values,
    // A146 fullwidth brackets, A147 missing colon, A148 YAML list,
    // A149 set {1,2} as array, A150 numeric keys, A151 tuple/URL.
    // prevVal: previous token ended a value, so a following
    // value/key token needs an inserted comma (A142). Stack frames
    // decide object vs set at the first member token (A149) and
    // key-expectation for missing colon (A147).
    if(!skipYaml)t=this.yamlList(t); // A164 provisional "- item" element slice is a phrase, not a YAML list
    let out='',prev='',prevVal=false;
    const stack=[];
    const top=()=>stack[stack.length-1];
    const decideSet=()=>{const f=top();if(f&&f.kind==='obj'&&!f.decided){
      out=out.slice(0,f.outIdx)+'['+out.slice(f.outIdx+1);f.kind='set';f.decided=true}};
    const decideObj=()=>{const f=top();if(f&&f.kind==='obj')f.decided=true};
    const valueDone=()=>{const f=top();if(f){f.elems=(f.elems||0)+1;if(f.kind==='obj')f.expect='sep'}};
    const isDelim=c=>/[\s{}\[\],:;="'\u201c`\/：；，｛｝［］()]/.test(c);
    const numVar=w=>{
      const s=w.replace(/[\uff10-\uff19]/g,c=>String(c.charCodeAt(0)-0xff10))
        .replace(/\uff3f/g,'_').replace(/\uff0e/g,'.');
      let m;
      if(m=/^([+-]?)0[xX]([0-9a-fA-F_]+)$/.exec(s))
        return (m[1]==='-'?'-':'')+BigInt('0x'+m[2].replace(/_/g,'')).toString();
      if(m=/^([+-]?)0[bB]([01_]+)$/.exec(s))
        return (m[1]==='-'?'-':'')+BigInt('0b'+m[2].replace(/_/g,'')).toString();
      if(m=/^([+-]?)0[oO]([0-7_]+)$/.exec(s))
        return (m[1]==='-'?'-':'')+BigInt('0o'+m[2].replace(/_/g,'')).toString();
      if(!/^[+-]?(\d[\d_]*)?(\.(\d[\d_]*)?)?([eE][+-]?\d[\d_]*)?$/.test(s)||!/\d/.test(s))return null; // A139 5. too
      let body=s.replace(/_/g,''),sign='';
      if(body[0]==='+'||body[0]==='-'){sign=body[0]==='-'?'-':'';body=body.slice(1)}
      let exp='';const ei=body.search(/[eE]/);
      if(ei>=0){exp=body.slice(ei);body=body.slice(0,ei)}
      let[int='',frac]=body.split('.');
      int=int.replace(/^0+(?=\d)/,'')||'0';
      return sign+int+(frac?'.'+frac:'')+exp};
    // A152: in object-value position a bare phrase may carry its own
    // , ; ， ； — the separator only ends it when what follows is a
    // plausible next key (word/number/quoted + colon) or a close.
    // Array/set elements keep separators as element boundaries.
    // A166 multiword unquoted key ({my key:1} / {a b c:1}): 2-12 bare
    // words then a colon (A170: 7-12 word keys were misread as
    // first=phrase + last key; 13+ still misread, registered).
    // Returns end of last word, or -1. A147 missing-colon value
    // ({a hello world}, no colon) never matches.
    const multiKey=p=>{let q=p,parts=0;
      while(q<t.length){let r=q;while(r<t.length&&!isDelim(t[r]))r++;
        if(r===q||!/^[\p{L}_]/u.test(t.slice(q,r)))return -1;
        parts++;let u=r;while(u<t.length&&/\s/.test(t[u]))u++;
        if(parts>=2&&(t[u]===':'||t[u]==='='||t[u]==='：')
          &&!(t[u]===':'&&t[u+1]==='/'&&t[u+2]==='/'))return r;
        if(parts>=12||u===r)return -1;q=u}
      return -1};
    // A168/A169 marker/slash/ordinal-led key ({- item:1} / {/path:1}
    // / {1) first:1} / {1] first:1}): phrase-shaped key text then a
    // colon. No colon = phrase/set element, never matches. Returns
    // end of key text, or -1. Word cap mirrors multiKey (A166).
    const keyPhraseEnd=p=>{const rest=t.slice(p);let m;
      const W='[^\\s{}\\[\\],:;="\'`\\u201c\\uFF1A\\uFF1B\\uFF0C\\uFF5B\\uFF5D\\uFF3B\\uFF3D()]+';
      // first key word must start with a letter: 2 * 3 = 6 is an
      // operator phrase (A157/A160), never key "* 3".
      const W1='[\\p{L}_]'+W.slice(0,-1)+'*';
      if(m=new RegExp('^([-*+>#|~$%&^]+[ \\t]+'+W1+'(?:[ \\t]+'+W+'){0,10})[ \\t]*[:=\\uFF1A](?![/])','u').exec(rest))
        return p+m[1].length;
      if(m=new RegExp('^((?:\\/'+W1+'|\\/[ \\t]+'+W1+')(?:[ \\t]+'+W+'){0,11})[ \\t]*[:=\\uFF1A](?![/])','u').exec(rest))
        return p+m[1].length;
      if(m=new RegExp('^([+-]?[\\d\\uFF10-\\uFF19]+(?:[)\\]][ \\t]*|\\.[ \\t]+)'+W1+'(?:[ \\t]+'+W+'){0,10})[ \\t]*[:=\\uFF1A](?![/])','u').exec(rest))
        return p+m[1].length;
      // A171 bracket/paren/angle/at-led key ({[note] item:1} /
      // {(note) item:1} / {<tag> item:1} / {@user name:1}, bare
      // {[note]:1} too): closed tag then optional words, colon.
      // Inner colon/comma = real structure, never matches.
      if(m=new RegExp('^((?:\\[[^\\[\\]{}:,;=]+\\]|\\([^(){}:,;=]+\\)|<[^<>{}:,;=]+>|@'+W1+')(?:[ \\t]+'+W+'){0,11})[ \\t]*[:=\\uFF1A](?![/])','u').exec(rest))
        return p+m[1].length;
      // A171 apostrophe key ({don't stop:1} / {it's mine:1} /
      // {a'b:1}): an apostrophe inside a word, optional more words.
      // Plain multiword stays A166 (no phrase-break change).
      const WA=W1+"(?:'"+W+")?";
      if(m=new RegExp('^('+W1+"'(?:[ \\t]+|"+W+"(?:[ \\t]+"+WA+'){0,10}))[ \\t]*[:=\\uFF1A](?![/])','u').exec(rest))
        return p+m[1].length;
      if(m=new RegExp('^('+WA+'(?:[ \\t]+'+W1+"'(?:[ \\t]+|"+W+'))(?:[ \\t]+'+WA+'){0,10})[ \\t]*[:=\\uFF1A](?![/])','u').exec(rest))
        return p+m[1].length;
      // A171 slash-internal key ({a/b:1} / {a/b/c:1}); value a/b/c
      // phrase unchanged (key position / next-key only).
      if(m=new RegExp('^('+W1+'(?:/'+W+')+(?:[ \\t]+'+W+'){0,10})[ \\t]*[:=\\uFF1A](?![/])','u').exec(rest))
        return p+m[1].length;
      // A173 digit-led multiword key ({3 days:1} / {1st place:1} /
      // {50% off:1} / {2026-12-12 note:1} / {3.5 kg:1}): digit-start
      // token then a letter word then more words, colon. A following
      // letter word is required, so 2 * 3 = 6 (3 then =) and
      // Chapter 1: Begin (1 then colon) never match; value phrases
      // {text:3 days} unchanged (key position / next-key only).
      if(m=new RegExp('^([\\d\\uFF10-\\uFF19]'+W.slice(0,-1)+'*[ \\t]+'+W1+'(?:[ \\t]+'+W+'){0,10})[ \\t]*[:=\\uFF1A](?![/])','u').exec(rest))
        return p+m[1].length;
      // A174 symbol-attached digit key ({$5 item:1} / {+5 bonus:1} /
      // {~5 items:1} / {>5 items:1}): currency/comparison sign glued
      // to a digit token, then words, colon. '-' excluded: {- 5
      // items:1} stays judge-pending rollback. Value {text:$5 item}
      // unchanged.
      if(m=new RegExp('^([$\\u00A3\\u20AC\\u00A5+~<>]=?[\\d\\uFF10-\\uFF19]'+W.slice(0,-1)+'*[ \\t]+'+W1+'(?:[ \\t]+'+W+'){0,10})[ \\t]*[:=\\uFF1A](?![/])','u').exec(rest))
        return p+m[1].length;
      // A175 repeated-tag / hashtag / quote-led key ({[a] [b]:1} /
      // {(a) (b):1} / {#tag item:1} / {«note» item:1} /
      // {“note” item:1}): A171 single tag extended to tag sequences,
      // #word, and «»/“”/‘’ quoted word, optional words, colon.
      // Inner colon/comma = real structure, never matches.
      const TAG='(?:\\[[^\\[\\]{}:,;=]+\\]|\\([^(){}:,;=]+\\)|<[^<>{}:,;=]+>|@'+W1+'|#'+W1+'|\\u00AB[^\\u00AB\\u00BB{}:,;=]+\\u00BB|\\u201C[^\\u201C\\u201D{}:,;=]+\\u201D|\\u2018[^\\u2018\\u2019{}:,;=]+\\u2019)';
      // At least one following word/tag required: a lone “a”:1 is an
      // A135 smart-quoted key (decoded), never a quote-led key.
      if(m=new RegExp('^('+TAG+'(?:[ \\t]+(?:'+TAG+'|'+W+')){1,11})[ \\t]*[:=\\uFF1A](?![/])','u').exec(rest))
        return p+m[1].length;
      if(m=new RegExp('^(\\u00AB[^\\u00AB\\u00BB{}:,;=]+\\u00BB)[ \\t]*[:=\\uFF1A](?![/])','u').exec(rest))
        return p+m[1].length; // lone «note»:1, no quote-decode conflict
      // A176 pictograph/symbol-led key ({🔥 fire:1} / {★ star:1} /
      // {✓ done:1}): emoji/So token then letter words, colon. Value
      // phrase {text:🔥 fire} unchanged (key position/next-key only).
      if(m=new RegExp('^((?:\\p{Extended_Pictographic}|\\p{So})(?:\\uFE0F|\\u200D(?:\\p{Extended_Pictographic}|\\p{So}))*[ \\t]+'+W1+'(?:[ \\t]+'+W+'){0,10})[ \\t]*[:=\\uFF1A](?![/])','u').exec(rest))
        return p+m[1].length;
      // A177 ampersand multiword key ({rock & roll:1} /
      // {x & y & z:1}): was misread rock="&",roll=1. Value phrase
      // {text:rock & roll} unchanged.
      if(m=new RegExp('^('+W1+'(?:[ \\t]+&[ \\t]+'+W1+')+(?:[ \\t]+'+W+'){0,10})[ \\t]*[:=\\uFF1A](?![/])','u').exec(rest))
        return p+m[1].length;
      // A178 markdown emphasis/code-led key ({**bold** item:1} /
      // {*note* item:1} / {~~old~~ item:1} / {`code` item:1}):
      // closed emphasis/code span then words, colon. Lone `code`:1
      // stays a quoted key (following word required); inner
      // colon/comma = real structure, never matches. Value phrase
      // {text:**bold** item} unchanged.
      if(m=new RegExp('^((?:\\*\\*[^*{}:,;=]+\\*\\*|\\*[^*{}:,;=]+\\*|~~[^~{}:,;=]+~~|`[^`{}:,;=]+`)(?:[ \\t]+'+W+'){1,11})[ \\t]*[:=\\uFF1A](?![/])','u').exec(rest))
        return p+m[1].length;
      // A179 operator-joined key ({a -> b:1} / {a | b:1} /
      // {x => y:1} / {a && b:1}): word (operator word)+ then
      // optional words, colon. Was misread a="->",b=1 or rolled
      // back. Bare = / := / :: excluded (separator ambiguity,
      // registered); value phrase {text:a -> b} unchanged.
      const OP='(?:<->|->|<-|=>|==|!=|<=|>=|\\|\\||&&|\\.\\.\\.|\\.\\.|[|+\\-*\\/<>\u2192\u2190\u2194\u21D2%^~!?])'; // A184 % ^ ~ ! ? too
      if(m=new RegExp('^('+W1+'(?:[ \\t]+'+OP+'[ \\t]+'+W1+')+(?:[ \\t]+'+W+'){0,10})[ \\t]*[:=\\uFF1A](?![/])','u').exec(rest))
        return p+m[1].length;
      // A180 symbol-glued word key ({$name item:1} / {--flag
      // item:1} / {!important item:1} / {%off item:1}): symbol
      // glued to a letter word, then words, colon. Lone $name:1
      // already a single-token key; following word required.
      // Value phrase {text:$name item} unchanged.
      if(m=new RegExp('^((?:[-+]{1,2}|[*|&^~$%!?])'+W1+'(?:[ \\t]+'+W+'){1,11})[ \\t]*[:=\\uFF1A](?![/])','u').exec(rest))
        return p+m[1].length;
      // A181 markdown-link key ({[text](url) item:1} /
      // {![img](url) item:1} / {[text](url):1}): closed link
      // span then optional words, colon. Inner comma/brace =
      // real structure, never matches; URL colon allowed.
      if(m=new RegExp('^(!?\\[[^\\[\\]{}:,;=]+\\]\\([^(){};,]+\\)(?:[ \\t]+'+W+'){0,11})[ \\t]*[:=\\uFF1A](?![/])','u').exec(rest))
        return p+m[1].length;
      // A182 word+tag+word key ({a (b) c:1} / {a [b] c:1} /
      // {a "b" c:1} / {a #tag c:1} / {a 🔥 c:1} / {a [t](u) c:1}):
      // was misread a=value,c=1 (missing-colon value). Tag span then
      // optional words, colon; inner colon/comma = real structure.
      // Value phrase {text:a (b) c} unchanged (key/next-key only).
      const TAG2='(?:!?\\[[^\\[\\]{}:,;=]+\\]\\([^(){};,]+\\)|\\[[^\\[\\]{}:,;=]+\\]|\\([^(){}:,;=]+\\)|<[^<>{}:,;=]+>|[@#]'+W1+'|"[^"{}:,;=]+"|\'[^\'{}:,;=]+\'|\\u201C[^\\u201C\\u201D{}:,;=]+\\u201D|\\u00AB[^\\u00AB\\u00BB{}:,;=]+\\u00BB|\\*\\*[^*{}:,;=]+\\*\\*|~~[^~{}:,;=]+~~|`[^`{}:,;=]+`|(?:\\p{Extended_Pictographic}|\\p{So})(?:\\uFE0F|\\u200D(?:\\p{Extended_Pictographic}|\\p{So}))*)';
      if(m=new RegExp('^('+W1+'(?:[ \\t]+'+TAG2+')+(?:[ \\t]+'+W+'){0,10})[ \\t]*[:=\\uFF1A](?![/])','u').exec(rest))
        return p+m[1].length;
      // A183 CJK bracket-led key ({【note】 item:1} / {《title》
      // item:1} / {（note） item:1} / {「note」 item:1}, lone too):
      // was rollback, after a phrase misread as phrase content.
      // No quote-decode conflict, lone allowed like «» (A175).
      const CJK='(?:\\u3010[^\\u3010\\u3011{}:,;=]+\\u3011|\\u300A[^\\u300A\\u300B{}:,;=]+\\u300B|\\uFF08[^\\uFF08\\uFF09{}:,;=]+\\uFF09|\\u300C[^\\u300C\\u300D{}:,;=]+\\u300D|\\u300E[^\\u300E\\u300F{}:,;=]+\\u300F|\\u3008[^\\u3008\\u3009{}:,;=]+\\u3009)';
      if(m=new RegExp('^('+CJK+'+(?:[ \\t]+(?:'+CJK+'+|'+W+')){0,11})[ \\t]*[:=\\uFF1A](?![/])','u').exec(rest))
        return p+m[1].length;
      // A184 glued operator key ({a::b item:1} / {a=>b item:1} /
      // {a==b item:1}): :: was rollback, => was separator misread
      // a="b". Following word + colon required, so hash-rocket
      // {a => 1} / {a=>1} and {a::1} readings unchanged.
      if(m=new RegExp('^('+W1+'(?:::|=>|==|!=|<=|>=)'+W1+'(?:[ \\t]+'+W+'){1,11})[ \\t]*[:=\\uFF1A](?![/])','u').exec(rest))
        return p+m[1].length;
      return -1};
    const nextIsKey=(p)=>{let q=p;while(q<t.length&&/\s/.test(t[q]))q++;
      if(keyPhraseEnd(q)>0)return true; // A168/A169 , - item:1 / , /path:1 ends a phrase
      if(q>=t.length||t[q]==='}'||t[q]===']'||t[q]==='｝'||t[q]==='］')return true;
      if(quoteOpens(t,q)){const close=QUOTE_CLOSE[t[q]];let r=q+1;
        while(r<t.length&&t[r]!==close){if(t[r]==='\\')r++;r++}
        let u=r+1;while(u<t.length&&/\s/.test(t[u]))u++;
        return t[u]===':'||t[u]==='='||t[u]==='：'}
      let r=q;while(r<t.length&&!isDelim(t[r]))r++;
      // A157 a pure operator token (2 * 3 / 2 = 3) is phrase content,
      // never a missing-colon key.
      if(r>q&&/^[+\-*/=<>%&|^~!]+$/.test(t.slice(q,r)))return false; // A160 <=/!= compound op too
      if(r===q)return !/[+\-*/=<>%&|^~]/.test(t[q]);
      let u=r;while(u<t.length&&/\s/.test(t[u]))u++;
      if((t[u]===':'||t[u]==='='||t[u]==='：')
        &&!(t[u]===':'&&t[u+1]==='/'&&t[u+2]==='/'))return true;
      // A147 missing-colon key (g -1 / g true / g "x" / g {..}) also
      // ends a phrase; bare word + bare word stays phrase content.
      if(u>r&&u<t.length&&(quoteOpens(t,u)||t[u]==='{'||t[u]==='['
        ||t[u]==='｛'||t[u]==='［'||t[u]==='('))return true;
      if(u>r){let v=u;while(v<t.length&&!isDelim(t[v]))v++;
        const w2=t.slice(u,v);
        if(/^[+-]?[\d.\uff10-\uff19]/.test(w2)
          ||/^(true|false|null|True|False|None|TRUE|FALSE|NULL|NONE)$/.test(w2))return true}
      if(multiKey(q)>0)return true; // A166 , my key:1 ends a phrase
      return false};
    const barePhrase=(i,allowPunct)=>{ // A145 consume to separator / next key
      let p=i;
      while(p<t.length){const d=t[p];
        if(d===','||d===';'||d==='；'||d==='，'){
          if(allowPunct&&!nextIsKey(p+1)){p++;continue}break}
        if(d==='{'||d==='['||d==='｛'||d==='［'){
          // A156 balanced [note]/{inner} inside an obj-value phrase is
          // content; a colon inside means a real nested map, break.
          if(allowPunct&&p>i){let depth=0,q=p,ok=false,colon=false;
            while(q<t.length){const e=t[q];
              if(quoteOpens(t,q)){const cl=QUOTE_CLOSE[e];q++;
                while(q<t.length&&t[q]!==cl){if(t[q]==='\\')q++;q++}q++;continue}
              if(e==='{'||e==='['||e==='｛'||e==='［')depth++;
              else if(e==='}'||e===']'||e==='｝'||e==='］'){depth--;
                if(depth===0){ok=true;q++;break}if(depth<0)break}
              else if(depth===1&&(e===':'||e==='='||e==='：'))colon=true;
              q++}
            if(ok&&!colon){p=q;continue}}
          break}
        if(d==='}'||d===']'||d==='｝'||d==='］')break;
        if(d==='"'||d==='\u201c'||d==='`'){ // A154 quote inside obj-value phrase is content unless it is the next key
          if(allowPunct&&p>i&&!nextIsKey(p)){const close=QUOTE_CLOSE[d];p++;
            while(p<t.length&&t[p]!==close){if(t[p]==='\\')p++;p++}
            if(p<t.length)p++;continue}break}
        if(/\s/.test(d)){ // stop before a following key word
          let q=p;while(q<t.length&&/\s/.test(t[q]))q++;
          if(keyPhraseEnd(q)>0)break; // A168/A169 hi - item:1 / hi /path:1, not phrase content
          let r=q;while(r<t.length&&!isDelim(t[r]))r++;
          let u=r;while(u<t.length&&/\s/.test(t[u]))u++;
          if(r>q&&(t[u]===':'||t[u]==='='||t[u]==='：')
            &&!(/^[+\-*/=<>%&|^~!]+$/.test(t.slice(q,r))&&t[u]==='=') // A160 x <= y / a += 1 compound op, not key "<"
            &&!(t[u]===':'&&t[u+1]==='/'&&t[u+2]==='/') // A151 scheme:// is not a key
            &&!/^[+-]?[\d.\uff10-\uff19]/.test(t.slice(q,r)))break}
          // A166 no multiword-key break here: {text:hello world b:2}
          // is phrase + missing-comma key b (A145), indistinguishable
          // from hi + "my key"; multiword needs comma or key position.
        p++}
      return p};
    for(let i=0;i<t.length;i++){const c=t[i];
      // A171 bracket/paren/angle/at-led key in key position: whole
      // key text, not a container/tag token. Value position keeps
      // A156 phrase / A151 tuple readings.
      if(c==='['||c==='('||c==='<'||c==='@'||c==='［'||c==='\u201c'||c==='\u2018'||c==='\u00ab'||c==='`'||c==='!'||c==='\u3010'||c==='\u300a'||c==='\uff08'||c==='\u300c'||c==='\u300e'||c==='\u3008'){ // A175 quote-led / A178 code-led / A181 image-link / A183 CJK bracket-led key before quote branch
        const f=top();
        if(f&&f.kind==='obj'&&(f.expect==='key'||f.expect==='sep')){
          const kpEnd=keyPhraseEnd(i);
          if(kpEnd>i){decideObj();if(prevVal)out+=',';
            out+=JSON.stringify(t.slice(i,kpEnd).replace(/\s+/g,' '));
            prev='x';prevVal=false;i=kpEnd-1;continue}}}
      if(elisionAt(t,i)&&(prev===':'||prev==='['||prev===','||prev===''||prevVal)){ // A153 'tis bare phrase
        const f=top();if(f&&f.kind==='obj'&&!f.decided)decideSet();
        if(prevVal)out+=',';
        const p=barePhrase(i,f&&f.kind==='obj'&&f.expect==='value');
        out+=JSON.stringify(t.slice(i,p).trim());
        valueDone();prev='x';prevVal=true;i=p-1;continue}
      if(quoteOpens(t,i)){
        const close=QUOTE_CLOSE[c];let j=i+1,val='',strOut,end;
        if(c==='"'){while(j<t.length){if(t[j]==='\\')j+=2;else if(t[j]==='"'){j++;break}else j++}
          strOut=t.slice(i,j);end=j}
        else{while(j<t.length&&t[j]!==close){const d=t[j];
            if(d==='\\'&&j+1<t.length){const e=t[j+1];
              const map={n:'\n',t:'\t',r:'\r',b:'\b',f:'\f',v:'\v',0:'\0'};
              if(e==='u'&&/^[0-9a-fA-F]{4}$/.test(t.slice(j+2,j+6))){
                val+=String.fromCharCode(parseInt(t.slice(j+2,j+6),16));j+=6}
              else if(e==='x'&&/^[0-9a-fA-F]{2}$/.test(t.slice(j+2,j+4))){
                val+=String.fromCharCode(parseInt(t.slice(j+2,j+4),16));j+=4}
              else{val+=e in map?map[e]:e;j+=2}
              continue}
            val+=d;j++}
          strOut=JSON.stringify(val);end=j+1}
        let k=end;while(k<t.length&&/\s/.test(t[k]))k++;
        const next=t[k],f=top();
        const keyPos=f&&f.kind==='obj'&&(f.expect==='key'||f.expect==='sep');
        // A154 quoted value + trailing bare words ("quoted" word) is
        // one phrase in object-value position; a following key still
        // splits (missing comma), array elements still split.
        if(f&&f.kind==='obj'&&f.expect==='value'&&next!==undefined
          &&next!==','&&next!==';'&&next!=='}'&&next!==']'&&next!=='｝'&&next!=='］'
          &&next!=='{'&&next!=='['&&next!=='｛'&&next!=='［'&&!nextIsKey(end)){
          let decoded;try{decoded=JSON.parse(strOut)}catch(_){decoded=val}
          const p=barePhrase(end,true);
          out+=JSON.stringify((decoded+t.slice(end,p)).trim());
          valueDone();prev='x';prevVal=true;i=p-1;continue}
        if(prevVal)out+=','; // A142
        out+=strOut;
        if(keyPos&&(next===':'||next==='='||next==='：')){
          decideObj();prev='"';prevVal=false}
        else if(keyPos&&next!==undefined&&next!==','&&next!==';'&&next!=='}'&&next!==']'
          &&next!=='｝'&&next!=='］'&&next!=='；'&&next!=='，'){
          decideObj();out+=':';f.expect='value';prev=':';prevVal=false} // A147 {"a" 1}
        else{if(keyPos)decideSet();valueDone();prev='"';prevVal=true} // A149 {"x","y"}
        i=end-1;continue}
      if(c==='{'||c==='['||FW_OPEN[c]){
        const open=FW_OPEN[c]||c;
        // A156 [note] first / {inner} brace: bracket-led obj value with
        // trailing bare words is one phrase. Inner top-level comma or
        // colon means a real array/set/map, keep structure.
        {const f0=top();
        // A172 bracket-led element phrase ([note] first, second)
        // same reading as A156 obj value; inner comma/colon keeps
        // real array ([1,2] word stays rollback, registered).
        if((f0&&((f0.kind==='obj'&&f0.expect==='value')||f0.kind==='arr'))
          ||(!f0&&prev==='')){ // provisional slice "[note] first" alone
          let depth=0,q=i,ok=false,bad=false;
          while(q<t.length){const e=t[q];
            if(quoteOpens(t,q)){const cl=QUOTE_CLOSE[e];q++;
              while(q<t.length&&t[q]!==cl){if(t[q]==='\\')q++;q++}q++;continue}
            if(e==='{'||e==='['||e==='｛'||e==='［')depth++;
            else if(e==='}'||e===']'||e==='｝'||e==='］'){depth--;
              if(depth===0){ok=true;q++;break}if(depth<0)break}
            else if(depth===1&&(e===':'||e==='='||e==='：'||e===','||e===';'))bad=true;
            q++}
          // A167 pure-number bracket [1] first is ordinal elements
          // (nodes:[1] first, 2] second]), not a bracket-led phrase;
          // [note] first (A156) unchanged.
          if(ok&&!bad&&!/^[+-]?[\d\uff10-\uff19]+$/.test(t.slice(i+1,q-1).trim())){
            let k=q;while(k<t.length&&/\s/.test(t[k]))k++;
            if(k>q&&k<t.length&&!isDelim(t[k])&&!nextIsKey(q)){
              const p=barePhrase(q,!!(f0&&f0.kind==='obj'));
              if(prevVal)out+=','; // A142 missing comma before element phrase
              out+=JSON.stringify(t.slice(i,p).trim());
              valueDone();prev='x';prevVal=true;i=p-1;continue}}}}
        if(prevVal)out+=','; // A142
        if(top()&&top().kind==='obj'&&!top().decided)decideSet(); // A149 {{..},{..}}
        const outIdx=out.length;out+=open;prev=open;prevVal=false;
        stack.push(open==='{'?{kind:'obj',expect:'key',decided:false,outIdx}:{kind:'arr'});
        continue}
      if(c==='('){ // A151 tuple (1,2) / () as array; (hello) stays bare string
        let depth=0,comma=false,match=-1,inS=false,esc=false,quote='"';
        for(let j=i;j<t.length;j++){const d=t[j];
          if(inS){if(esc)esc=false;else if(d==='\\')esc=true;else if(d===QUOTE_CLOSE[quote])inS=false;continue}
          if(quoteOpens(t,j)){inS=true;quote=d;continue}
          if(d==='('||d==='{'||d==='[')depth++;
          else if(d===')'||d==='}'||d===']'){depth--;if(depth===0){match=j;break}}
          else if(d===','&&depth===1)comma=true}
        const empty=match>i&&t.slice(i+1,match).trim()==='';
        if(match>i&&(comma||empty)&&(prev===':'||prev==='['||prev===','||prev==='{'||prev===''||prevVal)){
          if(prevVal)out+=',';
          if(top()&&top().kind==='obj'&&!top().decided)decideSet();
          out+='[';prev='[';prevVal=false;stack.push({kind:'paren'});continue}
        if((prev===':'||prev==='['||prev===','||prev===''||prevVal)&&/[\p{L}\p{N}]/u.test(t.slice(i,match>0?match+1:i+1))){
          if(prevVal)out+=',';if(top()&&top().kind==='obj'&&!top().decided)decideSet();
          const p=barePhrase(i);out+=JSON.stringify(t.slice(i,p).trim());
          valueDone();prev='x';prevVal=true;i=p-1;continue}
        out+=c;prev=c;prevVal=false;continue}
      if(c===')'){const f=top();
        if(f&&f.kind==='paren'){stack.pop();out+=']';prev=']';prevVal=true;valueDone()}
        else{out+=c;prev=c;prevVal=true}
        continue}
      if(c==='}'||c===']'||FW_CLOSE[c]){
        const close=FW_CLOSE[c]||c,f=stack.pop();
        if(f&&f.kind==='set'&&!f.commas&&(f.elems||0)<2)
          throw Error('single-element set'); // {bad} truncated object stays illegal, {1,2}/{1 2} set
        out+=f&&f.kind==='set'?']':close;prev=close;prevVal=true;valueDone();continue}
      if(c===';'||c==='；'||c==='，'||c===','){
        out+=',';prev=',';prevVal=false;
        const f=top();if(f){f.commas=(f.commas||0)+1;if(f.kind==='obj')f.expect='key'}continue} // A140
      if(c==='：'||c==='='||c===':'){
        out+=':';prev=':';prevVal=false;decideObj();
        const f=top();if(f&&f.kind==='obj')f.expect='value';
        if(c==='='&&t[i+1]==='>')i++;continue} // A141/A143, => hash-rocket too
      if(!isDelim(c)){
        let j=i;while(j<t.length&&!isDelim(t[j]))j++;
        const word=t.slice(i,j);let k=j;while(k<t.length&&/\s/.test(t[k]))k++;
        const next=t[k],valuePos=prev===':'||prev==='['||prev===','||prev==='';
        const f=top(),keyPos=f&&f.kind==='obj'&&(f.expect==='key'||f.expect==='sep');
        const keyColon=next===':'||next==='='||next==='：';
        // A179 kpEnd before keyColon: {x => y:1}/{a == b:1} the
        // spaced = is operator content, not the key separator.
        const kpEnd=keyPos?keyPhraseEnd(i):-1;
        if(kpEnd>i){decideObj();if(prevVal)out+=',';
          out+=JSON.stringify(t.slice(i,kpEnd).replace(/\s+/g,' '));
          prev='x';prevVal=false;i=kpEnd-1;continue}
        // A136/A141/A143/A150 key: word (or number) followed by colon
        if(keyPos&&keyColon){
          decideObj();if(prevVal)out+=',';out+=JSON.stringify(word);
          prev='x';prevVal=false;i=j-1;continue}
        if(((prev==='{'||prev===',')||prevVal)&&keyColon
          &&!/^[+-]?[\d.\uff10-\uff19]/.test(word)){
          if(prevVal)out+=',';out+=JSON.stringify(word);
          prev='x';prevVal=false;i=j-1;continue}
        // A147 missing colon {a 1} / {a hello}: plausible key then a
        // value token that is not itself a following key.
        const litWord=/^(true|false|null|True|False|None|TRUE|FALSE|NULL|NONE|undefined|NaN|Infinity)$/.test(word);
        const mkEnd=keyPos&&!litWord?multiKey(i):-1; // A166 {my key:1} whole key, {a b c:1} not a="b",c=1
        if(mkEnd>i){decideObj();if(prevVal)out+=',';
          out+=JSON.stringify(t.slice(i,mkEnd).replace(/\s+/g,' '));
          prev='x';prevVal=false;i=mkEnd-1;continue}
        if(keyPos&&!litWord&&/^[\p{L}_]/u.test(word)&&next!==undefined
          &&next!==','&&next!==';'&&next!=='}'&&next!==']'&&next!=='｝'&&next!=='］'){
          let isValue=true;
          if(!quoteOpens(t,k)&&next!=='{'&&next!=='['&&next!=='｛'&&next!=='［'&&next!=='('){
            let r=k;while(r<t.length&&!isDelim(t[r]))r++;
            let u=r;while(u<t.length&&/\s/.test(t[u]))u++;
            if(r===k||t[u]===':'||t[u]==='='||t[u]==='：')isValue=false}
          if(isValue){decideObj();if(prevVal)out+=',';
            out+=JSON.stringify(word)+':';f.expect='value';
            prev=':';prevVal=false;i=j-1;continue}}
        // A155 thousands groups in obj value (1,000 / 1,000,000.5):
        // comma+exactly-3-digits, no space. Array [1,000] keeps the
        // two-element reading. Trailing bare words make it a phrase.
        if(f&&f.kind==='obj'&&f.expect==='value'
          &&/^[+-]?\d{1,3}$/.test(word)&&/^,\d{3}(?!\d)/.test(t.slice(j))){
          let e=j;while(/^,\d{3}(?!\d)/.test(t.slice(e)))e+=4;
          const frac=/^\.\d+/.exec(t.slice(e));if(frac)e+=frac[0].length;
          let k2=e;while(k2<t.length&&/\s/.test(t[k2]))k2++;
          if(k2<t.length&&!isDelim(t[k2])&&!nextIsKey(e)){
            const p=barePhrase(i,true);
            out+=JSON.stringify(t.slice(i,p).trim());
            valueDone();prev='x';prevVal=true;i=p-1;continue}
          out+=t.slice(i,e).replace(/,/g,'');
          valueDone();prev='x';prevVal=true;i=e-1;continue}
        // A158 numeric colon at value start (12:30 time / 3:1 ratio /
        // 10:30-11:00 range) is a phrase string; phrase-internal was
        // already content, value-led read 12 as number then colon as
        // key colon and rolled back. Numeric KEY {12:30} unchanged.
        if(!keyPos&&(valuePos||prevVal)&&/^[+-]?[\d\uff10-\uff19]+$/.test(word)
          &&((t[j]===':'||t[j]==='：')&&/[\d\uff10-\uff19]/.test(t[j+1]||'')
            ||/^\s*[:：]\s*[\d\uff10-\uff19]/.test(t.slice(j)))){ // A162 spaced 12 : 30 / 12: 30 too
          const p=barePhrase(i,!!(f&&f.kind==='obj'&&f.expect==='value'));
          out+=JSON.stringify(t.slice(i,p).trim());
          valueDone();prev='x';prevVal=true;i=p-1;continue}
        // A164 ordinal-led phrase (1) first / 1)first): number then
        // ')' then a word is a list marker, not number + stray paren.
        // A167 bracket ordinal (1] first / 1]first / 1 ] first) same;
        // barePhrase would break at ']', so consume from after it.
        // A real array close ([1], [1,2]) has no word after ']'.
        if((valuePos||prevVal||keyPos)&&((/^[+-]?[\d\uff10-\uff19]+$/.test(word)
          &&((t[j]===')'&&/^[\p{L}\p{N}]/u.test(t.slice(j+1).replace(/^\s+/,'')))
            ||(/^\s*\]/.test(t.slice(j))&&/^[\p{L}\p{N}]/u.test(t.slice(j).replace(/^\s*\]\s*/,'')))))
          // A172 dot ordinal (1. first): word token carries the dot;
          // 1.5 decimal and bare [1.] number unchanged.
          ||(/^[+-]?[\d\uff10-\uff19]+\.$/.test(word)&&next!==undefined
            &&/[\p{L}]/u.test(next)))){
          if(keyPos)decideSet();if(prevVal)out+=',';
          const allow=!!(f&&f.kind==='obj'&&f.expect==='value');
          const p=t[j]===')'||word.endsWith('.')?barePhrase(i,allow)
            :barePhrase(j+t.slice(j).indexOf(']')+1,allow);
          out+=JSON.stringify(t.slice(i,p).trim());
          valueDone();prev='x';prevVal=true;i=p-1;continue}
        // A154 number/literal + trailing bare words (123 abc, true
        // story) is one phrase in object-value position only.
        // A163 number-led phrase word+number (3 to 5 / 3 days 5
        // nights) is phrase content, not a missing-colon key: the
        // number already committed this value to a phrase. A real
        // following key (days:5) still splits.
        if(f&&f.kind==='obj'&&f.expect==='value'&&next!==undefined
          &&next!==','&&next!==';'&&next!=='}'&&next!==']'&&next!=='｝'&&next!=='］'
          &&next!=='{'&&next!=='['&&next!=='｛'&&next!=='［'
          &&(!nextIsKey(j)||((numVar(word)!==null||/^(true|false|null|True|False|None|TRUE|FALSE|NULL|NONE)$/.test(word))&&(()=>{let r=k;
            while(r<t.length&&!isDelim(t[r]))r++;
            let u=r;while(u<t.length&&/\s/.test(t[u]))u++;
            return r>k&&t[u]!==':'&&t[u]!=='='&&t[u]!=='：'
              &&/^[+-]?[\d.\uff10-\uff19]/.test(t.slice(u))})()))
          &&(numVar(word)!==null||/^(true|false|null|True|False|None|TRUE|FALSE|NULL|NONE)$/.test(word))){
          const p=barePhrase(i,true);
          out+=JSON.stringify(t.slice(i,p).trim());
          valueDone();prev='x';prevVal=true;i=p-1;continue}
        const lit={True:'true',False:'false',None:'null',undefined:'null',
          NaN:'null',Infinity:'null',TRUE:'true',FALSE:'false',NULL:'null',NONE:'null','-Infinity':'null','-NaN':'null','+Infinity':'null','+NaN':'null',
          true:'true',false:'false',null:'null'}[word];
        if(lit!==undefined&&(valuePos||prevVal||keyPos)){
          if(keyPos)decideSet();if(prevVal)out+=',';out+=lit;
          valueDone();prev='x';prevVal=true;i=j-1;continue}
        const num=numVar(word);
        if(num!==null&&(valuePos||prevVal||keyPos)){
          if(keyPos)decideSet();if(prevVal)out+=',';out+=num;
          valueDone();prev='x';prevVal=true;i=j-1;continue}
        if((valuePos||prevVal||keyPos)&&(/[\p{L}\p{N}]/u.test(word)
          ||(/^[-\*\+>#|~$%&^]+$/.test(word)&&next!==undefined&&/[\p{L}\p{N}]/u.test(next)) // A164 marker-led (- item/* item/> quote/# head/| a | b |); marker alone stays illegal
          ||(/[^\x00-\x7F]/.test(word)&&/[\p{S}\u2022\u00a7\u00b6\u2020\u2013\u2014]/u.test(word)))){ // A145/A149/A159 symbol/emoji-led phrase; ASCII symbol-only stays illegal
          if(keyPos)decideSet();
          if(prevVal)out+=',';
          const p=barePhrase(i,!!(f&&f.kind==='obj'&&f.expect==='value')); // A152
          out+=JSON.stringify(t.slice(i,p).trim());
          valueDone();prev='x';prevVal=true;i=p-1;continue}
        out+=word;prev='x';prevVal=true;i=j-1;continue}
      if(c==='/'&&(prev===':'||prev==='['||prev===','||prev==='{'||prev===''||prevVal)
        &&/^[\p{L}\p{N}]/u.test(t.slice(i+1).replace(/^\s+/,''))){ // A165 slash-led path (/path/to, / path); lone / stays illegal, //host is comment-ambiguous
        const f=top(),kpEnd=f&&f.kind==='obj'&&(f.expect==='key'||f.expect==='sep')?keyPhraseEnd(i):-1;
        if(kpEnd>i){decideObj();if(prevVal)out+=','; // A169 {/path:1} whole key, not set element
          out+=JSON.stringify(t.slice(i,kpEnd).replace(/\s+/g,' '));
          prev='x';prevVal=false;i=kpEnd-1;continue}
        if(f&&f.kind==='obj'&&!f.decided)decideSet();
        if(prevVal)out+=',';
        const p=barePhrase(i,!!(f&&f.kind==='obj'&&f.expect==='value'));
        out+=JSON.stringify(t.slice(i,p).trim());
        valueDone();prev='x';prevVal=true;i=p-1;continue}
      out+=c;if(!/\s/.test(c)){prev=c;prevVal=false}}
    return out}
  stripTrailingCommas(t){
    let out='',inStr=false,esc=false;
    for(let i=0;i<t.length;i++){const c=t[i];
      if(inStr){out+=c;if(esc)esc=false;else if(c==='\\')esc=true;else if(c==='"')inStr=false;continue}
      if(c==='"'){inStr=true;out+=c;continue}
      if(c===','){let j=i+1;while(j<t.length&&/\s/.test(t[j]))j++;
        if(t[j]==='}'||t[j]===']')continue}
      out+=c}
    return out}
  scanNodes(){
    const f=this.frame;if(f.kind!=='json'||f.nodesDone)return; // A103
    const t=f.text;
    if(f.nodesStart<0){const s=this.findNodesArray(t);if(s<0)return;f.nodesStart=s;f.scanPos=s}
    // A79: any JSON value may be a node (primitive/string/array), not
    // only objects — old scan skipped them, indices shifted, whole
    // frame died on provisional mismatch. Authority bridges still
    // reject non-object nodes at commit (badNodes); display layer
    // must not lose the frame.
    const emit=end=>{const start=f.nodeStart;f.nodeStart=-1;f.nodeKind=null;
      let slice=t.slice(start,end);
      if(f.yamlNodes&&/^\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`|[\p{L}_][\p{L}\p{N}_-]*)\s*(?::(?![/])|=|：)(?:\s|$)/u.test(slice))
        slice='{'+slice+'}'; // A148 YAML map item provisional = commit object
      let node;try{node=this.parseLenient(slice,!f.yamlNodes&&/^\s*-\s/.test(slice))}catch(e){return} // A126 provisional must parse what commit parses; A164 "- item" element
      try{f.provisional.push(JSON.parse(JSON.stringify(node)))}catch(_){f.poison=true;f.provisional.push(node)} // A84 isolation copy; copy failure (deep nest) poisons frame -> rollback, never silent commit
      // A90: host onProvisional throw counted, not silently swallowed
      // in same catch as parse errors (standalone layer observability).
      if(this.onProvisional)try{this.onProvisional(node,f.provisional.length-1)}catch(e){this.callbackErrors++}}; // A114
    for(let i=f.scanPos;i<t.length;i++){const c=t[i];
      if(this.destroyRequested){f.scanPos=i;return} // A78
      if(!f.inStr){ // A133 comment braces/quotes carry no depth/string
        if(f.comment){const cs={comment:f.comment};
          if(this.stepComment(cs,c)){f.comment=cs.comment;continue}f.comment=null}
        else if(c==='/'){if(i===t.length-1){f.scanPos=i;return}
          if((t[i+1]==='/'||t[i+1]==='*')&&!urlSlash(t,i)){
            if(f.depth===0&&f.nodeStart>=0&&f.nodeKind==='primitive')emit(i);
            f.comment=t[i+1]==='/'?'line':'block';continue}}}
      if(f.inStr){if(f.esc)f.esc=false;else if(c==='\\')f.esc=true;
        else if(c===QUOTE_CLOSE[f.quote||'"']){f.inStr=false;
          if(f.depth===0&&f.nodeKind==='string')emit(i+1)}
        continue}
      if(f.yamlNodes&&f.depth===0&&c==='-'&&/^\s*$/.test(t.slice(t.lastIndexOf('\n',i-1)+1,i))){ // A148 dash separator
        if(i===t.length-1){f.scanPos=i;return}
        if(t[i+1]===' '||t[i+1]==='\t'){if(f.nodeStart>=0)emit(i);continue}}
      if(quoteOpens(t,i)){
        if(f.depth===0&&f.nodeKind==='bare')continue; // A145 quote char inside bare phrase node
        if(f.depth===0&&f.nodeStart>=0)emit(i); // A142 primitive then string, missing comma
        if(f.depth===0){f.nodeStart=i;f.nodeKind='string'}
        f.inStr=true;f.quote=c;continue}
      if(c==='{'||c==='['||FW_OPEN[c]||(c==='('&&((f.depth===0&&f.nodeStart<0)||(f.nodeKind==='container'&&t[f.nodeStart]==='(')))){ // A146/A151
        if(f.depth===0&&f.nodeStart>=0&&f.nodeKind!=='container')emit(i); // A142/A145 primitive/bare then container
        if(f.depth===0&&f.nodeStart<0){f.nodeStart=i;f.nodeKind='container'}
        f.depth++;continue}
      if(c==='}'||c===']'||FW_CLOSE[c]||(c===')'&&f.depth>0&&f.nodeKind==='container'&&t[f.nodeStart]==='(')){
        if(f.depth===0){
          // A167 [1] first] bracket ordinal: ']' after a bare number
          // with a word after it is phrase content, not nodes close.
          // Chunk ending at ']' holds and reprocesses (next chunk
          // decides close vs ordinal); a real close has ,/}/fence next.
          if(c===']'&&f.nodeStart>=0&&f.nodeKind!=='container'
            &&/^[+-]?[\d\uff10-\uff19]+\s*$/.test(t.slice(f.nodeStart,i))){
            const rest=t.slice(i+1);
            if(/^\s*$/.test(rest)){f.scanPos=i;return}
            if(/^\s*[\p{L}\p{N}]/u.test(rest)){f.nodeKind='bare';continue}}
          if(f.nodeStart>=0)emit(i);f.nodesDone=true;f.scanPos=t.length;return} // A103 nodes array closed: tail keys in later chunks ("other":[2,3]) were scanned as extra provisional nodes, mismatch rolled back a valid frame; same-chunk tail was skipped, chunk-boundary dependent
        // A167 ordinal ']' inside a container ({text:1] first} /
        // {1] first:1}) is phrase/key content, not a close: number
        // after : , { [ and a word after ']'. Chunk ending at ']'
        // holds and reprocesses.
        if(c===']'&&f.nodeStart>=0
          &&/[:,\[{]\s*[+-]?[\d\uff10-\uff19]+\s*$/.test(t.slice(f.nodeStart,i))){
          const rest=t.slice(i+1);
          if(/^\s*$/.test(rest)){f.scanPos=i;return}
          if(/^\s*[\p{L}\p{N}]/u.test(rest))continue}
        f.depth--;
        if(f.depth===0&&f.nodeStart>=0){
          // A172 paren/bracket phrase element ((1) first / (hello)
          // world / [note] first): closed tag + trailing word is
          // one bare node, not tag node + word node. Inner comma/
          // colon = real tuple/array/object, emit as before.
          // Chunk ending at the close holds and reprocesses.
          const slice=t.slice(f.nodeStart,i+1);
          if((slice[0]==='('||slice[0]==='[')&&!/[:,;]/.test(slice.slice(1,-1))){
            const rest=t.slice(i+1);
            if(/^\s*$/.test(rest)){f.depth=1;f.scanPos=i;return}
            if(/^\s+[\p{L}\p{N}]/u.test(rest)){f.nodeKind='bare';continue}}
          emit(i+1)}
        continue}
      if(f.depth===0){
        if(f.yamlNodes&&c===','&&/^\s*$/.test(t.slice(t.lastIndexOf('\n',i-1)+1,i))){
          if(f.nodeStart>=0)emit(i);f.nodesDone=true;f.scanPos=t.length;return} // A148 list ended, sibling keys follow
        if(c===','||c===';'||c==='；'||c==='，'||/\s/.test(c)){ // A140
          if(f.nodeStart>=0&&(f.nodeKind==='primitive'||f.nodeKind==='bare')){
            // A145 bare phrase node ([hello world]) holds across
            // spaces until a real separator; literals/numbers emit.
            const slice=t.slice(f.nodeStart,i).trim();
            // A162 chunk ends inside a possible spaced colon
            // ([12 |: 30], [12 :| 30]): hold, reprocess next chunk.
            if(/\s/.test(c)&&/^[+-]?[\d\uff10-\uff19]+(\s*[:：])?$/.test(slice)
              &&/^\s*[:：]?\s*$/.test(t.slice(i))){f.scanPos=i;return}
            if(/\s/.test(c)&&(f.nodeKind==='bare'||(f.nodeKind==='primitive'
              &&(/^[+-]?[\d\uff10-\uff19]+\)$/.test(slice) // A164 [1) first] holds, no early emit
              ||/^[+-]?[\d\uff10-\uff19]+\.$/.test(slice) // A172 [1. first] holds
              ||/^[+-]?[\d\uff10-\uff19]+\s*[:：]\s*[\d\uff10-\uff19]/.test(slice) // A158/A162 [12:30 pm]/[12 : 30] holds
              ||(/^[+-]?[\d\uff10-\uff19]+$/.test(slice)&&/^\s+[:：]\s*[\d\uff10-\uff19]/.test(t.slice(i))) // A162 don't emit 12 before spaced colon
              ||(!/^(true|false|null|True|False|None|TRUE|FALSE|NULL|NONE|undefined|NaN|-?Infinity)$/.test(slice)
              &&!/^[+-]?[\d.\uff10-\uff19]/.test(slice))))))f.nodeKind='bare'; // A148 bare/map item holds across lines
            else emit(i)}
          continue}
        if(f.nodeStart<0){f.nodeStart=i;f.nodeKind='primitive'}}
    }
    f.scanPos=t.length;
  }
}
export { PrefixStream };

/**
 * 围栏体宽容解析（修复第三层）：JSON.parse 与 fenceRepair 两层都失败后，
 * 把信封体包进 nodes 数组喂 PrefixStream，取回容错解析值。
 * 只回值不授权：信封标记、组件校验、意图授权仍走生产正式链路。
 * 解析不出/形状不对一律回 null，调用方按原失败路径处理（不静默吞）。
 */
export function tolerantParseFenceBody(body: string): unknown | null {
  if (typeof body !== 'string' || !body.trim()) return null;
  let doc: { nodes?: unknown[] } | null = null;
  let failed = false;
  const stream = new PrefixStream({
    onText() {},
    onProvisional() {},
    onDocument(d: { nodes?: unknown[] }) { doc = d; },
    onError() { failed = true; },
    onRollback() { failed = true; },
  });
  try {
    stream.push(':::inpage json\n{"nodes":[' + body + ']}\n:::\n');
    stream.finish();
  } catch { return null; }
  if (failed || !doc || !Array.isArray(doc.nodes) || doc.nodes.length !== 1) return null;
  return doc.nodes[0] ?? null;
}
