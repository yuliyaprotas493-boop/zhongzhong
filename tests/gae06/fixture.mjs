const n=(type,props={},children)=>({type,props,...(children?{children}:{})});
// Deliberately hand-authored, not a model sample or a general layout template.
export const scene=()=>({schema:'wanshi-composition',version:1,state:{},root:n('Column',{gap:3},[
 n('Caption',{text:'北河 · 水位勘记'}),n('Title',{text:'今夜水势',level:2}),
 n('Grid',{columns:3,gap:2},[
  n('Column',{span:2,gap:1},[n('Metric',{label:'距警戒水位',value:'0.8 尺',size:'lg',tone:'accent',direction:'vertical'}),n('Caption',{text:'上游仍在涨水'})]),
  n('Column',{span:1,gap:1},[n('Metric',{label:'距换岗',value:'2 刻',size:'sm',direction:'vertical'}),n('Caption',{text:'东堤'})]),
  n('Text',{text:'河面尚未漫过堤脚，但守堤人已将渡船全部系在石桩上。若继续涨水，低处的河滩将最先被淹没。'}),
  n('Column',{span:1,gap:1},[n('Title',{text:'上游',level:3}),n('Caption',{text:'雨未停'})]),
  n('Column',{span:2,gap:1},[n('Title',{text:'下游',level:3}),n('Caption',{text:'闸门暂闭'})]),
 ]),n('Quote',{text:'水深几寸，不能只看眼前。',source:'守堤人'})
])});
