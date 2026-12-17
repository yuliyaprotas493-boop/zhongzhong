//! Optional WASM boundary. This is a trusted host API, not a model tool API.
//! IDs/revisions wider than 32 bits travel as decimal strings (JS BigInt at ABI).
use wasm_bindgen::prelude::*;
use serde_json::{json,Value as J};
use crate::authority::Patch;
use crate::component::RichData;
use crate::delivery::{ReliableSession,Stamp,CommandError,DeliveryError,Packet};
use crate::evolution::{Runtime,Owner,Value,Generation};
use crate::session::Session;
use crate::topology::Op;
use crate::schedule::{BatchPolicy,Feedback};
fn err(e:impl std::fmt::Debug)->JsValue{JsValue::from_str(&format!("{e:?}"))}
fn u(n:u64)->String{n.to_string()}
fn stamp(s:Stamp)->J{json!({"epoch":u(s.epoch),"seq":u(s.seq)})}
fn value(v:&Value)->J{match v{Value::Bool(b)=>json!(b),Value::Number(n)=>json!({"i64":n.to_string()}),Value::Text(s)=>json!(s)}}
fn rich(d:&RichData)->J{match d{
    RichData::Bar{label,value,max}=>json!({"label":label,"value":value,"max":max}),
    RichData::MapPoint{label,note,x,y}=>json!({"label":label,"note":note,"x":x,"y":y}),
    RichData::MapRoute{x1,y1,x2,y2}=>json!({"x1":x1,"y1":y1,"x2":x2,"y2":y2}),
    RichData::Option{label}=>json!({"label":label}),
    RichData::Range{label,min,max,value}=>json!({"label":label,"min":min,"max":max,"value":value}),
    RichData::Stat{label,value,unit}=>json!({"label":label,"value":value,"unit":unit}),
}}
fn patch(p:&Patch)->J{match p{
    Patch::Mount(h)=>json!({"op":"mount","id":h.id,"parent":h.parent,"kind":format!("{:?}",h.kind),"data":h.data.as_ref().map(rich),"binding":h.binding.as_ref().map(|b|json!({"field":b.field,"label":b.label,"value":b.value,"version":u(b.version)}))}),
    Patch::Open{id,kind}=>json!({"op":"mount","id":id,"parent":null,"kind":format!("{kind:?}"),"binding":null}),
    Patch::Append{id,text}=>json!({"op":"append","id":id,"text":text}),
    Patch::Close{id}=>json!({"op":"close","id":id}),Patch::Commit=>json!({"op":"commit"}),Patch::Abort=>json!({"op":"abort"}),
}}
fn op(o:&Op)->J{match o{
    Op::Insert{id,kind,parent,before,fields}=>json!({"op":"insert","id":u(*id),"kind":kind,"parent":parent.map(u),"before":before.map(u),"fields":fields}),
    Op::Move{id,parent,before}=>json!({"op":"move","id":u(*id),"parent":parent.map(u),"before":before.map(u)}),
    Op::RemoveLeaf{id}=>json!({"op":"remove","id":u(*id)}),
}}
fn packet(p:&Packet)->J{let d=p.update();json!({"stamp":stamp(p.stamp()),"frames":d.frames.iter().map(|f|json!({"generation":u(f.generation.number()),"patches":f.patches.iter().map(patch).collect::<Vec<_>>() })).collect::<Vec<_>>(),"state":d.state.changed.iter().map(|(id,c)|json!({"field":id,"value":value(&c.value),"version":u(c.version),"owner":format!("{:?}",c.owner)})).collect::<Vec<_>>(),"dirtyViews":d.state.dirty_views,"dirtyNodes":d.dirty_nodes.iter().copied().map(u).collect::<Vec<_>>(),"topology":d.topology.as_ref().map(|c|json!({"revision":u(c.revision),"ops":c.ops.iter().map(op).collect::<Vec<_>>() }))})}
#[wasm_bindgen]
pub struct Bridge{inner:ReliableSession,batch:BatchPolicy}
impl Bridge{
    fn result(&self,r:Result<Stamp,CommandError>)->String{let (ok,pressure,error)=match r{Ok(_)=>(true,false,None),Err(e)=>(false,matches!(&e,CommandError::Delivery(DeliveryError::Pressure)),Some(format!("{e:?}")))};json!({"ok":ok,"pressure":pressure,"error":error,"latest":stamp(self.inner.latest())}).to_string()}
    /// Parse once, return the typed authoritative outcome. No intermediate JSON.
    fn execute_model_record(&mut self,g:u64,record:&str)->Result<Result<Stamp,CommandError>,JsValue>{
        crate::record::execute_record(&mut self.inner,Generation::from_number(g),record).map_err(|e|JsValue::from_str(&e))
    }
}
#[wasm_bindgen]
impl Bridge{
    /// The host owns initial field values. Model must not call this method.
    #[wasm_bindgen(constructor)]
    pub fn new(epoch:u64,fields:&[u32],values:&[u8])->Result<Bridge,JsValue>{
        if fields.len()!=values.len()||fields.len()>256||values.iter().any(|v|*v>1){return Err(err("invalid field list"))}
        let mut r=Runtime::new();for (&id,&v) in fields.iter().zip(values){r.define(id,Owner::Player,Value::Bool(v!=0)).map_err(err)?;}
        Ok(Self{inner:ReliableSession::new(Session::new(r).map_err(err)?,epoch,8*1024*1024,256).map_err(err)?,batch:BatchPolicy::new(32*1024,4*1024*1024,64,4000).map_err(err)?})
    }
    /// Exact capability profile of this adapter, not the full Rust core.
    pub fn profile(&self)->String {let p=crate::compat::CURRENT;json!({"major":p.major,"minor":p.minor,"features":p.features}).to_string()}
    pub fn begin(&mut self,reads:&[u32],grants:&[u32])->Result<u64,JsValue>{Ok(self.inner.begin_components(reads,grants).map_err(err)?.number())}
    pub fn mount(&mut self,g:u64,seq:u64,id:u32,parent:u32,name:&str,field:u32,label:&str)->Result<String,JsValue>{
        let k=crate::record::kind(name).map_err(|e|JsValue::from_str(&e))?;if field==0&&!label.is_empty(){return Err(err("unexpected label"))}
        let r=self.inner.mount(Generation::from_number(g),seq,id,if parent==0{None}else{Some(parent)},k,if field==0{None}else{Some((field,label.into()))});Ok(self.result(r))
    }
    /// One complete model record, with the original public JSON response.
    pub fn model_record(&mut self,g:u64,record:&str)->Result<String,JsValue>{
        let outcome=self.execute_model_record(g,record)?;Ok(self.result(outcome))
    }
    /// Bounded ordered batch. Prefix commits are explicit, not atomic across records.
    /// A failed or pressured record is not counted; retry only the suffix on pressure.
    pub fn model_records(&mut self,g:u64,records:&str)->Result<String,JsValue>{
        if records.is_empty()||records.len()>65536||records.split('\n').count()>16{return Err(err("batch limit"))}
        let mut accepted=0usize;
        for record in records.split('\n'){
            match self.execute_model_record(g,record){
                Ok(Ok(_))=>{},
                Ok(Err(e))=>return Ok(json!({"ok":false,"pressure":matches!(&e,CommandError::Delivery(DeliveryError::Pressure)),"accepted":accepted,"error":format!("{e:?}")}).to_string()),
                Err(e)=>return Ok(json!({"ok":false,"pressure":false,"accepted":accepted,"error":e.as_string().unwrap_or_else(||"record rejected".into())}).to_string()),
            }
            accepted+=1;
        }
        Ok(json!({"ok":true,"pressure":false,"accepted":accepted}).to_string())
    }
    pub fn append(&mut self,g:u64,seq:u64,id:u32,text:&str)->String{let r=self.inner.append(Generation::from_number(g),seq,id,text);self.result(r)}
    pub fn close(&mut self,g:u64,seq:u64,id:u32)->String{let r=self.inner.close(Generation::from_number(g),seq,id);self.result(r)}
    pub fn finish(&mut self,g:u64,seq:u64)->String{let r=self.inner.finish_components(Generation::from_number(g),seq);self.result(r)}
    pub fn cancel(&mut self,g:u64)->String{let r=self.inner.cancel(Generation::from_number(g));self.result(r)}
    pub fn edit(&mut self,id:u32,version:u64,v:bool)->String{let r=self.inner.player_edit(id,version,Value::Bool(v));self.result(r)}
    pub fn pull(&self,epoch:u64,after:u64)->Result<String,JsValue>{let p=self.batch.plan(&self.inner,Stamp{epoch,seq:after}).map_err(err)?;Ok(json!({"packets":p.into_iter().map(packet).collect::<Vec<_>>(),"latest":stamp(self.inner.latest()),"budget":self.batch.budget()}).to_string())}
    pub fn ack(&mut self,epoch:u64,seq:u64)->Result<(),JsValue>{self.inner.ack(Stamp{epoch,seq}).map_err(err)}
    pub fn feedback(&mut self,elapsed_us:u32,input_pending:bool,saturated:bool){self.batch.observe(Feedback{elapsed_us,input_pending},saturated)}
}

