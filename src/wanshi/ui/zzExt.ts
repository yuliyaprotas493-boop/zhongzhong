// @ts-nocheck
/* 合进源码（v1.3.37）：正文排版层 + 自定义背景存 IndexedDB。
   原样移植自合作方给的单文件外挂模块 <script id="zz-ext">（基于 v1.3.34），
   只改了一处：外层立即执行改成导出的 initZzExt()，由 main.ts 在挂载 App 前调用；
   其余代码、注释、行为一字不动。类型检查用 @ts-nocheck 跳过——这是对方的现成代码，
   不重写。类型安全的调用口（window.__zzBg / __zzTypo）见 ./zzBgApi.ts。 */
/* 种种 v1.3.34 外挂模块：正文排版层（wanshi.typography.v1）+ 自定义背景存 IndexedDB（wanshi-assets）
   作为独立 classic script 放在主 module 之前执行：window.__zzBg 在 App 读取背景前就已存在；DOM 挂载等 DOMContentLoaded。 */
export function initZzExt() {
'use strict';
var D=document, H=D.documentElement, W=window;
function lsGet(k){try{return localStorage.getItem(k)}catch(e){return null}}
function lsSet(k,v){try{localStorage.setItem(k,v);return true}catch(e){return false}}
function lsDel(k){try{localStorage.removeItem(k)}catch(e){}}
function jparse(s){try{return JSON.parse(s)}catch(e){return null}}
/* 主题变量写在 .game-shell / .settings-view 上（不在 html），挂到 body 的面板/提示要从那里抄一份，才能跟随 night、liquid 等主题 */
var THEME_VARS=['--paper-rgb','--surface-rgb','--ink-rgb','--muted-rgb','--line-rgb','--accent-rgb','--red-rgb','--shade-rgb','--paper','--surface','--ink','--muted','--line','--accent','--red','--glass-panel-fill','--glass-panel-blur','--glass-panel-border','--glass-panel-shadow'];
function syncTheme(target){
  if(!target)return;
  var src=(sheetFromSettings&&D.querySelector('.settings-view'))||D.querySelector('.game-shell')||D.querySelector('.app')||H;
  var cs=getComputedStyle(src);
  THEME_VARS.forEach(function(v){var x=cs.getPropertyValue(v);if(x&&x.trim())target.style.setProperty(v,x.trim());else target.style.removeProperty(v)});
}
var sheetFromSettings=false;
var toastEl=null,toastT=0;
function toast(msg){
  if(!D.body)return;
  if(!toastEl){toastEl=D.createElement('div');toastEl.className='zz-toast';toastEl.setAttribute('role','status');D.body.appendChild(toastEl)}
  syncTheme(toastEl);toastEl.textContent=msg;toastEl.classList.add('show');clearTimeout(toastT);
  toastT=setTimeout(function(){toastEl.classList.remove('show')},3200);
}
function fmtBytes(n){if(!(n>=0))return '—';if(n<1024)return n+' B';if(n<1048576)return (n/1024).toFixed(n<10240?1:0)+' KB';if(n<1073741824)return (n/1048576).toFixed(1)+' MB';return (n/1073741824).toFixed(1)+' GB'}

/* ===================================================================
   一、自定义背景：IndexedDB Blob 存储
   localStorage 只存 {mode:'image', assetId, blur}；旧版本读到这种数据时，
   因没有 image 字段会按自己的校验退回默认「宣纸底」，不会崩。
   =================================================================== */
var BG_KEY='wanshi.background.v1', DB_NAME='wanshi-assets', STORE='assets';
var dbP=null, pending={}, legacyMap=null, curUrl=null, curMeta=null;
function openDB(){
  if(dbP)return dbP;
  dbP=new Promise(function(res,rej){
    try{
      if(!W.indexedDB)return rej(new Error('no idb'));
      var r=W.indexedDB.open(DB_NAME,1);
      r.onupgradeneeded=function(){var db=r.result;if(!db.objectStoreNames.contains(STORE))db.createObjectStore(STORE,{keyPath:'id'})};
      r.onsuccess=function(){res(r.result)};
      r.onerror=function(){rej(r.error||new Error('idb open failed'))};
      r.onblocked=function(){rej(new Error('idb blocked'))};
      setTimeout(function(){rej(new Error('idb timeout'))},4000);
    }catch(e){rej(e)}
  });
  dbP.catch(function(){});
  return dbP;
}
function tx(mode,fn){return openDB().then(function(db){return new Promise(function(res,rej){
  var t=db.transaction(STORE,mode),s=t.objectStore(STORE),out;
  var q=fn(s);if(q)q.onsuccess=function(){out=q.result};
  t.oncomplete=function(){res(out)};t.onerror=function(){rej(t.error)};t.onabort=function(){rej(t.error||new Error('abort'))};
})})}
function idbPut(rec){return tx('readwrite',function(s){return s.put(rec)})}
function idbGet(id){return tx('readonly',function(s){return s.get(id)})}
function idbDel(id){return tx('readwrite',function(s){return s.delete(id)})}
function idbKeys(){return tx('readonly',function(s){return s.getAllKeys()})}

function loadImg(blob){
  if(W.createImageBitmap){return createImageBitmap(blob).catch(function(){return viaImg(blob)})}
  return viaImg(blob);
}
function viaImg(blob){return new Promise(function(res,rej){var u=URL.createObjectURL(blob),im=new Image;im.onload=function(){res(im);setTimeout(function(){URL.revokeObjectURL(u)},0)};im.onerror=function(){URL.revokeObjectURL(u);rej(new Error('decode'))};im.src=u})}
function toBlob(c,type,q){return new Promise(function(res){try{c.toBlob(function(b){res(b)},type,q)}catch(e){res(null)}})}
/* 长边≤1600，优先 WebP 0.8，不支持则 JPEG 0.85 */
function compress(blob){
  return loadImg(blob).then(function(img){
    var w=img.width||img.naturalWidth,h=img.height||img.naturalHeight;
    if(!w||!h)throw new Error('size');
    var k=Math.min(1,1600/Math.max(w,h)),cw=Math.max(1,Math.round(w*k)),ch=Math.max(1,Math.round(h*k));
    var c=D.createElement('canvas');c.width=cw;c.height=ch;
    var g=c.getContext('2d');g.drawImage(img,0,0,cw,ch);
    if(img.close)try{img.close()}catch(e){}
    return toBlob(c,'image/webp',0.8).then(function(b){
      if(b&&b.type==='image/webp')return b;
      return toBlob(c,'image/jpeg',0.85);
    }).then(function(b){
      if(!b)throw new Error('encode');
      /* 原图已经足够小、尺寸也未缩：保留更小的那个 */
      if(k===1&&blob.size<b.size&&/^image\/(jpeg|webp|png)$/.test(blob.type))return {blob:blob,w:cw,h:ch};
      return {blob:b,w:cw,h:ch};
    });
  });
}
function blobToDataURL(b){return new Promise(function(res,rej){var r=new FileReader;r.onload=function(){res(String(r.result))};r.onerror=function(){rej(r.error)};r.readAsDataURL(b)})}
function dataURLToBlob(u){var m=/^data:([^;,]+);base64,(.*)$/.exec(u);if(!m)throw new Error('bad dataURL');var bin=atob(m[2]),n=bin.length,a=new Uint8Array(n);for(var i=0;i<n;i++)a[i]=bin.charCodeAt(i);return new Blob([a],{type:m[1]})}
function setBgUrl(url,meta){
  if(curUrl&&curUrl!==url)try{URL.revokeObjectURL(curUrl)}catch(e){}
  curUrl=url;curMeta=meta||null;
  if(url)H.style.setProperty('--zz-user-bg','url("'+url+'")');else H.style.removeProperty('--zz-user-bg');
}
function newId(){return 'bg-'+Date.now().toString(36)+Math.random().toString(36).slice(2,7)}
function requestPersist(){try{if(navigator.storage&&navigator.storage.persist)return navigator.storage.persist().catch(function(){return false})}catch(e){}return Promise.resolve(false)}
function readRef(){var o=jparse(lsGet(BG_KEY));return o&&typeof o==='object'?o:null}
function gc(){
  return openDB().then(function(){return idbKeys()}).then(function(keys){
    var ref=readRef(),keep=ref&&ref.assetId,now=Date.now();
    return Promise.all((keys||[]).map(function(k){
      if(k===keep||pending[k]&&now-pending[k]<10*60*1000)return null;
      return idbDel(k).catch(function(){});
    }));
  }).catch(function(){});
}
var bootP=(function(){
  return openDB().then(function(){
    var ref=readRef();
    if(ref&&ref.mode==='image'&&typeof ref.assetId==='string'&&ref.assetId){
      return idbGet(ref.assetId).then(function(rec){
        if(rec&&rec.blob){setBgUrl(URL.createObjectURL(rec.blob),rec);return}
        /* 引用在、图没了（浏览器清理或被删）：回到默认，并提示一次 */
        var again=readRef();if(again&&again.assetId===ref.assetId)lsDel(BG_KEY);
        whenReady(function(){toast('自定义背景图已被浏览器清理，已改回宣纸底；可在 设置 › 主题 › 背景 重新上传。')});
      });
    }
    if(ref&&ref.mode==='image'&&typeof ref.image==='string'&&/^data:image\//.test(ref.image))return migrate(ref);
  }).then(gc,function(e){/* IndexedDB 不可用：保持旧逻辑 */});
})();
function migrate(ref){
  var legacy=ref.image,id=newId(),src;
  try{src=dataURLToBlob(legacy)}catch(e){return}
  pending[id]=Date.now();
  return compress(src).catch(function(){return {blob:src,w:0,h:0}}).then(function(out){
    var rec={id:id,blob:out.blob,type:out.blob.type,w:out.w,h:out.h,bytes:out.blob.size,createdAt:Date.now(),from:'migrate',legacyBytes:legacy.length};
    return idbPut(rec).then(function(){return idbGet(id)}).then(function(back){
      if(!back||!back.blob||back.blob.size!==out.blob.size)throw new Error('verify');
      var cur=readRef();
      if(!cur||cur.image!==legacy){return idbDel(id)} /* 期间用户换了背景，放弃本次迁移 */
      if(!lsSet(BG_KEY,JSON.stringify({mode:'image',assetId:id,blur:cur.blur})))throw new Error('ls write');
      legacyMap={image:legacy,id:id};
      setBgUrl(URL.createObjectURL(back.blob),back);
      W.__zzBg.lastMigration={ok:true,id:id,fromChars:legacy.length,toBytes:back.blob.size,type:back.type};
    });
  }).catch(function(e){W.__zzBg.lastMigration={ok:false,error:String(e&&e.message||e)};return idbDel(id).catch(function(){})})
    .then(function(){delete pending[id]});
}
W.__zzBg={
  ready:bootP,
  /* 设置页上传入口调用：返回 {image:'',assetId} 或（IDB 不可用时）{image:压缩后的 dataURL} */
  ingest:function(file){
    return compress(file).then(function(out){
      return openDB().then(function(){
        var id=newId(),rec={id:id,blob:out.blob,type:out.blob.type,w:out.w,h:out.h,bytes:out.blob.size,createdAt:Date.now(),from:'upload',srcBytes:file.size};
        pending[id]=Date.now();
        return idbPut(rec).then(function(){return idbGet(id)}).then(function(back){
          if(!back||!back.blob)throw new Error('verify');
          requestPersist();
          setBgUrl(URL.createObjectURL(back.blob),back);
          return {image:'',assetId:id};
        });
      },function(){
        return blobToDataURL(out.blob).then(function(u){return {image:u}});
      });
    });
  },
  /* App 写 localStorage 前调用：把内存里的对象换成只含引用的存储形态 */
  toStored:function(e){
    if(!e||e.mode!=='image')return e;
    if(e.assetId)return {mode:'image',assetId:e.assetId,blur:e.blur};
    if(legacyMap&&e.image===legacyMap.image)return {mode:'image',assetId:legacyMap.id,blur:e.blur};
    return e;
  },
  gc:function(){setTimeout(gc,0)},
  info:function(){
    var ref=readRef(),out={ref:ref,meta:curMeta?{type:curMeta.type,w:curMeta.w,h:curMeta.h,bytes:curMeta.bytes}:null,idb:false};
    var lsBytes=0;try{for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);lsBytes+=(k.length+(localStorage.getItem(k)||'').length)*2}}catch(e){}
    out.lsBytes=lsBytes;
    var st=navigator.storage;
    return Promise.all([
      openDB().then(function(){out.idb=true},function(){}),
      st&&st.estimate?st.estimate().then(function(r){out.usage=r.usage;out.quota=r.quota},function(){}):null,
      st&&st.persisted?st.persisted().then(function(p){out.persisted=p},function(){}):null
    ]).then(function(){
      if(ref&&ref.assetId&&!out.meta)return idbGet(ref.assetId).then(function(r){if(r)out.meta={type:r.type,w:r.w,h:r.h,bytes:r.bytes}},function(){});
    }).then(function(){return out});
  }
};

