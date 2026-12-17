//! Strict native model record entry, shared by WASM and native tests.
use crate::component::{ComponentKind,RichData};
use crate::delivery::{ReliableSession,Stamp,CommandError};
use crate::evolution::Generation;
fn err(e:impl std::fmt::Debug)->String{format!("{e:?}")}
pub fn kind(s:&str)->Result<ComponentKind,String>{use ComponentKind::*;Ok(match s{"Group"=>Group,"Row"=>Row,"Column"=>Column,"Text"=>Text,"Title"=>Title,"Caption"=>Caption,"Quote"=>Quote,"Emphasis"=>Emphasis,"Toggle"=>Toggle,"Label"=>Label,"Table"=>Table,"TableHead"=>TableHead,"TableRow"=>TableRow,"TableHeader"=>TableHeader,"TableCell"=>TableCell,"Chart"=>Chart,"Bar"=>Bar,"Map"=>Map,"MapPoint"=>MapPoint,"MapRoute"=>MapRoute,"Choice"=>Choice,"Option"=>Option,"Range"=>Range,"Stat"=>Stat,_=>return Err(err("unknown kind"))})}
pub fn execute_record(inner:&mut ReliableSession,g:Generation,record:&str)->Result<Result<Stamp,CommandError>,String>{
        if record.len()>24*1024{return Err(err("record limit"))}
        // Use the existing strict syntax compiler to reject duplicate keys and
        // prototype keys; consume its events rather than parse JSON a second time.
        let mut c=crate::Compiler::new();c.feed(record).map_err(err)?;c.finish().map_err(err)?;
        let mut fields=std::collections::BTreeMap::<String,String>::new();let mut ids=std::collections::BTreeMap::<u32,(String,crate::Kind)>::new();
        for e in c.drain(){match e{
            crate::Event::Begin{id,parent:Some(1),slot:crate::Slot::Key(k),kind} if matches!(kind,crate::Kind::String|crate::Kind::Scalar)=>{fields.insert(k.clone(),String::new());ids.insert(id,(k,kind));},
            crate::Event::Begin{parent:None,kind:crate::Kind::Object,..}=>{},crate::Event::Begin{..}=>return Err(err("flat record required")),
            crate::Event::Text{id,delta}=>{let (k,_)=ids.get(&id).ok_or_else(||err("field"))?;fields.get_mut(k).unwrap().push_str(&delta);},
            crate::Event::Scalar{id,raw}=>{let (k,_)=ids.get(&id).ok_or_else(||err("field"))?;*fields.get_mut(k).unwrap()=raw;},_=>{}
        }}
        let str_field=|k:&str|->Result<&str,String>{if !ids.values().any(|(name,t)|name==k&&*t==crate::Kind::String){return Err(err("string required"))}fields.get(k).map(String::as_str).ok_or_else(||err("missing field"))};
        let num_field=|k:&str|->Result<u32,String>{if !ids.values().any(|(name,t)|name==k&&*t==crate::Kind::Scalar){return Err(err("number required"))}fields.get(k).and_then(|v|v.parse::<u32>().ok().filter(|n|n.to_string().as_str()==v.as_str())).ok_or_else(||err("invalid number"))};
        let seq_raw=str_field("seq")?;let seq=seq_raw.parse::<u64>().map_err(err)?;if seq.to_string()!=seq_raw{return Err(err("noncanonical sequence"))}
        let check=|keys:&[&str]|->Result<(),String>{if fields.len()!=keys.len()||!keys.iter().all(|k|fields.contains_key(*k)){Err(err("unknown or missing field"))}else{Ok(())}};
        match str_field("op")?{
            "mount"=>{let k=str_field("kind")?;if k=="Toggle"{return Err(err("trusted control only"))}let kind=kind(k)?;let id=num_field("id")?;let parent=num_field("parent")?;let parent=if parent==0{None}else{Some(parent)};
                let base=["op","seq","id","parent","kind"];
                let extra=|keys:&[&str]|{let mut all=base.to_vec();all.extend_from_slice(keys);check(&all)};
                let label=||str_field("label").map(str::to_owned);
                let d=match kind{
                    ComponentKind::Bar=>{extra(&["label","value","max"])?;RichData::Bar{label:label()?,value:num_field("value")?,max:num_field("max")?}},
                    ComponentKind::MapPoint=>{extra(&["label","note","x","y"])?;RichData::MapPoint{label:label()?,note:str_field("note")?.into(),x:num_field("x")?,y:num_field("y")?}},
                    ComponentKind::MapRoute=>{extra(&["x1","y1","x2","y2"])?;RichData::MapRoute{x1:num_field("x1")?,y1:num_field("y1")?,x2:num_field("x2")?,y2:num_field("y2")?}},
                    ComponentKind::Option=>{extra(&["label"])?;RichData::Option{label:label()?}},
                    ComponentKind::Range=>{extra(&["label","min","max","value"])?;RichData::Range{label:label()?,min:num_field("min")?,max:num_field("max")?,value:num_field("value")?}},
                    ComponentKind::Stat=>{extra(&["label","value","unit"])?;RichData::Stat{label:label()?,value:num_field("value")?,unit:str_field("unit")?.into()}},
                    _=>{check(&base)?;return Ok(inner.mount(g,seq,id,parent,kind,None))},
                };
                Ok(inner.mount_data(g,seq,id,parent,kind,d))},
            "append"=>{check(&["op","seq","id","text"])?;Ok(inner.append(g,seq,num_field("id")?,str_field("text")?))},
            "close"=>{check(&["op","seq","id"])?;Ok(inner.close(g,seq,num_field("id")?))},
            _=>Err(err("unknown command"))
        }
    }
