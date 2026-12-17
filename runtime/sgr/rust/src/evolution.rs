//! R05 experimental presentation-state kernel. Not a world/save authority.
//! Single serialized trusted host owns registration, scopes and dependency provenance.
//! Model payloads must never invoke host methods directly. No external effects.
use std::collections::{BTreeMap, BTreeSet};
pub type Field = u32;
pub type View = u32;
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Generation(u64);
impl Generation {pub fn number(self)->u64{self.0} #[cfg(feature="wire")] pub(crate) fn from_number(n:u64)->Self{Self(n)}}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Owner { Player, Model }
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Value { Bool(bool), Number(i64), Text(String) }
impl Value {
    fn valid(&self) -> bool { match self { Self::Text(s)=>s.len()<=8192, _=>true } }
    fn same_type(&self,other:&Self)->bool { std::mem::discriminant(self)==std::mem::discriminant(other) }
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Cell { pub owner:Owner, pub version:u64, pub value:Value }
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Fault { Unknown, Duplicate, Denied, Conflict(Field), Limit, Type, Exhausted, Sealed }
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Delta { pub changed:Vec<(Field,Cell)>, pub dirty_views:Vec<View> }
struct Branch { reads:BTreeMap<Field,u64>, writable:BTreeSet<Field>, staged:BTreeMap<Field,Value> }
#[derive(Default)]
pub struct Runtime {
    fields:BTreeMap<Field,Cell>, views:BTreeSet<View>, reverse:BTreeMap<Field,BTreeSet<View>>,
    branches:BTreeMap<Generation,Branch>, last:u64, sealed:bool,
}
impl Runtime {
    pub fn new()->Self { Self::default() }
    pub fn define(&mut self,id:Field,owner:Owner,value:Value)->Result<(),Fault> {
        if self.sealed {return Err(Fault::Sealed)}
        if id==0 || !value.valid() || self.fields.len()>=256 {return Err(Fault::Limit)}
        if self.fields.contains_key(&id) {return Err(Fault::Duplicate)}
        self.fields.insert(id,Cell{owner,version:0,value});Ok(())
    }
    pub fn bind_view(&mut self,id:View,deps:&[Field])->Result<(),Fault> {
        if self.sealed {return Err(Fault::Sealed)}
        if id==0 || self.views.len()>=256 || deps.len()>64 {return Err(Fault::Limit)}
        if self.views.contains(&id) {return Err(Fault::Duplicate)}
        if deps.iter().any(|f|!self.fields.contains_key(f)) {return Err(Fault::Unknown)}
        self.views.insert(id);
        for f in deps {self.reverse.entry(*f).or_default().insert(id);}
        Ok(())
    }
    /// Fixed schema for this experiment. New/dynamic views need separate identity lifecycle work.
    pub fn seal(&mut self) {self.sealed=true;}
    pub(crate) fn branch_count(&self)->usize {self.branches.len()}
    pub fn get(&self,id:Field)->Option<&Cell> {self.fields.get(&id)}
    /// Host MUST supply every actual dependency, including write versions. Cannot infer model reads.
    /// A branch captures only scoped versions, not a whole presentation-state snapshot.
    pub fn begin(&mut self,reads:&[Field],writes:&[Field])->Result<Generation,Fault> {
        if !self.sealed {return Err(Fault::Denied)}
        if self.branches.len()>=16 || reads.len()>256 || writes.len()>256 {return Err(Fault::Limit)}
        let mut versions=BTreeMap::new();let mut writable=BTreeSet::new();
        for f in reads {let c=self.fields.get(f).ok_or(Fault::Unknown)?;versions.insert(*f,c.version);}
        for f in writes {let c=self.fields.get(f).ok_or(Fault::Unknown)?;if c.owner!=Owner::Model{return Err(Fault::Denied)};versions.insert(*f,c.version);writable.insert(*f);}
        let next=self.last.checked_add(1).ok_or(Fault::Exhausted)?;let g=Generation(next);
        self.branches.insert(g,Branch{reads:versions,writable,staged:BTreeMap::new()});self.last=next;Ok(g)
    }
    /// Private proposal only: never alters player state or visible cells.
    pub fn stage(&mut self,g:Generation,id:Field,value:Value)->Result<(),Fault> {
        let b=self.branches.get_mut(&g).ok_or(Fault::Unknown)?;
        if !b.writable.contains(&id){return Err(Fault::Denied)}
        let c=self.fields.get(&id).ok_or(Fault::Unknown)?;
        if !value.valid(){return Err(Fault::Limit)}
        if !c.value.same_type(&value){return Err(Fault::Type)}
        b.staged.insert(id,value);Ok(())
    }
    /// Check precisely the versions captured by this branch, without consuming it.
    pub fn check(&self,g:Generation)->Result<(),Fault> {
        let b=self.branches.get(&g).ok_or(Fault::Unknown)?;
        for (id,version) in &b.reads {
            if self.fields.get(id).ok_or(Fault::Unknown)?.version!=*version{return Err(Fault::Conflict(*id))}
        }
        Ok(())
    }
    /// Consume branch on either successful or failed commit. No blind rebase of model output.
    /// Trusted host must also authorize semantic content before invoking commit.
    pub fn commit(&mut self,g:Generation)->Result<Delta,Fault> {
        let b=self.branches.remove(&g).ok_or(Fault::Unknown)?;
        for (id,version) in &b.reads {if self.fields.get(id).ok_or(Fault::Unknown)?.version!=*version{return Err(Fault::Conflict(*id))}}
        for (id,v) in &b.staged {let c=self.fields.get(id).ok_or(Fault::Unknown)?;if c.value!=*v && c.version==u64::MAX{return Err(Fault::Exhausted)}}
        Ok(self.apply(b.staged))
    }
    pub fn cancel(&mut self,g:Generation)->bool {self.branches.remove(&g).is_some()}
    /// Local UI interaction, no model call. Version protects stale callbacks in this instance.
    pub fn player_edit(&mut self,id:Field,expected:u64,value:Value)->Result<Delta,Fault> {
        if !self.sealed{return Err(Fault::Denied)}
        let c=self.fields.get(&id).ok_or(Fault::Unknown)?;
        if c.owner!=Owner::Player{return Err(Fault::Denied)}
        if c.version!=expected{return Err(Fault::Conflict(id))}
        if !value.valid(){return Err(Fault::Limit)}
        if !c.value.same_type(&value){return Err(Fault::Type)}
        if c.value!=value && c.version==u64::MAX{return Err(Fault::Exhausted)}
        Ok(self.apply(BTreeMap::from([(id,value)])))
    }
    fn apply(&mut self,updates:BTreeMap<Field,Value>)->Delta {
        let mut changed=vec![];let mut dirty=BTreeSet::new();
        for (id,value) in updates {
            let c=self.fields.get_mut(&id).expect("preflight");
            if c.value==value {continue}
            c.value=value;c.version+=1;changed.push((id,c.clone()));
            if let Some(views)=self.reverse.get(&id){dirty.extend(views.iter().copied());}
        }
        Delta{changed,dirty_views:dirty.into_iter().collect()}
    }
}