/* ===================================================================
   二、正文排版层
   =================================================================== */
var TY_KEY='wanshi.typography.v1', RD_KEY='wanshi.reader.preferences.v1';
var SERIF_SYS='var(--serif)';
var FONTS={
  'sys-serif':{name:'系统宋体',stack:SERIF_SYS},
  'sys-sans':{name:'系统黑体',stack:'-apple-system,BlinkMacSystemFont,"PingFang SC","HarmonyOS Sans SC","MiSans","Hiragino Sans GB","Noto Sans CJK SC","Source Han Sans SC","Microsoft YaHei",sans-serif'},
  'noto-serif':{name:'思源宋体',family:'Source Han Serif CN VF',stack:'"Source Han Serif CN VF","Source Han Serif SC","Noto Serif CJK SC",'+SERIF_SYS,
    src:['https://cdn.jsdelivr.net/npm/@chinese-fonts/syst@3.0.0/dist/SourceHanSerifCN/result.css','https://chinese-fonts-cdn.netlify.app/packages/syst/dist/SourceHanSerifCN/result.css']},
  'wenkai':{name:'霞鹜文楷',family:'LXGW WenKai Screen',stack:'"LXGW WenKai Screen","LXGW WenKai","Kaiti SC",STKaiti,KaiTi,'+SERIF_SYS,
    src:['https://cdn.jsdelivr.net/npm/@chinese-fonts/lywkpmydb@2.0.0/dist/LXGWWenKaiScreen/result.css','https://chinese-fonts-cdn.netlify.app/packages/lywkpmydb/dist/LXGWWenKaiScreen/result.css','https://cdn.jsdelivr.net/npm/lxgw-wenkai-screen-webfont@1.7.0/lxgwwenkaiscreen.css']},
  'zhuque':{name:'朱雀仿宋',family:'Zhuque Fangsong (technical preview)',stack:'"Zhuque Fangsong (technical preview)",STFangsong,FangSong,"FangSong_GB2312",'+SERIF_SYS,
    src:['https://cdn.jsdelivr.net/npm/@chinese-fonts/zqfs@3.0.0/dist/ZhuqueFangsong-Regular/result.css','https://chinese-fonts-cdn.netlify.app/packages/zqfs/dist/ZhuqueFangsong-Regular/result.css']}
};
var FONT_ORDER=['sys-serif','sys-sans','noto-serif','wenkai','zhuque'];
var RANGE={fs:[14,28,1],lh:[1.4,2.4,0.05],ps:[0,1.5,0.1],ls:[-0.02,0.12,0.01],mx:[12,40,1]};
/* 「原版」对应 v1.3.33 手机端实际观感，用作从原版开始微调的起点 */
var ORIGINAL={body:'sys-serif',title:'sys-serif',fs:16,lh:1.9,ps:0.9,ls:0.02,mx:16,indent:2,justify:false,dim:false};
var PRESETS=[
  {id:'guju',name:'古卷',p:{body:'noto-serif',title:'zhuque',fs:18,lh:1.85,ps:0.6,ls:0.02,mx:22,indent:2,justify:true,dim:false}},
  {id:'shouzha',name:'手札',p:{body:'wenkai',title:'wenkai',fs:18,lh:1.9,ps:0.8,ls:0.02,mx:22,indent:2,justify:true,dim:false}},
  {id:'jianming',name:'简明',p:{body:'sys-sans',title:'sys-sans',fs:17,lh:1.7,ps:0.5,ls:0,mx:18,indent:0,justify:false,dim:false}},
  {id:'yedu',name:'夜读',p:{body:'noto-serif',title:'zhuque',fs:19,lh:2.0,ps:0.8,ls:0.03,mx:22,indent:2,justify:true,dim:true}},
  {id:'dazi',name:'大字护眼',p:{body:'sys-sans',title:'sys-sans',fs:22,lh:1.8,ps:0.8,ls:0.02,mx:16,indent:2,justify:false,dim:false}}
];
var MAX_MINE=6;
function clamp(v,r){v=Number(v);if(!isFinite(v))return null;v=Math.min(r[1],Math.max(r[0],v));var s=r[2];return Math.round(v/s)*s}
function round(v,d){var m=Math.pow(10,d);return Math.round(v*m)/m}
function sanitizeP(p){
  p=p&&typeof p==='object'?p:{};var o={};
  o.body=FONTS[p.body]?p.body:ORIGINAL.body;
  o.title=FONTS[p.title]?p.title:o.body;
  ['fs','lh','ps','ls','mx'].forEach(function(k){var v=clamp(p[k],RANGE[k]);o[k]=v==null?ORIGINAL[k]:round(v,2)});
  o.indent=p.indent===0||p.indent===1||p.indent===2?p.indent:2;
  o.justify=p.justify===true;o.dim=p.dim===true;
  return o;
}
function loadState(){
  var s=jparse(lsGet(TY_KEY));
  var st={v:1,on:false,preset:'original',p:Object.assign({},ORIGINAL),mine:[],reader:null};
  if(s&&typeof s==='object'){
    st.on=s.on===true;
    st.p=sanitizeP(s.p);
    st.preset=typeof s.preset==='string'?s.preset.slice(0,40):(st.on?'custom':'original');
    st.mine=Array.isArray(s.mine)?s.mine.filter(function(m){return m&&typeof m.id==='string'&&typeof m.name==='string'}).slice(0,MAX_MINE).map(function(m){return {id:m.id.slice(0,40),name:m.name.slice(0,12),p:sanitizeP(m.p)}}):[];
    st.reader=s.reader==='own'||s.reader==='follow'?s.reader:null;
  }
  if(!st.on)st.preset='original';
  return st;
}
var S=loadState();
function saveState(){lsSet(TY_KEY,JSON.stringify({v:1,on:S.on,preset:S.preset,p:S.p,mine:S.mine,reader:S.reader}))}
/* 阅读页原有字号/行距是否被用户改过（非默认 18 / 1.9）→ 首次启用排版层时决定阅读页「跟随」还是「保留自己的」 */
function readerHasOwn(){var r=jparse(lsGet(RD_KEY));return !!(r&&((typeof r.font==='number'&&r.font!==18)||(typeof r.spacing==='number'&&r.spacing!==1.9)))}

