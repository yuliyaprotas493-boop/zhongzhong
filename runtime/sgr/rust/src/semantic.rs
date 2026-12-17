//! R03 semantic candidate journal. Not a renderer, validator or authorization boundary.
//! Candidate content must remain private to the host until authorized by the final policy.
use crate::{Compiler, Error, Event, Kind, Slot};
use std::collections::{BTreeSet, HashMap};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Candidate {
    Open { id: u32, parent: Option<u32>, kind: String },
    Append { id: u32, text: String },
    Closed { id: u32 },
    Withdraw { id: u32 },
    SyntaxComplete,
    Abort,
}
#[derive(Clone, Copy)]
enum Role { Envelope, Schema, Version, Node(u32), Type(u32), Props(u32), Children(u32), Text(u32), Ignore }
struct Node {
    parent: Option<u32>, children: Vec<u32>, kind: String, text: String,
    type_closed: bool, text_seen: bool, has_children: bool, closed: bool, blocked: bool,
    emitted: Option<usize>, emitted_closed: bool, depth: usize,
}
impl Node {
    fn new(parent: Option<u32>, depth: usize) -> Self { Self { parent, children: vec![], kind: String::new(), text: String::new(), type_closed: false, text_seen: false, has_children: false, closed: false, blocked: false, emitted: None, emitted_closed: false, depth } }
}
fn text_kind(s: &str) -> bool { matches!(s,"Text"|"Title"|"Caption"|"Label"|"Quote"|"Emphasis") }
fn transparent(s: &str) -> bool { matches!(s,"Container"|"Row"|"Column"|"Grid"|"Stack"|"Flow") }

