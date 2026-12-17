//! R06: serialized trusted-host integration of syntax, authorization and versioned state.
//! Experimental text-only public projection; not the game/save authority or a wire protocol.
//! Apply each returned Update (including Failure::update) exactly once, in call order.
//! A provisional frame may be retracted; already read text cannot be made secret.
use std::collections::BTreeMap;
use crate::authority::{CommittedText, GateError, LegacyGate, Patch, TextSlot, VisibleText};
use crate::evolution::{Cell, Delta, Fault, Field, Generation, Runtime, Value};
use crate::Event;
use crate::component::{ComponentGate,ComponentKind,Header,Binding,RichData};
use crate::evolution::Owner;
use crate::topology::{Forest,NodeId,Op,Change,TopologyError};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Frame { pub generation: Generation, pub patches: Vec<Patch> }
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Update { pub state: Delta, pub frames: Vec<Frame>, pub topology: Option<Change>, pub dirty_nodes: Vec<NodeId> }
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Reason { State(Fault), Gate(GateError), WrongMode, Utf8, Limit, Topology(TopologyError) }
impl From<Fault> for Reason { fn from(x:Fault)->Self {Self::State(x)} }
impl From<GateError> for Reason { fn from(x:GateError)->Self {Self::Gate(x)} }
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Failure { pub reason: Reason, pub update: Update }
fn empty_failure(reason: impl Into<Reason>)->Failure {Failure{reason:reason.into(),update:Update::default()}}

#[derive(Default)]
struct ByteStream { tail: Vec<u8>, total: usize }
impl ByteStream {
    // At most three bytes retained. Valid complete chunks go through without a join allocation.
    fn feed(&mut self,gate:&mut LegacyGate,bytes:&[u8])->Result<(),Reason> {
        let total=self.total.checked_add(bytes.len()).ok_or(Reason::Limit)?;
        if total>262_144 {return Err(Reason::Limit)}
        self.total=total;
        if self.tail.is_empty() {return self.decode(gate,bytes)}
        let mut joined=std::mem::take(&mut self.tail);
        joined.extend_from_slice(bytes); self.decode(gate,&joined)
    }
    fn decode(&mut self,gate:&mut LegacyGate,bytes:&[u8])->Result<(),Reason> {
        match std::str::from_utf8(bytes) {
            Ok(s)=>gate.feed(s).map_err(Into::into),
            Err(e) if e.error_len().is_none()=>{
                let prefix=std::str::from_utf8(&bytes[..e.valid_up_to()]).map_err(|_|Reason::Utf8)?;
                gate.feed(prefix)?;
                self.tail.extend_from_slice(&bytes[e.valid_up_to()..]);
                Ok(())
            },
            Err(_)=>Err(Reason::Utf8),
        }
    }
}
enum Stream { Legacy { gate:LegacyGate, bytes:ByteStream }, Text(CommittedText), Components(ComponentGate) }