/* ---- 字体按需加载：选中才插入分包 CSS（unicode-range + font-display:swap），失败回退系统字体并提示一次 ---- */
var fontState={}; /* id -> 'loading'|'ok'|'fail' */
var failNoticed={};
W.__zzFonts=fontState;
function tryCss(url,family){
  return new Promise(function(res){
    var l=D.createElement('link');l.rel='stylesheet';l.href=url;l.setAttribute('data-zz-font',family);
    var done=false;function fin(ok){if(done)return;done=true;if(!ok&&l.parentNode)l.parentNode.removeChild(l);res(ok)}
    l.onerror=function(){fin(false)};
    l.onload=function(){
      if(!D.fonts||!D.fonts.load){fin(true);return}
      var t=setTimeout(function(){fin(false)},12000);
      D.fonts.load('16px "'+family+'"','山雨申时落下来的。').then(function(fs){clearTimeout(t);fin(!!(fs&&fs.length))},function(){clearTimeout(t);fin(false)});
    };
    setTimeout(function(){fin(false)},15000);
    D.head.appendChild(l);
  });
}
function ensureFont(id){
  var f=FONTS[id];if(!f||!f.src)return Promise.resolve(true);
  if(fontState[id]==='ok')return Promise.resolve(true);
  if(fontState[id]&&fontState[id].then)return fontState[id];
  var i=0;
  var p=(function next(){
    if(i>=f.src.length)return Promise.resolve(false);
    var url=f.src[i++];
    return tryCss(url,f.family).then(function(ok){if(ok){fontState[id+':src']=url;return true}return next()});
  })().then(function(ok){
    fontState[id]=ok?'ok':'fail';
    if(!ok&&!failNoticed[id]){failNoticed[id]=1;toast('「'+f.name+'」加载失败（网络或字体服务不可用），已暂用系统字体。')}
    return ok;
  });
  fontState[id]=p;return p;
}

function applyTypo(){
  var on=S.on,cl=H.classList;
  cl.toggle('zz-typo',on);
  if(!on){cl.remove('zz-dim','zz-rd-follow');return}
  var p=S.p,st=H.style;
  st.setProperty('--zz-body',FONTS[p.body].stack);
  st.setProperty('--zz-title',FONTS[p.title].stack);
  st.setProperty('--zz-fs',p.fs+'px');
  st.setProperty('--zz-lh',String(p.lh));
  st.setProperty('--zz-ps',p.ps+'em');
  st.setProperty('--zz-ls',p.ls+'em');
  st.setProperty('--zz-mx',p.mx+'px');
  st.setProperty('--zz-indent',p.indent+'em');
  st.setProperty('--zz-align',p.justify?'justify':'start');
  cl.toggle('zz-dim',!!p.dim);
  cl.toggle('zz-rd-follow',S.reader!=='own');
  ensureFont(p.body);if(p.title!==p.body)ensureFont(p.title);
}
applyTypo();
function presetName(){var t=typoName(),sl=styleLabel();if(!sl)return t;return (t==='原版'?'':t+' · ')+sl}
function typoName(){
  if(!S.on){var pk=ST&&ST.pkg&&S.mine.filter(function(x){return x.id===ST.pkg})[0];return pk?pk.name:'原版'}
  var b=PRESETS.filter(function(x){return x.id===S.preset})[0];if(b)return b.name;
  var m=S.mine.filter(function(x){return x.id===S.preset})[0];if(m)return m.name;
  return '自定义';
}
function choosePreset(id){
  ST.pkg=null;
  if(id==='original'){S.on=false;S.preset='original';S.p=Object.assign({},ORIGINAL)}
  else{
    var b=PRESETS.filter(function(x){return x.id===id})[0]||S.mine.filter(function(x){return x.id===id})[0];
    if(!b)return;
    var ms=ST.mine[id];
    if(ms&&ms.typoOff){S.on=false;S.preset='original';S.p=Object.assign({},ORIGINAL);ST.pkg=id}
    else{
      if(!S.on&&S.reader==null)S.reader=readerHasOwn()?'own':'follow';
      S.on=true;S.preset=id;S.p=sanitizeP(b.p);
    }
    /* 我的套餐里存了风格 → 一并套用；v1.3.34 存的旧套餐没有风格记录 → 风格保持不变 */
    if(ms){ST.id=ms.id;ST.o=Object.assign({},ms.o)}
  }
  saveState();saveStyle();applyTypo();applyStyle();renderPanel();refreshInjected();
}
function tweak(k,v){
  if(!S.on){S.on=true;if(S.reader==null)S.reader=readerHasOwn()?'own':'follow'}
  S.p[k]=v;S.p=sanitizeP(S.p);
  S.preset='custom';ST.pkg=null;
  saveState();applyTypo();if(k==='body'&&styleOn()&&eff().font!=='follow'){ST.o.font='follow';saveStyle();toast('正文字体改由排版决定；风格里的字体已设为「跟随排版」。')}applyStyle();renderPanel(true);refreshInjected();
}
W.__zzTypo={get:function(){return JSON.parse(JSON.stringify(S))},choose:choosePreset,set:tweak,open:function(){openPanel()},close:function(){closePanel()},fonts:FONTS,presets:PRESETS};

