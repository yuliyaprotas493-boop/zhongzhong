// Shared RPC endpoint. Production injects only the actual Rust constructor.
export function installEndpoint(scope,createBridge){
 const allowed=new Set(['begin','mount','model_record','model_records','append','close','finish','cancel','edit','pull','ack','feedback']);
 let bridge,epoch,last=0,busy=false,poisoned=false;
 scope.onmessage=async ({data:m})=>{
  if(poisoned)return;
  if(busy||!m||!Number.isSafeInteger(m.id)||m.id!==last+1||typeof m.epoch!=='string'||!/^[1-9]\d{0,19}$/.test(m.epoch)||BigInt(m.epoch)>18446744073709551615n||!Array.isArray(m.args)||m.args.length>8||(epoch&&m.epoch!==epoch)){poisoned=true;scope.close();return;}
  busy=true;last=m.id;epoch=m.epoch;
  try{let value;if(m.method==='init'&&!bridge){const [fields,values]=m.args;if(m.args.length!==2||!(fields instanceof Uint32Array)||!(values instanceof Uint8Array)||fields.length>256||fields.length!==values.length)throw Error('invalid init');bridge=await createBridge(BigInt(epoch),fields,values);value=bridge.profile();}
    else{if(!bridge||!allowed.has(m.method))throw Error('invalid method');value=bridge[m.method](...m.args);}
    if(typeof value==='string'&&value.length>32*1024*1024)throw Error('response limit');
    scope.postMessage({epoch,id:m.id,ok:true,value});
  }catch(e){poisoned=true;scope.postMessage({epoch,id:m.id,ok:false,error:String(e).slice(0,200)});}
  finally{busy=false;}
 };
}
