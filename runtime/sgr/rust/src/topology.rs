//! R09: transactional ordered forest with stable non-recycled identities.
//! Trusted host only. Component kind and state bindings are immutable; movement
//! changes location, not identity. No DOM, action authorization or model schema here.
use std::collections::{BTreeMap,BTreeSet};
use crate::evolution::Field;
pub type NodeId=u64;
pub const MAX_NODES:usize=2048;
pub const MAX_OPS:usize=128;
pub const MAX_BINDINGS:usize=32;
#[derive(Debug,Clone,PartialEq,Eq)]
pub struct Node {pub kind:u32,pub parent:Option<NodeId>,pub children:Vec<NodeId>,pub fields:Vec<Field>}
#[derive(Debug,Clone,PartialEq,Eq)]
pub enum Op {
    Insert{id:NodeId,kind:u32,parent:Option<NodeId>,before:Option<NodeId>,fields:Vec<Field>},
    Move{id:NodeId,parent:Option<NodeId>,before:Option<NodeId>},
    RemoveLeaf{id:NodeId},
}
#[derive(Debug,Clone,PartialEq,Eq)]
pub struct Change {pub revision:u64,pub ops:Vec<Op>}
#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub enum TopologyError {Conflict,Unknown,Identity,Anchor,Cycle,NonLeaf,Limit,Field,Exhausted}
#[derive(Debug,Default)]
pub struct Forest {
    nodes:BTreeMap<NodeId,Node>,roots:Vec<NodeId>,reverse:BTreeMap<Field,BTreeSet<NodeId>>,
    last:NodeId,revision:u64,
}
// Copy-on-write only for touched nodes; untouched subtrees are never cloned.
struct Edit<'a>{base:&'a Forest,overlay:BTreeMap<NodeId,Option<Node>>,roots:Option<Vec<NodeId>>,last:NodeId,len:usize}
impl<'a> Edit<'a>{
    fn get(&self,id:NodeId)->Option<&Node>{match self.overlay.get(&id){Some(n)=>n.as_ref(),None=>self.base.nodes.get(&id)}}
    fn get_mut(&mut self,id:NodeId)->Result<&mut Node,TopologyError>{
        if !self.overlay.contains_key(&id){let n=self.base.nodes.get(&id).ok_or(TopologyError::Unknown)?.clone();self.overlay.insert(id,Some(n));}
        self.overlay.get_mut(&id).and_then(Option::as_mut).ok_or(TopologyError::Unknown)
    }
    fn siblings(&mut self,parent:Option<NodeId>)->Result<&mut Vec<NodeId>,TopologyError>{match parent{Some(p)=>Ok(&mut self.get_mut(p)?.children),None=>{let base=self.base;Ok(self.roots.get_or_insert_with(||base.roots.clone()))}}}
    fn detach(&mut self,id:NodeId,parent:Option<NodeId>)->Result<(),TopologyError>{let s=self.siblings(parent)?;let i=s.iter().position(|x|*x==id).ok_or(TopologyError::Unknown)?;s.remove(i);Ok(())}
    fn attach(&mut self,id:NodeId,parent:Option<NodeId>,before:Option<NodeId>)->Result<(),TopologyError>{let s=self.siblings(parent)?;let i=match before{Some(b)=>s.iter().position(|x|*x==b).ok_or(TopologyError::Anchor)?,None=>s.len()};s.insert(i,id);Ok(())}
    fn apply(&mut self,op:&Op,valid:&impl Fn(Field)->bool)->Result<(),TopologyError>{
        match op {
            Op::Insert{id,kind,parent,before,fields}=>{
                if *id==0||*id<=self.last{return Err(TopologyError::Identity)}
                if *kind==0||self.len>=MAX_NODES||fields.len()>MAX_BINDINGS{return Err(TopologyError::Limit)}
                if fields.iter().any(|f|!valid(*f))||fields.iter().copied().collect::<BTreeSet<_>>().len()!=fields.len(){return Err(TopologyError::Field)}
                self.attach(*id,*parent,*before)?;
                self.overlay.insert(*id,Some(Node{kind:*kind,parent:*parent,children:vec![],fields:fields.clone()}));self.last=*id;self.len+=1;
            },
            Op::Move{id,parent,before}=>{
                let old=self.get(*id).ok_or(TopologyError::Unknown)?.parent;
                let mut cursor=*parent;
                while let Some(p)=cursor{if p==*id{return Err(TopologyError::Cycle)}cursor=self.get(p).ok_or(TopologyError::Unknown)?.parent;}
                if *before==Some(*id){if old==*parent{return Ok(())}return Err(TopologyError::Anchor)}
                self.detach(*id,old)?;self.attach(*id,*parent,*before)?;self.get_mut(*id)?.parent=*parent;
            },
            Op::RemoveLeaf{id}=>{
                let n=self.get(*id).ok_or(TopologyError::Unknown)?;
                if !n.children.is_empty(){return Err(TopologyError::NonLeaf)}let parent=n.parent;
                self.detach(*id,parent)?;self.overlay.insert(*id,None);self.len-=1;
            },
        }Ok(())
    }
}
impl Forest {
    pub fn revision(&self)->u64{self.revision}
    pub fn last_id(&self)->NodeId{self.last}
    pub fn len(&self)->usize{self.nodes.len()}
    pub fn roots(&self)->&[NodeId]{&self.roots}
    pub fn get(&self,id:NodeId)->Option<&Node>{self.nodes.get(&id)}
    pub fn affected(&self,fields:impl IntoIterator<Item=Field>)->Vec<NodeId>{let mut out=BTreeSet::new();for f in fields{if let Some(ids)=self.reverse.get(&f){out.extend(ids.iter().copied())}}out.into_iter().collect()}
    /// All or nothing, including ID allocation. Revisions protect stale structure edits.
    /// No dependency or state access is granted by a binding: host validates scope.
    pub fn transact(&mut self,expected:u64,ops:&[Op],valid:impl Fn(Field)->bool)->Result<Option<Change>,TopologyError>{
        if expected!=self.revision{return Err(TopologyError::Conflict)}
        if ops.len()>MAX_OPS{return Err(TopologyError::Limit)}
        if ops.is_empty(){return Ok(None)}
        let rev=self.revision.checked_add(1).ok_or(TopologyError::Exhausted)?;
        let mut edit=Edit{base:self,overlay:BTreeMap::new(),roots:None,last:self.last,len:self.nodes.len()};
        for op in ops{edit.apply(op,&valid)?;}
        let Edit{overlay,roots,last,..}=edit;
        for (id,n) in overlay{
            match n{
                Some(n)=>{if !self.nodes.contains_key(&id){for f in &n.fields{self.reverse.entry(*f).or_default().insert(id);}}self.nodes.insert(id,n);},
                None=>{if let Some(old)=self.nodes.remove(&id){for f in old.fields{let empty=if let Some(ids)=self.reverse.get_mut(&f){ids.remove(&id);ids.is_empty()}else{false};if empty{self.reverse.remove(&f);}}}},
            }
        }
        if let Some(roots)=roots{self.roots=roots;}self.last=last;self.revision=rev;
        Ok(Some(Change{revision:rev,ops:ops.to_vec()}))
    }
}