/* ===================================================================
   三、风格层（v1.3.35）：键 wanshi.style.v1，与排版层分开存
   风格 = 墨色、对白区分、图鉴名词、章名、首字、场景分隔、版心、纸纹、强调色、选项卡配色、出字方式、正文字体
   「原版」= 不加任何 class，不跑任何扫描 —— 与 v1.3.33/34 完全一致
   =================================================================== */
var ST_KEY='wanshi.style.v1';
var DIMS={
  font:{label:'正文字体',opts:[['follow','跟随排版'],['sys-serif','宋体'],['zhuque','仿宋'],['wenkai','文楷'],['sys-sans','黑体']]},
  ink:{label:'墨色',opts:[['theme','随主题'],['warm','焦墨'],['brown','褐墨'],['neutral','素黑']]},
  voice:{label:'对白区分',opts:[['off','不区分'],['soft','仅心声淡'],['tint','对白褐墨']]},
  tj:{label:'图鉴名词',opts:[['orig','原样'],['line','细下划线'],['none','不标']]},
  chap:{label:'章名',opts:[['orig','原样'],['seal','居中小印'],['rule','左齐细线'],['plain','简洁加粗']]},
  cap:{label:'首字',opts:[['orig','原样'],['square','方正墨色'],['none','不下沉']]},
  sep:{label:'场景分隔',opts:[['orig','原样'],['diamond','◇'],['dot','·'],['dash','短横'],['space','留白']]},
  mw:{label:'版心',opts:[['orig','原样'],['mid','适中'],['narrow','窄']]},
  paper:{label:'纸纹',opts:[['none','无'],['faint','极淡']]},
  acc:{label:'强调色',opts:[['theme','随主题'],['zhusha','朱砂'],['qinglv','青绿'],['jinhe','金褐'],['dailan','黛蓝']]},
  card:{label:'选项与结算',opts:[['orig','原样'],['on','随风格']]},
  motion:{label:'出字',opts:[['none','直接'],['fade','轻淡入']]}
};
var DIM_ORDER=['font','ink','voice','tj','chap','cap','sep','acc','card','mw','paper','motion'];
var ACC_SWATCH={zhusha:'#a2412e',qinglv:'#3e6f62',jinhe:'#8a6a3c',dailan:'#3f5675'};
var STYLES=[
  {id:'guju',name:'古籍刻本',sub:'仿宋 · 居中小印 · 方正首字',d:{font:'zhuque',ink:'warm',voice:'off',tj:'line',chap:'seal',cap:'square',sep:'diamond',mw:'mid',paper:'faint',acc:'zhusha',card:'on',motion:'none'}},
  {id:'shouzha',name:'文人手札',sub:'文楷 · 褐墨 · 左齐细线',d:{font:'wenkai',ink:'brown',voice:'tint',tj:'line',chap:'rule',cap:'none',sep:'dash',mw:'orig',paper:'none',acc:'zhusha',card:'on',motion:'none'}},
  {id:'jianyue',name:'现代简约',sub:'黑体 · 大留白 · 不下沉',d:{font:'sys-sans',ink:'neutral',voice:'soft',tj:'line',chap:'plain',cap:'none',sep:'dash',mw:'narrow',paper:'none',acc:'dailan',card:'on',motion:'none'}}
];
function styleById(id){return STYLES.filter(function(x){return x.id===id})[0]||null}
function sanitizeO(o){var r={};if(o&&typeof o==='object')DIM_ORDER.forEach(function(k){var v=o[k];if(typeof v==='string'&&DIMS[k].opts.some(function(x){return x[0]===v}))r[k]=v});return r}
function loadStyle(){
  var s=jparse(lsGet(ST_KEY)),st={v:1,id:'original',o:{},mine:{},pkg:null};
  if(s&&typeof s==='object'){
    st.id=styleById(s.id)?s.id:'original';
    st.o=st.id==='original'?{}:sanitizeO(s.o);
    if(s.mine&&typeof s.mine==='object')Object.keys(s.mine).slice(0,40).forEach(function(k){var m=s.mine[k];if(m&&typeof m==='object')st.mine[k.slice(0,40)]={id:styleById(m.id)?m.id:'original',o:sanitizeO(m.o),typoOff:m.typoOff===true}});
    st.pkg=typeof s.pkg==='string'?s.pkg.slice(0,40):null;
  }
  return st;
}
var ST=loadStyle();
function saveStyle(){
  /* 「我的套餐」被删后，清掉它在本键里的风格记录 */
  var alive={};S.mine.forEach(function(m){alive[m.id]=1});Object.keys(ST.mine).forEach(function(k){if(!alive[k])delete ST.mine[k]});
  lsSet(ST_KEY,JSON.stringify({v:1,id:ST.id,o:ST.o,mine:ST.mine,pkg:ST.pkg}));
}
function styleOn(){return ST.id!=='original'}
function eff(){var b=styleById(ST.id);return b?Object.assign({},b.d,ST.o):null}
var STY_CLASS_RE=/^(zz-sty|zzs-.+)$/;
function applyStyle(){
  var cl=H.classList,rm=[];for(var i=0;i<cl.length;i++)if(STY_CLASS_RE.test(cl[i]))rm.push(cl[i]);rm.forEach(function(c){cl.remove(c)});
  H.style.removeProperty('--zz-sty-font');
  if(!styleOn()){stopScan();return}
  var e=eff();cl.add('zz-sty');cl.add('zzs-shape-'+ST.id);
  DIM_ORDER.forEach(function(k){if(k!=='font')cl.add('zzs-'+k+'-'+e[k])});
  if(e.font!=='follow'&&FONTS[e.font]){
    H.style.setProperty('--zz-sty-font',FONTS[e.font].stack);cl.add('zzs-font');if(!S.on)cl.add('zzs-font-t');
    ensureFont(e.font);
  }
  startScan();
}
function styleLabel(){if(!styleOn())return '';var b=styleById(ST.id);return b.name+(Object.keys(ST.o).length?'·微调':'')}
function chooseStyle(id){
  ST.id=styleById(id)?id:'original';ST.o={};ST.pkg=null;
  saveStyle();applyStyle();renderPanel();refreshInjected();
}
function tweakStyle(k,v){
  if(!styleOn())return;var b=styleById(ST.id);
  if(b.d[k]===v)delete ST.o[k];else ST.o[k]=v;ST.pkg=null;
  saveStyle();applyStyle();renderPanel();refreshInjected();
}

/* ---- 对白 / 心声识别：CSS Custom Highlight API，只登记文字范围，不改 DOM、不改存档文本 ----
   为什么不包 span：段落里的文字节点归 Vue 管，流式出字时 Vue 直接改这些节点的内容；
   外部把节点拆开包起来，Vue 之后的更新会写到被拆下的旧节点上（丢字、重复）。高亮范围不占位，所以也不会让版面抖动。 */
