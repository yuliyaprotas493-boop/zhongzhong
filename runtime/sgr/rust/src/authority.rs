//! R04 experimental text-only presentation gate. Not a confidentiality filter for model prose.
//! The trusted host is responsible for final validation, visibility and safe text rendering.
use crate::{Error, Event};
use crate::semantic::{Candidate, SemanticCompiler};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextKind { Text, Title, Caption, Label, Quote, Emphasis }
impl TextKind {
    fn from_name(s: &str) -> Option<Self> { Some(match s {
        "Text"=>Self::Text, "Title"=>Self::Title, "Caption"=>Self::Caption,
        "Label"=>Self::Label, "Quote"=>Self::Quote, "Emphasis"=>Self::Emphasis, _=>return None,
    }) }
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Patch {
    Mount(crate::component::Header),
    Open { id:u32, kind:TextKind },
    Append { id:u32, text:String },
    Close { id:u32 },
    Commit,
    Abort,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GateError { Syntax(Error), Denied, Mismatch, Limit, Terminal, Sequence }
impl From<Error> for GateError { fn from(e:Error)->Self {Self::Syntax(e)} }
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VisibleText { pub id:u32, pub kind:TextKind, pub text:String }
#[derive(Default)]
struct PrivateText { kind:Option<TextKind>, text:String, closed:bool }

/// Legacy unordered JSON: zero public patches before complete syntax and trusted approval.
/// No action, resource, state mutation, layout or raw candidate can leave through Patch.
/// Each instance belongs to exactly one host message/fence generation.
#[derive(Default)]
pub struct LegacyGate {
    compiler:SemanticCompiler,
    raw:Vec<Event>,
    candidates:BTreeMap<u32,PrivateText>,
    terminal:bool,
}
impl LegacyGate {
    pub fn new()->Self {Self::default()}
    pub fn feed(&mut self,chunk:&str)->Result<(),GateError> {
        if self.terminal {return Err(GateError::Terminal);}
        if let Err(e)=self.compiler.feed(chunk) {self.discard();return Err(e.into());}
        self.collect(); Ok(())
    }
    pub fn cancel(&mut self) { if !self.terminal { self.compiler.cancel(); self.discard(); } }
    fn discard(&mut self) {
        self.terminal=true;self.raw.clear();self.candidates.clear();
        // Drop private parser journals and buffers, not just their visible projection.
        self.compiler=SemanticCompiler::new();
    }
    fn collect(&mut self) {
        // Coalesce adjacent string fragments so the retained validation journal does
        // not grow with transport chunk count. No second parse or full tree snapshot.
        for event in self.compiler.drain_raw() {
            match event {
                Event::Text{id,delta} => {
                    if let Some(Event::Text{id:previous,delta:body})=self.raw.last_mut() {
                        if *previous==id {body.push_str(&delta);continue;}
                    }
                    self.raw.push(Event::Text{id,delta});
                },
                other=>self.raw.push(other),
            }
        }
        for e in self.compiler.drain_candidates() {match e {
            Candidate::Open{id,kind,..}=>{ self.candidates.insert(id,PrivateText{kind:TextKind::from_name(&kind),..PrivateText::default()}); },
            Candidate::Append{id,text}=>{if let Some(n)=self.candidates.get_mut(&id){n.text.push_str(&text);}},
            Candidate::Closed{id}=>{if let Some(n)=self.candidates.get_mut(&id){n.closed=true;}},
            Candidate::Withdraw{id}=>{self.candidates.remove(&id);},
            Candidate::Abort=>{self.discard();return;}, Candidate::SyntaxComplete=>{},
        }}
    }
    /// Trusted synchronous callback must validate the exact complete raw journal and return
    /// only text visible in the authoritative projection at its current state revision.
    /// It must never use model claims as approval. None means fail closed. Some(empty)
    /// is a valid decision to show no text. Rejected/rewritten/conditional candidates cannot
    /// be approved through this narrow adapter; full rendering stays on the existing path.
    /// Callback receives private data. Never forward it to UI or an untrusted plugin.
    pub fn finish_and_authorize<F>(&mut self,validate:F)->Result<Vec<Patch>,GateError>
    where F:FnOnce(&[Event])->Option<Vec<VisibleText>> {
        if self.terminal {return Err(GateError::Terminal);}
        if let Err(e)=self.compiler.finish(){self.discard();return Err(e.into());}
        self.collect();
        // A panic or reentrance cannot reuse this transaction. Host decides panic policy.
        self.terminal=true;
        let raw=std::mem::take(&mut self.raw);
        let candidates=std::mem::take(&mut self.candidates);
        self.compiler=SemanticCompiler::new();
        let approved=validate(&raw).ok_or(GateError::Denied)?;
        if approved.len()>120 {return Err(GateError::Limit);}
        let mut seen=BTreeSet::new();
        for n in &approved {
            let valid=candidates.get(&n.id).is_some_and(|c|c.closed && c.kind==Some(n.kind) && c.text==n.text);
            if !valid || !seen.insert(n.id){return Err(GateError::Mismatch);}
        }
        let mut out=Vec::with_capacity(approved.len()*3+1);
        for n in approved {out.push(Patch::Open{id:n.id,kind:n.kind});out.push(Patch::Append{id:n.id,text:n.text});out.push(Patch::Close{id:n.id});}
        out.push(Patch::Commit);Ok(out)
    }
}

/// Experimental committed-header path. A trusted host chooses fixed visible slots before
/// accepting any model body. Body input has ONLY text semantics, not JSON/Markdown/actions.
/// Not a model wire protocol: host adapter, visibility revision and EGI integration are pending.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TextSlot { pub id:u32, pub kind:TextKind }
struct SlotState { kind:TextKind, units:usize, opened:bool, closed:bool }
pub struct CommittedText {
    revision:u64, slots:BTreeMap<u32,SlotState>, next:u64, terminal:bool,
}
impl CommittedText {
    /// `slots` must originate from a trusted, already-visible projection, not model text.
    /// Host must serialize state revision changes with all calls and route patches only to
    /// the owning generation. A new generation requires a new instance.
    pub fn new(revision:u64, slots:&[TextSlot])->Result<Self,GateError> {
        if slots.len()>120 {return Err(GateError::Limit);}
        let mut map=BTreeMap::new();
        for s in slots {if s.id==0 || map.insert(s.id,SlotState{kind:s.kind,units:0,opened:false,closed:false}).is_some(){return Err(GateError::Mismatch);}}
        Ok(Self{revision,slots:map,next:0,terminal:false})
    }
    fn check(&self,revision:u64,seq:u64)->Result<(),GateError> {
        if self.terminal {return Err(GateError::Terminal);}
        if revision!=self.revision {return Err(GateError::Denied);}
        if seq!=self.next || self.next==u64::MAX {return Err(GateError::Sequence);}
        Ok(())
    }
    /// On error host must cancel or explicitly retry the same sequence. No partial patch.
    /// No hidden control attributes can arrive here: text stays literal forever.
    pub fn append(&mut self,revision:u64,seq:u64,id:u32,text:&str)->Result<Vec<Patch>,GateError> {
        self.check(revision,seq)?;
        let s=self.slots.get_mut(&id).ok_or(GateError::Denied)?;
        if s.closed || text.is_empty(){return Err(GateError::Mismatch);}
        let units=s.units.saturating_add(text.encode_utf16().count());
        if units>2000{return Err(GateError::Limit);}
        let mut out=Vec::with_capacity(2);
        if !s.opened {out.push(Patch::Open{id,kind:s.kind});s.opened=true;}
        out.push(Patch::Append{id,text:text.to_owned()});s.units=units;self.next+=1;Ok(out)
    }
    pub fn close(&mut self,revision:u64,seq:u64,id:u32)->Result<Vec<Patch>,GateError> {
        self.check(revision,seq)?;
        let s=self.slots.get_mut(&id).ok_or(GateError::Denied)?;
        if s.closed || !s.opened{return Err(GateError::Mismatch);}
        s.closed=true;self.next+=1;Ok(vec![Patch::Close{id}])
    }
    pub fn finish(&mut self,revision:u64,seq:u64)->Result<Vec<Patch>,GateError> {
        self.check(revision,seq)?;
        if self.slots.values().any(|s|!s.closed){return Err(GateError::Mismatch);}
        self.terminal=true;Ok(vec![Patch::Commit])
    }
    /// Abort retracts the provisional generation; cannot make already-read prose secret again.
    pub fn cancel(&mut self)->Vec<Patch> {
        if self.terminal{return vec![];}
        self.terminal=true;self.slots.clear();vec![Patch::Abort]
    }
}