/// Owns one presentation-state Runtime and all active gates. No direct mutable access
/// to state after construction. The host supplies complete, trusted dependency scopes.
/// Separate session instances need separate host routing identities.
pub struct Session { state:Runtime, streams:BTreeMap<Generation,Stream>, topology:Forest }
impl Session {
    pub fn new(mut state:Runtime)->Result<Self,Fault> {
        if state.branch_count()!=0{return Err(Fault::Denied)}
        state.seal();Ok(Self{state,streams:BTreeMap::new(),topology:Forest::default()})
    }
    pub fn get(&self,id:Field)->Option<&Cell>{self.state.get(id)}
    pub fn topology(&self)->&Forest{&self.topology}
    /// Structural edits are trusted host commands, not model payloads. Existing
    /// state ownership is unchanged. No active text generation is implicitly rebound.
    pub fn edit_topology(&mut self,expected:u64,ops:&[Op])->Result<Update,Failure>{
        let state=&self.state;
        let change=self.topology.transact(expected,ops,|f|state.get(f).is_some()).map_err(|e|empty_failure(Reason::Topology(e)))?;
        Ok(Update{topology:change,..Update::default()})
    }
    fn mark_nodes(&self,out:&mut Update){out.dirty_nodes=self.topology.affected(out.state.changed.iter().map(|(id,_)|*id));}
    pub fn active(&self)->usize{self.streams.len()}
    pub fn begin_legacy(&mut self,reads:&[Field],writes:&[Field])->Result<Generation,Fault>{
        let g=self.state.begin(reads,writes)?;
        self.streams.insert(g,Stream::Legacy{gate:LegacyGate::new(),bytes:ByteStream::default()});Ok(g)
    }
    pub fn begin_text(&mut self,reads:&[Field],writes:&[Field],slots:&[TextSlot])->Result<Generation,Reason>{
        // Gate revision is a constant internal epoch; real freshness is the scoped state check.
        let gate=CommittedText::new(0,slots)?;
        let g=self.state.begin(reads,writes)?;
        self.streams.insert(g,Stream::Text(gate));Ok(g)
    }
    pub fn begin_components(&mut self,reads:&[Field],grants:&[Field])->Result<Generation,Reason>{
        let gate=ComponentGate::new(grants)?;
        for id in grants {let c=self.state.get(*id).ok_or(Fault::Unknown)?;if c.owner!=Owner::Player||!matches!(&c.value,Value::Bool(_)){return Err(Fault::Denied.into())}}
        let g=self.state.begin(reads,&[])?;self.streams.insert(g,Stream::Components(gate));Ok(g)
    }
    /// Trusted host chooses an immutable component header. No later action or visibility metadata.
    pub fn mount(&mut self,g:Generation,seq:u64,id:u32,parent:Option<u32>,kind:ComponentKind,control:Option<(Field,String)>)->Result<Update,Failure>{
        self.mount_data(g,seq,id,parent,kind,control,None)
    }
    pub fn mount_data(&mut self,g:Generation,seq:u64,id:u32,parent:Option<u32>,kind:ComponentKind,control:Option<(Field,String)>,data:Option<RichData>)->Result<Update,Failure>{
        self.preflight(g)?;
        let binding=match control {
            None=>None,
            Some((field,label))=>match self.state.get(field){
                Some(Cell{owner:Owner::Player,version,value:Value::Bool(value)})=>Some(Binding{field,label,value:*value,version:*version}),
                _=>return Err(self.fail(g,Fault::Denied)),
            },
        };
        self.with_stream(g,|s|match s{Stream::Components(gate)=>Ok(gate.mount(seq,Header{id,parent,kind,binding,data})?),_=>Err(Reason::WrongMode)})
    }
    pub fn finish_components(&mut self,g:Generation,seq:u64)->Result<Update,Failure>{
        self.finish(g,|s|match s{Stream::Components(gate)=>Ok(gate.finish(seq)?),_=>Err(Reason::WrongMode)})
    }
    fn preflight(&mut self,g:Generation)->Result<(),Failure>{
        if !self.streams.contains_key(&g){return Err(empty_failure(Fault::Unknown))}
        if let Err(e)=self.state.check(g){return Err(self.fail(g,e))} Ok(())
    }
    fn fail(&mut self,g:Generation,reason:impl Into<Reason>)->Failure{
        Failure{reason:reason.into(),update:self.cancel(g)}
    }
    pub fn cancel(&mut self,g:Generation)->Update{
        self.state.cancel(g);
        let mut out=Update::default();
        if self.streams.remove(&g).is_some(){out.frames.push(Frame{generation:g,patches:vec![Patch::Abort]});}out
    }
    fn with_stream<F>(&mut self,g:Generation,f:F)->Result<Update,Failure>
    where F:FnOnce(&mut Stream)->Result<Vec<Patch>,Reason>{
        self.preflight(g)?;
        let result=f(self.streams.get_mut(&g).expect("preflight"));
        match result {Ok(patches)=>Ok(Self::frame(g,patches)),Err(e)=>Err(self.fail(g,e))}
    }
    fn frame(g:Generation,patches:Vec<Patch>)->Update{
        Update{state:Delta::default(),frames:if patches.is_empty(){vec![]}else{vec![Frame{generation:g,patches}]},..Update::default()}
    }
    pub fn feed(&mut self,g:Generation,bytes:&[u8])->Result<Update,Failure>{
        self.with_stream(g,|s|match s {Stream::Legacy{gate,bytes:decoder}=>{decoder.feed(gate,bytes)?;Ok(vec![])},_=>Err(Reason::WrongMode)})
    }
    pub fn append(&mut self,g:Generation,seq:u64,id:u32,text:&str)->Result<Update,Failure>{
        self.with_stream(g,|s|match s {Stream::Text(gate)=>Ok(gate.append(0,seq,id,text)?),Stream::Components(gate)=>Ok(gate.append(seq,id,text)?),_=>Err(Reason::WrongMode)})
    }
    pub fn close(&mut self,g:Generation,seq:u64,id:u32)->Result<Update,Failure>{
        self.with_stream(g,|s|match s {Stream::Text(gate)=>Ok(gate.close(0,seq,id)?),Stream::Components(gate)=>Ok(gate.close(seq,id)?),_=>Err(Reason::WrongMode)})
    }
    /// Trusted host proposal. Still private; semantic approval remains the host's duty.
    pub fn stage(&mut self,g:Generation,id:Field,value:Value)->Result<(),Failure>{
        self.preflight(g)?;
        if let Err(e)=self.state.stage(g,id,value){return Err(self.fail(g,e))} Ok(())
    }
    /// On successful state change, immediately retract only stale active generations.
    /// Scan bounded by the existing 16-branch admission limit; no whole UI traversal.
    fn revoke_stale(&mut self,out:&mut Update){
        let stale:Vec<_>=self.streams.keys().copied().filter(|g|self.state.check(*g).is_err()).collect();
        for g in stale {out.frames.extend(self.cancel(g).frames);}
    }
    pub fn player_edit(&mut self,id:Field,expected:u64,value:Value)->Result<Update,Failure>{
        let state=self.state.player_edit(id,expected,value).map_err(empty_failure)?;
        let mut out=Update{state,..Update::default()};self.revoke_stale(&mut out);self.mark_nodes(&mut out);Ok(out)
    }
    /// Final gate approval and field commit are coordinated in one serialized call.
    /// Neither Commit patch nor staged values escape when authorization fails.
    fn finish<F>(&mut self,g:Generation,f:F)->Result<Update,Failure>
    where F:FnOnce(&mut Stream)->Result<Vec<Patch>,Reason>{
        self.preflight(g)?;
        let result=f(self.streams.get_mut(&g).expect("preflight"));
        let patches=match result {Ok(p)=>p,Err(e)=>return Err(self.fail(g,e))};
        let state=match self.state.commit(g){Ok(d)=>d,Err(e)=>return Err(self.fail(g,e))};
        self.streams.remove(&g);
        let mut out=Self::frame(g,patches);out.state=state;self.revoke_stale(&mut out);self.mark_nodes(&mut out);Ok(out)
    }
    pub fn finish_legacy<F>(&mut self,g:Generation,validate:F)->Result<Update,Failure>
    where F:FnOnce(&[Event])->Option<Vec<VisibleText>>{
        self.finish(g,|s|match s {Stream::Legacy{gate,bytes}=>{
            if !bytes.tail.is_empty(){return Err(Reason::Utf8)}
            Ok(gate.finish_and_authorize(validate)?)},_=>Err(Reason::WrongMode)})
    }
    /// Caller must have approved any staged writes as well as the pre-authorized slots.
    pub fn finish_text(&mut self,g:Generation,seq:u64)->Result<Update,Failure>{
        self.finish(g,|s|match s {Stream::Text(gate)=>Ok(gate.finish(0,seq)?),_=>Err(Reason::WrongMode)})
    }
}