var HL=!!(W.CSS&&CSS.highlights&&W.Highlight), hlDl=null, hlIn=null, paraCache=new Map(), scanActive=false, domMo=null, themeMo=null, scanRaf=0, hlStyleEl=null;
var OPEN={'“':'”','「':'」'};
var INNER_RE=/(心想|心道|暗想|暗道|暗忖|心说|默念|默想|自忖|思忖|寻思|心里想|心中想|心中道|心里道)\s*[：:，,]?\s*$/;
var SEP_RE=/^\s*(?:(?:[*＊]\s*){3,}|[-－─━]{3,}|—{3,}|(?:[◇◆○●·•※✦❖]\s*){1,5}|[~～]{3,}|[=＝]{3,})\s*$/;
function textSegs(p,withTip){
  /* 段落里可见的文字节点（跳过图鉴弹层的内容）；withTip=false 时图鉴名词不纳入高亮，保留它自己的颜色 */
  var segs=[],s='',w=D.createTreeWalker(p,NodeFilter.SHOW_TEXT,null),n;
  while((n=w.nextNode())){
    var par=n.parentElement;if(par&&par.closest('.tip-pop'))continue;
    var inTip=!!(par&&par.closest('.tip-trigger'));
    segs.push({n:n,a:s.length,t:n.nodeValue,tip:inTip});s+=n.nodeValue;
  }
  return {segs:segs,s:s,withTip:withTip};
}
function spans(s){
  var out=[],i=0,L=s.length;
  while(i<L){
    var c=s.charAt(i);
    if(OPEN[c]){
      var close=OPEN[c],j=s.indexOf(close,i+1),end=j<0?L:j+1;
      var before=s.slice(Math.max(0,i-8),i);
      out.push({a:i,b:end,k:INNER_RE.test(before)?'in':'dl'});
      i=end;continue;
    }
    i++;
  }
  return out;
}
function mkRanges(ts,sp){
  var rs=[];
  ts.segs.forEach(function(g){
    if(g.tip&&!ts.withTip)return;
    var a=Math.max(sp.a,g.a),b=Math.min(sp.b,g.a+g.t.length);
    if(b>a){var r=new Range();r.setStart(g.n,a-g.a);r.setEnd(g.n,b-g.a);rs.push(r)}
  });
  return rs;
}
function dropCache(p,c){c.dl.forEach(function(r){hlDl.delete(r)});c.inn.forEach(function(r){hlIn.delete(r)});paraCache.delete(p)}
/* P2-8 短期收窄：scanNow 只处理给定的段落，不再每次全量扫 .feed。
   scope 缺省 = 全量（首扫、样式切换）；Element = 取其内 .prose-para；Set/Array = 直接用这些段落。
   未变的段落仍靠 key 跳过（原有逻辑）。已离场（isConnected 假）的段落只清缓存、不处理。 */
function scanNow(scope){
  scanRaf=0;if(!styleOn())return;
  var e=eff(),voice=HL&&e.voice!=='off',withTip=false; /* 图鉴名词不纳入高亮：Chrome 会用高亮色重画它的下划线，细线会变成实线 */
  var ps,scoped=!!scope;
  if(!scope)ps=D.querySelectorAll('.feed .prose-para');
  else if(scope.nodeType===1){ps=[];if(scope.matches&&scope.matches('.prose-para'))ps.push(scope);var qs=scope.querySelectorAll?scope.querySelectorAll('.prose-para'):[];for(var q=0;q<qs.length;q++)ps.push(qs[q])}
  else{ps=[];scope.forEach(function(p){if(p&&p.nodeType===1)ps.push(p)})}
  var seen=new Set();
  for(var i=0;i<ps.length;i++){
    var p=ps[i];
    if(!p.isConnected){if(paraCache.has(p))dropCache(p,paraCache.get(p));continue}
    seen.add(p);
    var ts=textSegs(p,withTip),key=ts.s+'|'+ts.segs.length+'|'+e.voice+'|'+voice;
    var c=paraCache.get(p);
    if(c&&c.key===key&&c.ns.length===ts.segs.length&&c.ns.every(function(x,j){return x===ts.segs[j].n}))continue;
    if(c)dropCache(p,c);
    /* 场景分隔：整段只有分隔符号 */
    if(SEP_RE.test(ts.s)){if(!p.hasAttribute('data-zz-sep'))p.setAttribute('data-zz-sep','')}else if(p.hasAttribute('data-zz-sep'))p.removeAttribute('data-zz-sep');
    c={key:key,ns:ts.segs.map(function(g){return g.n}),dl:[],inn:[]};
    if(voice)spans(ts.s).forEach(function(sp){if(sp.k==='dl'&&e.voice!=='tint')return;var rs=mkRanges(ts,sp);rs.forEach(function(r){(sp.k==='in'?hlIn:hlDl).add(r)});if(sp.k==='in')c.inn=c.inn.concat(rs);else c.dl=c.dl.concat(rs)});
    paraCache.set(p,c);
  }
  if(!scoped)paraCache.forEach(function(c,p){if(!seen.has(p))dropCache(p,c)});
  hlColors();
}
/* P2-8：schedScan 按帧合并——同帧多次触发只扫一次；全量请求优先于分段请求（全量盖住一切）。 */
var pendingFull=false,pendingParas=new Set();
function schedScan(scope){
  if(!scope)pendingFull=true;
  else if(!pendingFull){
    if(scope.nodeType===1){
      if(scope.matches&&scope.matches('.prose-para'))pendingParas.add(scope);
      var qs=scope.querySelectorAll?scope.querySelectorAll('.prose-para'):[];for(var q=0;q<qs.length;q++)pendingParas.add(qs[q]);
    }else scope.forEach(function(p){pendingParas.add(p)});
  }
  if(!scanRaf)scanRaf=requestAnimationFrame(function(){
    scanRaf=0;
    if(pendingFull){pendingFull=false;pendingParas=new Set();scanNow()}
    else{var s=pendingParas;pendingParas=new Set();scanNow(s)}
  });
}
function parseRGB(c){var k=/color\(srgb\s+([\d.e-]+)\s+([\d.e-]+)\s+([\d.e-]+)(?:\s*\/\s*([\d.e-]+%?))?\)/.exec(c||'');if(k){var al=k[4]==null?1:/%$/.test(k[4])?parseFloat(k[4])/100:parseFloat(k[4]);return [Math.round(k[1]*255),Math.round(k[2]*255),Math.round(k[3]*255),al]}var m=/rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?/.exec(c||'');if(!m)return null;var a=m[4]==null?1:/%$/.test(m[4])?parseFloat(m[4])/100:parseFloat(m[4]);return [+m[1],+m[2],+m[3],a]}
var lastHlCss='';
function hlColors(){
  /* ::highlight 里用 var() 各浏览器支持不一，这里按当前正文实际颜色算出字面色值 */
  if(!HL||!hlStyleEl)return;
  var p=D.querySelector('.feed .prose-para:not([data-zz-sep])');if(!p)return;
  var ink=parseRGB(getComputedStyle(p).color);if(!ink)return;
  var night=H.classList.contains('theme-night'),e=eff()||{};
  var tint=night?[214,178,140]:[122,74,42];
  function mix(a,b,k){return [0,1,2].map(function(i){return Math.round(a[i]*(1-k)+b[i]*k)})}
  var dl=e.voice==='tint'?'rgba('+mix(ink,tint,night?.38:.42).join(',')+','+ink[3]+')':'inherit';
  var inn='rgba('+ink.slice(0,3).join(',')+','+(ink[3]*(night?.66:.6)).toFixed(3)+')';
  var css=(e.voice==='tint'?'::highlight(zz-dl){color:'+dl+'}':'')+'::highlight(zz-in){color:'+inn+'}';
  if(css!==lastHlCss){hlStyleEl.textContent=css;lastHlCss=css}
}
function startScan(){
  if(HL&&!hlDl){hlDl=new Highlight();hlIn=new Highlight();CSS.highlights.set('zz-dl',hlDl);CSS.highlights.set('zz-in',hlIn)}
  if(HL&&!hlStyleEl&&D.head){hlStyleEl=D.createElement('style');hlStyleEl.id='zz-hl-style';D.head.appendChild(hlStyleEl)}
  paraCache.forEach(function(c,p){dropCache(p,c)});
  /* P2-8：扫描只由一个 DOM 观察器（domMo，见挂载入口，与注入共用）驱动，这里只开开关；
     不再另建 scanMo，也不再监听 characterData——流式段落的文字变动由 BlockRenderer 的 updated 钩子补触发。 */
  scanActive=true;
  if(!themeMo){themeMo=new MutationObserver(function(){lastHlCss='';setTimeout(hlColors,30)});themeMo.observe(H,{attributes:true,attributeFilter:['class']})}
  lastHlCss='';whenReady(schedScan);
}
function stopScan(){
  scanActive=false;
  if(themeMo){themeMo.disconnect();themeMo=null}
  if(scanRaf){cancelAnimationFrame(scanRaf);scanRaf=0}
  pendingFull=false;pendingParas=new Set();
  if(hlDl){hlDl.clear();hlIn.clear()}
  paraCache.clear();
  if(hlStyleEl){hlStyleEl.textContent='';lastHlCss=''}
  var sp=D.querySelectorAll('[data-zz-sep]');for(var i=0;i<sp.length;i++)sp[i].removeAttribute('data-zz-sep');
}
W.__zzStyle={get:function(){return JSON.parse(JSON.stringify(ST))},choose:chooseStyle,set:tweakStyle,styles:STYLES,dims:DIMS,eff:eff,hl:HL,scan:scanNow,scanSoon:schedScan,
  ranges:function(){return {dl:hlDl?[...hlDl].map(String):[],inn:hlIn?[...hlIn].map(String):[]}}};
