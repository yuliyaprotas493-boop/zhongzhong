// 背景取景 + 图片取色自适应（v1.3.46，合作方单文件里的独立脚本原样移植，只改外层包进 initSceneFraming）：
// 背景图取主色算出一套纸墨色挂 --photo-*、置 data-image-palette；设置页「背景」里插取景器，
// 拖预览调位置，四个滑杆调水平 / 垂直 / 缩放 / 底色遮罩；位置存 localStorage zz.background.position。
// @ts-nocheck
export function initSceneFraming() {

  const root = document.documentElement;
  let source = '', sample, frame, loadId = 0;
  const clamp = (n,lo,hi) => Math.max(lo, Math.min(hi,n));
  const mix = (a,b,t) => a.map((v,i)=>Math.round(v*(1-t)+b[i]*t));
  const luminance = rgb => rgb.reduce((sum,value,i)=>{
    const c=value/255;
    return sum+[.2126,.7152,.0722][i]*(c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
  },0);
  const contrast=(a,b)=>(Math.max(luminance(a),luminance(b))+.05)/(Math.min(luminance(a),luminance(b))+.05);
  let position={x:50,y:50,z:100,wash:18};
  try {
    const saved=JSON.parse(localStorage.getItem('zz.background.position'));
    for(const key of Object.keys(position)) if(Number.isFinite(saved?.[key])) position[key]=clamp(saved[key],key==='z'?100:0,key==='z'?220:100);
  } catch {}
  function place(save=false){
    root.style.setProperty('--scene-position',position.x+'% '+position.y+'%');
    root.style.setProperty('--scene-scale',String(position.z/100));
    root.style.setProperty('--scene-veil',position.wash+'%');
    if(save)try{localStorage.setItem('zz.background.position',JSON.stringify(position))}catch{}
  }
  place();
  function palette(app){
    app.removeAttribute('data-image-palette');
    if(!sample)return;
    const style=getComputedStyle(app);
    const read=(name,fallback)=>{
      const values=style.getPropertyValue('--'+name+'-rgb').match(/[\d.]+/g)?.map(Number);
      return values?.length===3?values:fallback;
    };
    const paper=mix(read('paper',[244,241,233]),sample,.11);
    const surface=mix(read('surface',[255,255,255]),sample,.09);
    const ink=luminance(paper)>.3?[35,35,32]:[248,246,239];
    function readable(color){while(Math.min(contrast(color,paper),contrast(color,surface))<5 && color.some((v,i)=>Math.abs(v-ink[i])>2)) color=mix(color,ink,.24);return color}
    const colors={paper,surface,ink,muted:readable(mix(ink,paper,.29)),accent:readable(mix(read('accent',ink),sample,.32)),line:mix(paper,ink,.22)};
    for(const [k,v] of Object.entries(colors)) app.style.setProperty('--photo-'+k,v.join(','));
    app.dataset.imagePalette='';
  }
  async function analyse(url,app){
    const id=++loadId;sample=null;palette(app);if(!url)return;
    try{
      const im=new Image();im.src=url;await im.decode();if(id!==loadId)return;
      const canvas=document.createElement('canvas');canvas.width=canvas.height=32;
      const ctx=canvas.getContext('2d');ctx.drawImage(im,0,0,32,32);
      const data=ctx.getImageData(0,0,32,32).data,bins=new Map();
      for(let i=0;i<data.length;i+=4){if(data[i+3]<64)continue;
        const key=[data[i]>>6,data[i+1]>>6,data[i+2]>>6].join(',');
        const bin=bins.get(key)||[0,0,0,0];bin[3]++;for(let j=0;j<3;j++)bin[j]+=data[i+j];bins.set(key,bin)}
      const bin=[...bins.values()].sort((a,b)=>b[3]-a[3])[0];
      if(bin)sample=bin.slice(0,3).map(v=>v/bin[3]);palette(app);
    }catch{}
  }
  function editor(group){
    const box=document.createElement('fieldset');box.className='scene-editor';
    box.innerHTML='<legend>背景取景</legend><div class="scene-preview" aria-label="拖动调整背景位置"></div>';
    const preview=box.lastElementChild,inputs={};
    for(const [key,label,min,max] of [['x','水平位置',0,100],['y','垂直位置',0,100],['z','缩放',100,220],['wash','底色遮罩（%）',0,100]]){
      const row=document.createElement('label'),input=document.createElement('input');
      row.append(label,input);input.type='range';input.min=min;input.max=max;input.value=position[key];inputs[key]=input;
      input.oninput=()=>{position[key]=Number(input.value);place(true)};box.append(row)
    }
    let drag;
    preview.onpointerdown=e=>{preview.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY,position.x,position.y]};
    preview.onpointermove=e=>{if(!drag)return;position.x=clamp(drag[2]-(e.clientX-drag[0])*100/preview.clientWidth,0,100);position.y=clamp(drag[3]-(e.clientY-drag[1])*100/preview.clientHeight,0,100);inputs.x.value=position.x;inputs.y.value=position.y;place()};
    preview.onlostpointercapture=()=>{drag=null;place(true)};
    group.append(box)
  }
  function aspect(){root.style.setProperty('--scene-aspect',innerWidth+'/'+innerHeight)}
  aspect();addEventListener('resize',aspect);
  let lastTheme='';
  function sync(){
    const app=document.querySelector('#app .app');if(!app)return;
    const css=getComputedStyle(app),url=css.getPropertyValue('--scene-image').trim().match(/^url\(["']?(.*?)["']?\)$/)?.[1]||'';
    const theme=[root.className,document.body.className,app.className].join('|');
    if(url!==source){source=url;analyse(url,app)}else if(theme!==lastTheme)palette(app);
    lastTheme=theme;
    for(const page of app.querySelectorAll('.settings-page')){
      const group=page.querySelector('.settings-body .sd-group');
      if(group && page.querySelector('.settings-nav h2')?.textContent.trim()==='背景' && url && !group.querySelector('.scene-editor'))editor(group);
      if(!url)page.querySelector('.scene-editor')?.remove()
    }
  }
  function schedule(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;sync()})}
  new MutationObserver(records=>{if(records.some(r=>r.type==='childList'||r.target===root||r.target===document.body||r.target.matches('.app')))schedule()}).observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:['style','class']});
  schedule()
}
