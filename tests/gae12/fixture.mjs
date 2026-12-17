const n=(type,props={},children)=>({type,props,...(children?{children}:{})});
export const scene=()=>({schema:'wanshi-composition',version:1,state:{},root:n('Column',{gap:3},[
 n('Caption',{text:'青州 · 东市账簿'}),n('Title',{text:'尚未清偿的货款',level:2}),
 n('Metric',{label:'待偿',value:126,unit:'两白银',size:'lg',direction:'vertical',delta:18,deltaTone:'negative',note:'比上月多十八两'}),
 n('Grid',{columns:2,gap:2},[
  n('Metric',{label:'余粮',value:21,unit:'日',direction:'vertical',delta:-2,deltaTone:'neutral'}),
  n('Metric',{label:'已归还',value:45,unit:'两',direction:'vertical',delta:12,deltaTone:'positive'})
 ]),n('Text',{text:'账房合上册子。月底前若收不到南边的货款，这笔债便只能另想办法。'}),n('Metric',{label:'历史读数',value:'十文',note:'旧账口径',delta:3})
])});