applyStyle();


/* ---- 面板 ---- */
var sheet=null,body=null,lastFocus=null,armDel=null,armT=0,saving=false;
function el(tag,attrs,kids){var e=D.createElement(tag);if(attrs)for(var k in attrs){if(k==='text')e.textContent=attrs[k];else if(k.slice(0,2)==='on')e.addEventListener(k.slice(2),attrs[k]);else e.setAttribute(k,attrs[k])}(kids||[]).forEach(function(c){if(c)e.appendChild(c)});return e}
function chip(label,pressed,on,extra){var b=el('button',{type:'button',class:'zz-chip','aria-pressed':pressed?'true':'false',onclick:on},[D.createTextNode(label)]);if(extra)b.appendChild(extra);return b}
function fmt(k,v){if(k==='fs'||k==='mx')return v+'px';if(k==='lh')return v.toFixed(2).replace(/0$/,'');if(k==='ps'||k==='ls')return v+'em';return String(v)}
function slider(k,label){
  var r=RANGE[k],v=S.p[k];
  var inp=el('input',{type:'range',min:r[0],max:r[1],step:r[2],value:v,'aria-label':label});
  var val=el('span',{class:'zz-val',text:fmt(k,v)});
  inp.addEventListener('input',function(){var nv=round(clamp(inp.value,r),2);val.textContent=fmt(k,nv);tweak(k,nv)});
  function step(d){return el('button',{type:'button',class:'zz-step','aria-label':label+(d>0?'加':'减'),onclick:function(){tweak(k,round(clamp(S.p[k]+d*r[2],r),2))},text:d>0?'+':'−'})}
  return el('div',{class:'zz-row'},[el('label',{text:label}),step(-1),inp,step(1),val]);
}
function sw(label,checked,on,hint){
  return el('div',{class:'zz-line'},[el('span',{text:label}),el('button',{type:'button',class:'zz-switch',role:'switch','aria-checked':checked?'true':'false','aria-label':label,onclick:on})]);
}
function buildSheet(){
  sheet=el('section',{class:'zz-sheet',role:'dialog','aria-modal':'false','aria-label':'风格与排版'});
  var head=el('div',{class:'zz-sheet-head'},[el('i',{class:'zz-grip','aria-hidden':'true'}),el('h3',{text:'风格与排版'}),el('button',{type:'button',class:'zz-x','aria-label':'关闭排版面板',onclick:closePanel,text:'×'})]);
  body=el('div',{class:'zz-body'});
  var foot=el('div',{class:'zz-foot'},[
    el('button',{type:'button',class:'zz-btn','data-zz':'reset',onclick:function(){ST.id='original';ST.o={};ST.pkg=null;saveStyle();applyStyle();choosePreset('original');toast('已恢复默认（原版排版、原版风格）')},text:'恢复默认'}),
    el('button',{type:'button',class:'zz-btn zz-primary',onclick:closePanel,text:'完成'})
  ]);
  sheet.appendChild(head);sheet.appendChild(body);sheet.appendChild(foot);
  /* 下拉手势关闭 */
  var y0=null;head.addEventListener('touchstart',function(e){y0=e.touches[0].clientY},{passive:true});
  head.addEventListener('touchend',function(e){if(y0!=null&&e.changedTouches[0].clientY-y0>60)closePanel();y0=null},{passive:true});
  sheet.addEventListener('keydown',function(e){if(e.key==='Escape'){e.stopPropagation();closePanel()}});
  D.body.appendChild(sheet);
}
function renderPanel(soft){
  if(!sheet||!sheet.classList.contains('open'))return;
  if(soft){ /* 拖动滑杆时只同步数值/按下态，不重建，避免打断手势 */
    syncSoft();return;
  }
  var st=body.scrollTop;body.innerHTML='';
  renderStyleSec();
  body.appendChild(el('div',{class:'zz-sec',text:'排版套餐'}));
  var pc=el('div',{class:'zz-chips','data-zz':'presets'});
  pc.appendChild(chip('原版',!S.on,function(){choosePreset('original')}));
  PRESETS.forEach(function(x){pc.appendChild(chip(x.name,S.on&&S.preset===x.id,function(){choosePreset(x.id)}))});
  S.mine.forEach(function(m){
    var del=el('span',{class:'zz-del',role:'button','aria-label':'删除套餐 '+m.name,text:'×'});
    var c=chip(armDel===m.id?'删除「'+m.name+'」？':m.name,(S.on&&S.preset===m.id)||(!S.on&&ST.pkg===m.id),function(e){
      if(e.target===del){e.stopPropagation();armDel=m.id;clearTimeout(armT);armT=setTimeout(function(){armDel=null;renderPanel()},3000);renderPanel();return}
      if(armDel===m.id){S.mine=S.mine.filter(function(x){return x.id!==m.id});if(S.preset===m.id)S.preset='custom';if(ST.pkg===m.id)ST.pkg=null;armDel=null;saveState();saveStyle();renderPanel();refreshInjected();toast('已删除「'+m.name+'」');return}
      choosePreset(m.id);
    },armDel===m.id?null:del);
    if(armDel===m.id)c.classList.add('zz-arm');
    pc.appendChild(c);
  });
  body.appendChild(pc);
  /* 另存为我的套餐 */
  if(saving){
    var inp=el('input',{type:'text',maxlength:'12',placeholder:'套餐名，如「我的夜读」','aria-label':'套餐名'});
    var ok=chip('保存',false,function(){
      var n=(inp.value||'').trim().slice(0,12);if(!n){inp.focus();return}
      var id='my-'+Date.now().toString(36);S.mine.push({id:id,name:n,p:sanitizeP(S.p)});ST.mine[id]={id:ST.id,o:Object.assign({},ST.o),typoOff:!S.on};if(S.on)S.preset=id;else ST.pkg=id;saving=false;saveState();saveStyle();renderPanel();refreshInjected();toast('已存为「'+n+'」'+(styleOn()?'（含风格「'+styleById(ST.id).name+'」）':''));
    });
    body.appendChild(el('div',{class:'zz-save'},[inp,ok,chip('取消',false,function(){saving=false;renderPanel()})]));
    setTimeout(function(){inp.focus()},30);
  }else{
    var full=S.mine.length>=MAX_MINE;
    var can=S.on||styleOn();
    var sv=chip(full?'我的套餐已满 6 个，先删一个':'＋ 另存为我的套餐（排版＋风格）',false,function(){if(full||!can)return;saving=true;renderPanel()});
    if(full||!can){sv.disabled=true;sv.style.opacity='.5'}
    body.appendChild(el('div',{class:'zz-chips'},[sv]));
  }
  body.appendChild(el('div',{class:'zz-sec',text:'正文字体'}));
  var fc=el('div',{class:'zz-chips zz-wrap','data-zz':'body-font'});
  var sf=styleOn()&&eff().font!=='follow'?eff().font:null;
  FONT_ORDER.forEach(function(id){fc.appendChild(chip(FONTS[id].name+(fontState[id]==='fail'?'（不可用）':''),sf?sf===id:(S.on&&S.p.body===id||(!S.on&&id==='sys-serif')),function(){
    var p=Object.assign({},S.p);var keepTitle=p.title!==p.body;tweak('body',id);if(!keepTitle){S.p.title=id;saveState();applyTypo()}renderPanel();
  }))});
  body.appendChild(fc);
  body.appendChild(el('div',{class:'zz-sec',text:'章节标题字体'}));
  var tc=el('div',{class:'zz-chips zz-wrap','data-zz':'title-font'});
  FONT_ORDER.forEach(function(id){tc.appendChild(chip(FONTS[id].name,S.on?S.p.title===id:id==='sys-serif',function(){tweak('title',id);renderPanel()}))});
  body.appendChild(tc);
  body.appendChild(el('div',{class:'zz-sec',text:'段落'}));
  body.appendChild(slider('fs','字号'));
  body.appendChild(slider('lh','行距'));
  body.appendChild(slider('ps','段距'));
  body.appendChild(slider('ls','字距'));
  body.appendChild(slider('mx','页边距'));
  body.appendChild(el('p',{class:'zz-hint',text:'页边距只在手机等窄屏生效；电脑端保持原有版心。'}));
  var ic=el('div',{class:'zz-line'},[el('span',{text:'首行缩进'})]);
  var icc=el('div',{class:'zz-chips','data-zz':'indent'});
  [[0,'无'],[1,'1 字'],[2,'2 字']].forEach(function(x){icc.appendChild(chip(x[1],S.p.indent===x[0]&&(S.on||x[0]===2),function(){tweak('indent',x[0]);renderPanel()}))});
  ic.appendChild(icc);body.appendChild(ic);
  body.appendChild(sw('两端对齐',S.on&&S.p.justify,function(){tweak('justify',!S.p.justify);renderPanel()}));
  body.appendChild(sw('降低对比（夜读）',S.on&&S.p.dim,function(){tweak('dim',!S.p.dim);renderPanel()}));
  body.appendChild(el('div',{class:'zz-sec',text:'阅读页（正文 Tab）'}));
  body.appendChild(sw('字号、行距跟随这里',S.reader!=='own',function(){S.reader=S.reader==='own'?'follow':'own';saveState();applyTypo();renderPanel()}));
  body.appendChild(el('p',{class:'zz-hint',text:S.reader==='own'?'阅读页使用它自己「阅读设置」里的字号和行距；字体、缩进、段距、字距仍跟随这里。':'阅读页的字号和行距跟随这里；在阅读页「阅读设置」里改字号或行距，会自动改为阅读页单独设置。'}));
  body.scrollTop=st;
}
var styleMore=false;
function renderStyleSec(){
  body.appendChild(el('div',{class:'zz-sec',text:'风格'}));
  var g=el('div',{class:'zz-sty-cards','data-zz':'styles'});
  function card(id,name,sub){return el('button',{type:'button',class:'zz-sty-card','aria-pressed':ST.id===id?'true':'false',onclick:function(){chooseStyle(id)}},[el('b',{text:name}),el('small',{text:sub})])}
  g.appendChild(card('original','原版','与以前完全一样'));
  STYLES.forEach(function(x){g.appendChild(card(x.id,x.name,x.sub))});
  body.appendChild(g);
  if(!styleOn())return;
  var tweaked=Object.keys(ST.o).length;
  body.appendChild(el('button',{type:'button',class:'zz-more','aria-expanded':styleMore?'true':'false','data-zz':'style-more',onclick:function(){styleMore=!styleMore;renderPanel()},text:(styleMore?'收起风格细节 ▴':'微调风格细节 ▾')+(tweaked?'（已改 '+tweaked+' 项）':'')}));
  if(!styleMore)return;
  var e=eff();
  DIM_ORDER.forEach(function(k){
    var d=DIMS[k],cs=el('div',{class:'zz-chips','data-zz':'dim-'+k});
    d.opts.forEach(function(o){
      var dot=null;if(k==='acc'&&ACC_SWATCH[o[0]]){dot=el('i',{class:'zz-dot','aria-hidden':'true'});dot.style.background=ACC_SWATCH[o[0]]}
      var c=chip(o[1],e[k]===o[0],function(){tweakStyle(k,o[0])});if(dot)c.insertBefore(dot,c.firstChild);cs.appendChild(c);
    });
    body.appendChild(el('div',{class:'zz-dim-row'},[el('span',{text:d.label}),cs]));
  });
  var notes=[];
  if(!HL)notes.push('此浏览器不支持对白区分（需要 iOS 17.2 / Chrome 105 以上），其余效果照常。');
  notes.push('版心只在电脑端生效；出字淡入在系统「减少动态效果」打开时自动关闭。风格只作用于叙事页，阅读页沿用排版设置。');
  body.appendChild(el('p',{class:'zz-hint',text:notes.join('')}));
}
function syncSoft(){
  /* 套餐按下态 → 自定义 */
  var pcs=body.querySelectorAll('[data-zz=presets] .zz-chip');
  for(var i=0;i<pcs.length;i++)pcs[i].setAttribute('aria-pressed','false');
  var vals=body.querySelectorAll('.zz-row');
  ['fs','lh','ps','ls','mx'].forEach(function(k,i){var row=vals[i];if(!row)return;var inp=row.querySelector('input');if(D.activeElement!==inp)inp.value=S.p[k];row.querySelector('.zz-val').textContent=fmt(k,S.p[k])});
}
function openPanel(fromSettings){
  if(!sheet)buildSheet();
  sheetFromSettings=!!fromSettings;syncTheme(sheet);
  lastFocus=D.activeElement;saving=false;armDel=null;
  sheet.classList.add('open');renderPanel();
  var aa=D.querySelector('.zz-aa');if(aa)aa.setAttribute('aria-expanded','true');
  setTimeout(function(){var f=sheet.querySelector('[aria-pressed=true]')||sheet.querySelector('.zz-x');if(f)f.focus({preventScroll:true})},60);
}
function closePanel(){
  if(!sheet||!sheet.classList.contains('open'))return;
  sheet.classList.remove('open');saving=false;
  var aa=D.querySelector('.zz-aa');if(aa)aa.setAttribute('aria-expanded','false');
  if(lastFocus&&lastFocus.focus)try{lastFocus.focus({preventScroll:true})}catch(e){}
  refreshInjected();
}
/* 点面板外关闭（不加遮罩，正文保持可见以便实时预览） */
D.addEventListener('pointerdown',function(e){
  if(!sheet||!sheet.classList.contains('open'))return;
  var t=e.target;if(sheet.contains(t)||(t.closest&&t.closest('.zz-aa,[data-zz-open]')))return;
  closePanel();
},true);
/* 阅读页自己的字号/行距下拉被改 → 阅读页改为单独设置 */
D.addEventListener('change',function(e){
  var t=e.target;
  if(S.on&&t&&t.tagName==='SELECT'&&t.closest&&t.closest('.reader-options')&&S.reader!=='own'){
    S.reader='own';saveState();applyTypo();toast('阅读页字号/行距已改为单独设置；可在「Aa 正文排版」里改回跟随。');refreshInjected();
  }
},true);

