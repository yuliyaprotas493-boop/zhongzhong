// Trusted host only. One authoritative session per dedicated Worker.
// A missing response is an unknown outcome, never permission to replay a write.
import {negotiate,FEATURES} from './compat.mjs';
const METHODS=['begin','mount','model_record','model_records','append','close','finish','cancel','edit','pull','ack','feedback'];
const MAX_STRING=32*1024*1024;
export class WorkerBridge {
  constructor(worker,epoch,{timeoutMs=3000}={}){
    if(typeof epoch!=='bigint'||epoch<=0n||epoch>18446744073709551615n||!Number.isFinite(timeoutMs)||timeoutMs<10||timeoutMs>60000)throw Error('worker configuration');
    this.worker=worker;this.epoch=String(epoch);this.timeoutMs=timeoutMs;this.id=0;this.pending=null;this.failed=false;this.onFault=()=>{};this.profileValue=null;
    worker.onmessage=e=>this.receive(e.data);worker.onerror=e=>{e.preventDefault?.();this.fail(Error('worker crashed'))};worker.onmessageerror=()=>this.fail(Error('worker message error'));
  }
  static async open(worker,epoch,fields,values,options={}){
    let b;const signal=options.signal;const abort=()=>b?.fail(Error('worker init cancelled'));try{b=new WorkerBridge(worker,epoch,options);signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)throw Error('worker init cancelled');const initTimeoutMs=options.initTimeoutMs??15000;if(!Number.isFinite(initTimeoutMs)||initTimeoutMs<10||initTimeoutMs>60000)throw Error('init budget');const raw=JSON.parse(await b.call('init',[fields,values],initTimeoutMs));const common=negotiate(raw,0)&~FEATURES.history; // geometry uses a separate adapter, not this RPC
      const profile={major:raw.major,minor:raw.minor,features:common};negotiate(profile,options.required??7);b.profileValue=JSON.stringify(profile);return b;
    }catch(e){if(b)b.fail(e);else try{worker.terminate()}catch{}throw e;}finally{signal?.removeEventListener('abort',abort);}
  }
  profile(){if(this.failed||!this.profileValue)throw Error('worker unavailable');return this.profileValue;}
  fail(error){if(this.failed)return;this.failed=true;const p=this.pending;this.pending=null;if(p){clearTimeout(p.timer);p.reject(error)}try{this.worker.terminate()}catch{}try{this.onFault(error)}catch{} }
  dispose(){this.fail(Error('worker disposed'));}
  receive(m){if(this.failed)return;const p=this.pending;
    if(!p||!m||m.epoch!==this.epoch||m.id!==p.id||typeof m.ok!=='boolean'||(m.ok&&!Object.hasOwn(m,'value'))||(!m.ok&&typeof m.error!=='string')){this.fail(Error('invalid worker receipt'));return;}
    if(!m.ok){this.fail(Error('worker command outcome unknown: '+m.error.slice(0,200)));return;}
    const v=m.value;if((p.method==='begin'&&(typeof v!=='bigint'||v<=0n||v>18446744073709551615n))||(['ack','feedback'].includes(p.method)?v!==undefined:p.method!=='begin'&&(typeof v!=='string'||v.length>MAX_STRING))){this.fail(Error('invalid worker result'));return;}
    clearTimeout(p.timer);this.pending=null;p.resolve(v);
  }
  call(method,args,deadline=this.timeoutMs){if(this.failed)return Promise.reject(Error('worker quarantined'));if(this.pending)return Promise.reject(Error('worker busy'));if(this.id===Number.MAX_SAFE_INTEGER){this.fail(Error('request id exhausted'));return Promise.reject(Error('request id exhausted'));}
    const id=++this.id;return new Promise((resolve,reject)=>{const timer=setTimeout(()=>this.fail(Error('worker deadline: outcome unknown')),deadline);this.pending={id,method,resolve,reject,timer};try{this.worker.postMessage({epoch:this.epoch,id,method,args})}catch(e){this.fail(e)}});
  }
}
for(const method of METHODS)Object.defineProperty(WorkerBridge.prototype,method,{value:function(...args){return this.call(method,args)}});