#[derive(Default)]
pub struct SemanticCompiler {
    syntax: Compiler, roles: HashMap<u32,Role>, nodes: HashMap<u32,Node>, dirty: BTreeSet<u32>,
    schema: String, schema_closed: bool, version_ok: bool, envelope_blocked: bool,
    output: Vec<Candidate>, raw: Vec<Event>, terminal: bool,
}
impl SemanticCompiler {
    pub fn new() -> Self { Self::default() }
    pub fn feed(&mut self, chunk: &str) -> Result<(),Error> {
        if self.terminal { return Err(Error::Terminal); }
        let result=self.syntax.feed(chunk); self.consume(); result
    }
    pub fn finish(&mut self) -> Result<(),Error> {
        if self.terminal { return Err(Error::Terminal); }
        let result=self.syntax.finish(); self.consume(); result
    }
    pub fn cancel(&mut self) { if !self.terminal { self.syntax.cancel(); self.consume(); } }
    pub fn drain_candidates(&mut self) -> Vec<Candidate> { std::mem::take(&mut self.output) }
    /// Optional syntax journal for a downstream full validator; drain alongside candidates.
    pub fn drain_raw(&mut self) -> Vec<Event> { std::mem::take(&mut self.raw) }
    fn mark_tree(&mut self,id:u32) {
        self.dirty.insert(id);
        if let Some(n)=self.nodes.get(&id) { let children=n.children.clone(); for child in children { self.mark_tree(child); } }
    }
    fn mark_all(&mut self) { self.dirty.extend(self.nodes.keys().copied()); }
    fn block(&mut self,id:u32) { if let Some(n)=self.nodes.get_mut(&id) { if !n.blocked {n.blocked=true; self.mark_tree(id);} } }
    fn new_node(&mut self,id:u32,parent:Option<u32>) -> Role {
        let depth=parent.and_then(|p| self.nodes.get(&p)).map_or(1,|n|n.depth+1);
        if depth>10 || self.nodes.len()>=120 { self.envelope_blocked=true;self.mark_all();return Role::Ignore; }
        self.nodes.insert(id,Node::new(parent,depth));
        if let Some(p)=parent { if let Some(n)=self.nodes.get_mut(&p) {n.children.push(id);} }
        self.dirty.insert(id); Role::Node(id)
    }
    fn begin(&mut self,id:u32,parent:Option<u32>,slot:&Slot,kind:Kind) -> Role {
        if parent.is_none() { return Role::Envelope; }
        let p=parent.and_then(|x| self.roles.get(&x).copied()).unwrap_or(Role::Ignore);
        match (p,slot) {
            (Role::Envelope,Slot::Key(k)) => match (k.as_str(),kind) {
                ("schema",Kind::String)=>Role::Schema,
                ("version",Kind::Scalar)=>Role::Version,
                ("root",Kind::Object)=>self.new_node(id,None),
                ("state",Kind::Object)=>Role::Ignore,
                _=>{self.envelope_blocked=true;self.mark_all();Role::Ignore}
            },
            (Role::Node(n),Slot::Key(k))=> match (k.as_str(),kind) {
                ("type",Kind::String)=>Role::Type(n),
                ("props",Kind::Object)=>Role::Props(n),
                ("children",Kind::Array)=>{ if let Some(node)=self.nodes.get_mut(&n){node.has_children=true;} if self.nodes.get(&n).is_some_and(|node|node.type_closed && text_kind(&node.kind)) {self.block(n);} Role::Children(n) },
                ("id",Kind::String)=>Role::Ignore,
                // Conditional, bound, repeated, derived and unknown node fields are withheld.
                _=>{self.block(n);Role::Ignore}
            },
            (Role::Children(n),Slot::Index(_)) if kind==Kind::Object=>{
                if self.nodes.get(&n).is_some_and(|node|node.type_closed && text_kind(&node.kind)) {self.block(n);}
                self.new_node(id,Some(n))
            },
            (Role::Children(n),_)=>{self.block(n);Role::Ignore},
            (Role::Props(n),Slot::Key(k)) if k=="text"=>{
                if kind==Kind::String {if let Some(node)=self.nodes.get_mut(&n){node.text_seen=true;} self.dirty.insert(n);Role::Text(n)}
                else {self.block(n);Role::Ignore}
            },
            _=>Role::Ignore,
        }
    }
    fn consume(&mut self) {
        let events=self.syntax.drain();
        // A failure invalidates previously delivered candidates and undrained candidate events.
        if events.iter().any(|e|matches!(e,Event::Abort)) {
            self.output.clear(); self.output.push(Candidate::Abort); self.raw.clear();self.raw.push(Event::Abort);
            self.nodes.clear();self.roles.clear();self.dirty.clear();self.terminal=true;return;
        }
        let mut complete=false;
        for e in &events {
            match e {
                Event::Begin{id,parent,slot,kind}=>{let role=self.begin(*id,*parent,slot,*kind);self.roles.insert(*id,role);},
                Event::Text{id,delta}=>match self.roles.get(id).copied(){
                    Some(Role::Schema)=>self.schema.push_str(delta),
                    Some(Role::Type(n))=>{if let Some(node)=self.nodes.get_mut(&n){node.kind.push_str(delta);}},
                    Some(Role::Text(n))=>{if let Some(node)=self.nodes.get_mut(&n){node.text.push_str(delta);}self.dirty.insert(n);},
                    _=>{}
                },
                Event::Scalar{id,raw}=>if matches!(self.roles.get(id),Some(Role::Version)){self.version_ok=raw.parse::<f64>().ok()==Some(1.0);self.mark_all();},
                Event::End{id}=>match self.roles.remove(id){
                    Some(Role::Schema)=>{self.schema_closed=true;self.mark_all();},
                    Some(Role::Type(n))=>{if let Some(node)=self.nodes.get_mut(&n){node.type_closed=true;if text_kind(&node.kind)&&node.has_children{node.blocked=true;}}self.mark_tree(n);},
                    Some(Role::Node(n))=>{if let Some(node)=self.nodes.get_mut(&n){node.closed=true;}self.dirty.insert(n);},
                    _=>{}
                },
                Event::Complete=>complete=true,
                Event::Abort=>unreachable!(),
            }
        }
        self.raw.extend(events);
        self.reconcile();
        if complete {self.terminal=true;self.output.push(Candidate::SyntaxComplete);}
    }
    fn eligible(&self,id:u32)->bool {
        if !self.schema_closed || self.schema!="wanshi-composition" || !self.version_ok || self.envelope_blocked {return false;}
        let Some(n)=self.nodes.get(&id) else {return false;};
        if n.blocked || !n.type_closed || !text_kind(&n.kind) || !n.text_seen || n.text.is_empty(){return false;}
        let mut parent=n.parent;
        while let Some(p)=parent {let Some(a)=self.nodes.get(&p) else {return false;};if a.blocked || !a.type_closed || !transparent(&a.kind){return false;}parent=a.parent;}
        true
    }
    fn reconcile(&mut self) {
        for id in std::mem::take(&mut self.dirty) {
            let eligible=self.eligible(id);let Some(n)=self.nodes.get_mut(&id) else {continue;};
            if !eligible { if n.emitted.take().is_some(){self.output.push(Candidate::Withdraw{id});n.emitted_closed=false;}continue; }
            let start=n.emitted.unwrap_or(0);
            if n.emitted.is_none(){self.output.push(Candidate::Open{id,parent:n.parent,kind:n.kind.clone()});}
            if n.text.len()>start {self.output.push(Candidate::Append{id,text:n.text[start..].to_owned()});}
            n.emitted=Some(n.text.len());
            if n.closed && !n.emitted_closed {self.output.push(Candidate::Closed{id});n.emitted_closed=true;}
        }
    }
}