/* ---- 挂载入口：叙事页顶栏 Aa、设置页「正文排版」、阅读设置里的入口、背景页存储占用 ---- */
function whenReady(fn){if(D.readyState==='loading')D.addEventListener('DOMContentLoaded',fn);else fn()}
function copyScope(from,to){if(!from)return;for(var i=0;i<from.attributes.length;i++){var a=from.attributes[i];if(/^data-v-/.test(a.name))to.setAttribute(a.name,'')}}
function refreshInjected(){
  var v=D.querySelectorAll('[data-zz-typo-value]');for(var i=0;i<v.length;i++)v[i].textContent=presetName();
  var n=D.querySelectorAll('[data-zz-rd-note]');for(var j=0;j<n.length;j++)n[j].textContent=rdNote();
}
function rdNote(){if(!S.on)return '正文排版：原版';return '正文排版：'+presetName()+(S.reader==='own'?' · 字号行距用本页设置':' · 字号行距跟随排版（'+S.p.fs+'px / '+S.p.lh+'）')}
function inject(){
  /* 2) 设置首页「接口与界面」组：在「主题」后加「正文排版」 */
  var groups=D.querySelectorAll('.settings-view .sd-group');
  for(var g=0;g<groups.length;g++){
    var gt=groups[g].querySelector('.sd-group-title');
    if(!gt||gt.textContent.trim()!=='接口与界面'||groups[g].querySelector('[data-zz-open]'))continue;
    var theme=null,rs=groups[g].querySelectorAll('.sd-row');
    for(var r=0;r<rs.length;r++){var nm=rs[r].querySelector('.sd-name');if(nm&&nm.textContent.trim()==='主题')theme=rs[r]}
    if(!theme)continue;
    var row=theme.cloneNode(true);row.setAttribute('data-zz-open','');
    row.querySelector('.sd-name').textContent='正文排版';
    var val=row.querySelector('.sd-value');if(val){val.textContent=presetName();val.setAttribute('data-zz-typo-value','')}
    row.addEventListener('click',function(e){e.preventDefault();e.stopPropagation();openPanel(true)});
    theme.parentNode.insertBefore(row,theme.nextSibling);
  }
  /* 3) 阅读页「阅读设置」里加入口与说明 */
  var ro=D.querySelectorAll('.reader-options');
  for(var k=0;k<ro.length;k++){
    if(ro[k].querySelector('[data-zz-open]'))continue;
    var tmpl=ro[k].querySelector('.reader-option-row');var btn0=ro[k].querySelector('.reader-select');
    var wrap=el('div',{class:'reader-option-row zz-rd-row'});copyScope(tmpl,wrap);
    var note=el('span',{class:'zz-rd-note','data-zz-rd-note':'',text:rdNote()});
    var ob=el('button',{type:'button',class:'reader-select','data-zz-open':'',text:'Aa 正文排版',onclick:function(e){e.stopPropagation();openPanel()}});copyScope(btn0,ob);
    wrap.appendChild(note);wrap.appendChild(ob);ro[k].appendChild(wrap);
  }
  /* 4) 设置 › 背景：显示存储占用 */
  var pages=D.querySelectorAll('.settings-view .settings-page');
  for(var q=0;q<pages.length;q++){
    var h2=pages[q].querySelector('.settings-nav h2');
    if(!h2||h2.textContent.trim()!=='背景'||pages[q].querySelector('.zz-store'))continue;
    var grp=pages[q].querySelector('.settings-body .sd-group');if(!grp)continue;
    var box=el('div',{class:'zz-store','aria-live':'polite',text:'正在读取存储占用…'});copyScope(grp,box);
    grp.appendChild(box);fillStore(box);
  }
}
function fillStore(box){
  W.__zzBg.info().then(function(i){
    var lines=[];
    if(i.ref&&i.ref.mode==='image'){
      if(i.meta)lines.push('当前背景：<b>'+(i.meta.type||'').replace('image/','').toUpperCase()+' '+(i.meta.w?i.meta.w+'×'+i.meta.h+' · ':'')+fmtBytes(i.meta.bytes)+'</b>，存于浏览器数据库（IndexedDB），不占存档空间');
      else if(i.ref.image)lines.push('当前背景存于本地存档区（旧方式，约 '+fmtBytes(i.ref.image.length)+'）');
    }else lines.push('当前背景：宣纸底（不占空间）');
    if(i.usage!=null&&i.quota)lines.push('本站浏览器数据库与缓存：已用 <b>'+fmtBytes(i.usage)+'</b> / 可用约 <b>'+fmtBytes(i.quota)+'</b>');
    else lines.push('浏览器存储：此浏览器不提供占用数据');
    lines.push('存档区（localStorage）：约 <b>'+fmtBytes(i.lsBytes)+'</b> / 约 5 MB');
    lines.push('持久存储：'+(i.persisted===true?'已开启（浏览器不会自动清理）':i.persisted===false?'未开启（空间紧张或久未打开时，浏览器可能清理背景图；存档请定期导出）':'未知'));
    if(!i.idb)lines.push('此浏览器无法使用 IndexedDB，背景仍按旧方式存放（已先压缩）');
    box.innerHTML=lines.join('<br>');
  });
}
var raf=0;
function schedule(){if(raf)return;raf=requestAnimationFrame(function(){raf=0;inject()})}
whenReady(function(){
  inject();
  /* P2-8：两处 #app 观察器（扫描 scanMo + 注入 mo）合并成一个 domMo，只监听 childList + subtree，
     不再监听 characterData——流式段落的文字变动由 BlockRenderer 的 updated 钩子补触发（见该文件）。
     回调一次做两件事：收集变动涉及的 .prose-para（新增/删除/段内节点变动）交给 schedScan；
     有新增元素节点时排期 inject()。stopScan 只关 scanActive 开关，不停 domMo（注入要一直跑）。 */
  domMo=new MutationObserver(function(ms){
    var paras=new Set(),needInject=false;
    for(var i=0;i<ms.length;i++){
      var m=ms[i],j,k,n,qs;
      for(j=0;j<m.addedNodes.length;j++){
        n=m.addedNodes[j];if(n.nodeType!==1)continue;needInject=true;
        if(n.matches&&n.matches('.prose-para'))paras.add(n);
        else if(n.querySelectorAll){qs=n.querySelectorAll('.prose-para');for(k=0;k<qs.length;k++)paras.add(qs[k])}
      }
      for(j=0;j<m.removedNodes.length;j++){
        n=m.removedNodes[j];if(n.nodeType!==1)continue;
        if(n.matches&&n.matches('.prose-para'))paras.add(n);
        else if(n.querySelectorAll){qs=n.querySelectorAll('.prose-para');for(k=0;k<qs.length;k++)paras.add(qs[k])}
      }
      var t=m.target,el=t.nodeType===1?t:t.parentElement;
      if(el&&el.closest){var pp=el.closest('.prose-para');if(pp)paras.add(pp)}
    }
    if(needInject)schedule();
    if(scanActive&&paras.size)schedScan(paras);
  });
  domMo.observe(D.getElementById('app')||D.body,{childList:true,subtree:true});
  /* 背景页内容在上传/删除后刷新占用 */
  W.addEventListener('zz-bg-changed',function(){var b=D.querySelectorAll('.zz-store');for(var i=0;i<b.length;i++)fillStore(b[i])});
});
W.__zzBg.notify=function(){setTimeout(function(){W.dispatchEvent(new Event('zz-bg-changed'))},50)};
}
