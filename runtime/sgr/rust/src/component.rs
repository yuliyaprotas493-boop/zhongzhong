//! R10: append-only, sealed-header component construction. All commands enter
//! through the trusted host; no late visibility/action metadata is accepted.
use std::collections::{BTreeMap,BTreeSet};
use crate::authority::{GateError,Patch};
use crate::evolution::Field;
#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub enum ComponentKind { Group, Row, Column, Text, Title, Caption, Quote, Emphasis, Label, Toggle, Table, TableHead, TableRow, TableHeader, TableCell, Chart, Bar, Map, MapPoint, MapRoute, Choice, Option, Range, Stat }
impl ComponentKind {
    pub fn container(self)->bool {matches!(self,Self::Group|Self::Row|Self::Column|Self::Table|Self::TableHead|Self::TableRow|Self::Chart|Self::Map|Self::Choice)}
    pub fn rich(self)->bool {matches!(self,Self::Bar|Self::MapPoint|Self::MapRoute|Self::Option|Self::Range|Self::Stat)}
    pub fn required_parent(self)->Option<Self>{match self{Self::TableHead|Self::TableRow=>Some(Self::Table),Self::TableHeader=>Some(Self::TableHead),Self::TableCell=>Some(Self::TableRow),Self::Bar=>Some(Self::Chart),Self::MapPoint|Self::MapRoute=>Some(Self::Map),Self::Option=>Some(Self::Choice),_=>None}}
    pub fn specialized(self)->bool{matches!(self,Self::Table|Self::TableHead|Self::TableRow|Self::Chart|Self::Map|Self::Choice)}
    pub fn text(self)->bool {!self.container() && self!=Self::Toggle && !self.rich()}
}
// Sealed, typed display data. Numeric v1 uses integer units; no executable payloads.
#[derive(Debug,Clone,PartialEq,Eq)]
pub enum RichData {
    Bar{label:String,value:u32,max:u32},
    MapPoint{label:String,note:String,x:u32,y:u32},
    MapRoute{x1:u32,y1:u32,x2:u32,y2:u32},
    Option{label:String},
    Range{label:String,min:u32,max:u32,value:u32},
    Stat{label:String,value:u32,unit:String},
}
impl RichData {
    pub fn valid(&self,kind:ComponentKind)->bool{
        let text=|s:&str| !s.is_empty() && s.encode_utf16().count()<=160;
        use ComponentKind as K;
        match (self,kind){
            (Self::Bar{label,value,max},K::Bar)=>text(label)&&(1..=1_000_000).contains(max)&&value<=max,
            (Self::MapPoint{label,note,x,y},K::MapPoint)=>text(label)&&text(note)&&(8..=92).contains(x)&&(8..=92).contains(y),
            (Self::MapRoute{x1,y1,x2,y2},K::MapRoute)=>[x1,y1,x2,y2].iter().all(|v| **v<=100),
            (Self::Option{label},K::Option)=>text(label),
            (Self::Range{label,min,max,value},K::Range)=>text(label)&&min<max&&*max<=1000&&min<=value&&value<=max,
            (Self::Stat{label,value,unit},K::Stat)=>text(label)&&*value<=1_000_000&&text(unit),
            _=>false,
        }
    }
    pub fn text_bytes(&self)->usize{match self{Self::Bar{label,..}|Self::Option{label}|Self::Range{label,..}=>label.len(),Self::MapPoint{label,note,..}=>label.len()+note.len(),Self::Stat{label,unit,..}=>label.len()+unit.len(),Self::MapRoute{..}=>0}}
}
#[derive(Debug,Clone,PartialEq,Eq)]
pub struct Binding {pub field:Field,pub label:String,pub value:bool,pub version:u64}
#[derive(Debug,Clone,PartialEq,Eq)]
pub struct Header {pub id:u32,pub parent:Option<u32>,pub kind:ComponentKind,pub binding:Option<Binding>,pub data:Option<RichData>}
struct Node {kind:ComponentKind,depth:u8,closed:bool,units:usize,open_children:u16}
pub struct ComponentGate {nodes:BTreeMap<u32,Node>,parents:BTreeMap<u32,Option<u32>>, grants:BTreeSet<Field>,next:u64,last:u32,terminal:bool}
impl ComponentGate {
    pub fn new(grants:&[Field])->Result<Self,GateError>{
        if grants.len()>64 || grants.iter().any(|x|*x==0){return Err(GateError::Limit)}
        Ok(Self{nodes:BTreeMap::new(),parents:BTreeMap::new(),grants:grants.iter().copied().collect(),next:0,last:0,terminal:false})
    }
    pub fn permits(&self,field:Field)->bool{self.grants.contains(&field)}
    fn check(&self,seq:u64)->Result<(),GateError>{if self.terminal{return Err(GateError::Terminal)}if seq!=self.next||seq==u64::MAX{return Err(GateError::Sequence)}Ok(())}
    pub fn mount(&mut self,seq:u64,h:Header)->Result<Vec<Patch>,GateError>{
        self.check(seq)?;
        if h.id==0||h.id<=self.last{return Err(GateError::Mismatch)}
        if self.nodes.len()>=120{return Err(GateError::Limit)}
        match (&h.binding,h.kind){
            (Some(b),ComponentKind::Toggle) if self.permits(b.field)&&!b.label.is_empty()&&b.label.encode_utf16().count()<=200=>{},
            (None,k) if k!=ComponentKind::Toggle=>{},_=>return Err(GateError::Denied)
        }
        if !(match &h.data {Some(d)=>d.valid(h.kind),None=>!h.kind.rich()}) {return Err(GateError::Mismatch)}
        let required=h.kind.required_parent();
        let depth=if let Some(p)=h.parent{let n=self.nodes.get(&p).ok_or(GateError::Mismatch)?;
            if n.closed||!n.kind.container()||!required.map_or(!n.kind.specialized(),|k|k==n.kind){return Err(GateError::Mismatch)} n.depth+1
        }else{if required.is_some(){return Err(GateError::Mismatch)}1};
        if depth>10{return Err(GateError::Limit)}
        if let Some(p)=h.parent{self.nodes.get_mut(&p).unwrap().open_children+=1;}
        self.nodes.insert(h.id,Node{kind:h.kind,depth,closed:false,units:0,open_children:0});self.parents.insert(h.id,h.parent);self.last=h.id;self.next+=1;
        Ok(vec![Patch::Mount(h)])
    }
    pub fn append(&mut self,seq:u64,id:u32,text:&str)->Result<Vec<Patch>,GateError>{
        self.check(seq)?;let n=self.nodes.get_mut(&id).ok_or(GateError::Mismatch)?;
        if n.closed||!n.kind.text()||text.is_empty(){return Err(GateError::Mismatch)}
        let units=n.units.saturating_add(text.encode_utf16().count());if units>2000{return Err(GateError::Limit)}
        n.units=units;self.next+=1;Ok(vec![Patch::Append{id,text:text.into()}])
    }
    pub fn close(&mut self,seq:u64,id:u32)->Result<Vec<Patch>,GateError>{
        self.check(seq)?;let n=self.nodes.get_mut(&id).ok_or(GateError::Mismatch)?;
        if n.closed||n.open_children!=0{return Err(GateError::Mismatch)}n.closed=true;
        if let Some(p)=self.parents[&id]{self.nodes.get_mut(&p).unwrap().open_children-=1;}
        self.next+=1;Ok(vec![Patch::Close{id}])
    }
    pub fn finish(&mut self,seq:u64)->Result<Vec<Patch>,GateError>{
        self.check(seq)?;if self.nodes.is_empty()||self.nodes.values().any(|n|!n.closed){return Err(GateError::Mismatch)}
        self.terminal=true;Ok(vec![Patch::Commit])
    }
}