/// Presentation geometry only. The host must not pass model-supplied dimensions.
#[wasm_bindgen]
pub struct HistoryGeometry { inner: crate::history::HeightIndex }
#[wasm_bindgen]
impl HistoryGeometry {
    #[wasm_bindgen(constructor)]
    pub fn new()->Self{Self{inner:Default::default()}}
    pub fn len(&self)->u32{self.inner.len() as u32}
    pub fn height(&self,i:u32)->Result<u32,JsValue>{self.inner.height(i as usize).ok_or_else(||err("history index"))}
    pub fn total(&self)->u64{self.inner.total()}
    pub fn prefix(&self,n:u32)->u64{self.inner.prefix(n as usize)}
    pub fn push(&mut self,h:u32)->Result<u32,JsValue>{self.inner.push(h).map(|i|i as u32).map_err(err)}
    pub fn measure(&mut self,i:u32,h:u32)->Result<(),JsValue>{self.inner.measure(i as usize,h).map_err(err)}
    pub fn locate(&self,y:u64)->u32{self.inner.locate(y) as u32}
    pub fn window(&self,y:u64,v:u64,o:u64)->Vec<u32>{let r=self.inner.window(y,v,o);vec![r.start as u32,r.end as u32]}
    pub fn anchor(&self,y:u64)->Vec<u32>{self.inner.anchor(y).map(|a|vec![a.index as u32,a.offset as u32]).unwrap_or_default()}
    pub fn restore(&self,i:u32,offset:u32)->Result<u64,JsValue>{self.inner.restore(crate::history::Anchor{index:i as usize,offset:u64::from(offset)}).ok_or_else(||err("history index"))}
}
