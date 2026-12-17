//! R07: bounded, ordered delivery of authorized R06 updates. In-memory only.
//! No network serialization, persistence or untrusted peer authentication here.
use std::collections::VecDeque;
use crate::authority::{Patch, TextSlot, VisibleText};
use crate::evolution::{Cell, Fault, Field, Generation, Value};
use crate::session::{Failure, Reason, Session, Update};
use crate::Event;
use crate::component::{ComponentKind,RichData};
use crate::topology::{Forest,Op};

// Logical retained size, not exact allocator RSS or encoded byte length.
const SMALL: usize = 32 * 1024;
const STRUCTURE:usize=64*1024;
// R06: <=256 changed cells of <=8192 bytes, <=120 text slots, <=262144 legacy
// input bytes, <=16 active branches, <=256 dirty views. Includes record overhead.
const LARGE: usize = 3 * 1024 * 1024;
const CONTROL_RESERVE: usize = 64 * 1024;
const CONTROL_SLOTS: usize = 8;
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Stamp { pub epoch: u64, pub seq: u64 }
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DeliveryError { Config, Pressure, Exhausted, Epoch, Gap, Expired, Ahead, Budget }
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CommandError { Delivery(DeliveryError), Session(Reason) }
impl From<DeliveryError> for CommandError {fn from(e:DeliveryError)->Self{Self::Delivery(e)}}
#[derive(Debug, PartialEq, Eq)]
pub struct Packet { stamp: Stamp, update: Update, weight: usize }
impl Packet {
    pub fn stamp(&self)->Stamp {self.stamp}
    pub fn update(&self)->&Update {&self.update}
    pub fn weight(&self)->usize {self.weight}
}
fn weight(u:&Update)->usize {
    64 + u.dirty_nodes.len()*8 + u.topology.as_ref().map_or(0,|c|64+c.ops.iter().map(|op|128+match op{Op::Insert{fields,..}=>fields.len()*4,_=>0}).sum::<usize>()) + u.state.dirty_views.len()*8 + u.state.changed.iter().map(|(_,c)|64+match &c.value{Value::Text(t)=>t.len(),_=>8}).sum::<usize>() +
    u.frames.iter().map(|f|64+f.patches.iter().map(|p|64+match p{Patch::Append{text,..}=>text.len(),Patch::Mount(h)=>128+h.binding.as_ref().map_or(0,|b|b.label.len())+h.data.as_ref().map_or(0,|d|64+d.text_bytes()),_=>0}).sum::<usize>()).sum::<usize>()
}
struct Journal { epoch:u64, ack:u64, last:u64, bytes:usize, max_bytes:usize, max_packets:usize, entries:VecDeque<Packet> }
impl Journal {
    fn new(epoch:u64,max_bytes:usize,max_packets:usize)->Result<Self,DeliveryError>{
        if epoch==0 || !(LARGE+CONTROL_RESERVE..=64*1024*1024).contains(&max_bytes) || !(CONTROL_SLOTS+1..=8192).contains(&max_packets){return Err(DeliveryError::Config)}
        Ok(Self{epoch,ack:0,last:0,bytes:0,max_bytes,max_packets,entries:VecDeque::new()})
    }
    // Reserve before executing any operation that could produce an update. Never evict
    // unacknowledged packets, even under pressure. Reserve some room for player edits/cancel.
    fn admit(&self,limit:usize,control:bool)->Result<(),DeliveryError>{
        if self.last==u64::MAX{return Err(DeliveryError::Exhausted)}
        let bytes=self.max_bytes-if control{0}else{CONTROL_RESERVE};
        let packets=self.max_packets-if control{0}else{CONTROL_SLOTS};
        if self.entries.len()>=packets || limit>bytes-self.bytes.min(bytes){return Err(DeliveryError::Pressure)}
        Ok(())
    }
    fn publish(&mut self,u:Update,limit:usize){
        if u==Update::default(){return}
        let w=weight(&u);
        // An internal invariant, tied to R06 limits. Changes to those limits MUST update
        // reservation bounds and tests. Panic is fail-stop; do not continue this session.
        assert!(w<=limit && self.bytes+w<=self.max_bytes && self.entries.len()<self.max_packets,"delivery reservation violated");
        self.last+=1;self.bytes+=w;
        self.entries.push_back(Packet{stamp:Stamp{epoch:self.epoch,seq:self.last},update:u,weight:w});
    }
    fn check_epoch(&self,s:Stamp)->Result<(),DeliveryError>{if s.epoch!=self.epoch{Err(DeliveryError::Epoch)}else{Ok(())}}
    fn acknowledge(&mut self,s:Stamp)->Result<(),DeliveryError>{
        self.check_epoch(s)?;if s.seq>self.last{return Err(DeliveryError::Ahead)}
        if s.seq<=self.ack{return Ok(())}
        while self.entries.front().is_some_and(|p|p.stamp.seq<=s.seq){self.bytes-=self.entries.pop_front().unwrap().weight;}
        self.ack=s.seq;Ok(())
    }
    fn replay(&self,after:Stamp,max_bytes:usize,max_packets:usize)->Result<Vec<&Packet>,DeliveryError>{
        self.check_epoch(after)?;if after.seq<self.ack{return Err(DeliveryError::Expired)}
        if after.seq>self.last{return Err(DeliveryError::Ahead)}
        if max_packets==0 || max_bytes==0{return Err(DeliveryError::Budget)}
        let mut out=Vec::new();let mut bytes=0;
        // Sequence-contiguous queue: jump directly to the first missing record.
        for p in self.entries.iter().skip((after.seq-self.ack) as usize){
            if out.len()==max_packets || p.weight>max_bytes-bytes{if out.is_empty(){return Err(DeliveryError::Budget)}break}
            bytes+=p.weight;out.push(p);
        }Ok(out)
    }
}
/// Trusted single-thread host wrapper. The R06 Session is private: public mutations are
/// either rejected BEFORE execution or have their nonempty Update journaled before return.
/// Input requests are NOT deduplicated; retry only Delivery(Pressure), not Session errors.
/// ACK must represent an atomically applied prefix at the receiver, not receipt of bytes.
/// Epoch must be unique across incarnations and bound to the authenticated host channel.
pub struct ReliableSession { session:Session, journal:Journal }
impl ReliableSession {
    pub fn new(session:Session,epoch:u64,max_bytes:usize,max_packets:usize)->Result<Self,DeliveryError>{
        if session.active()!=0{return Err(DeliveryError::Config)}
        Ok(Self{session,journal:Journal::new(epoch,max_bytes,max_packets)?})
    }
    pub fn origin(&self)->Stamp{Stamp{epoch:self.journal.epoch,seq:0}}
    pub fn latest(&self)->Stamp{Stamp{epoch:self.journal.epoch,seq:self.journal.last}}
    pub fn retained(&self)->(usize,usize){(self.journal.entries.len(),self.journal.bytes)}
    pub fn get(&self,id:Field)->Option<&Cell>{self.session.get(id)}
    pub fn topology(&self)->&Forest{self.session.topology()}
    pub fn edit_topology(&mut self,expected:u64,ops:&[Op])->Result<Stamp,CommandError>{self.execute(STRUCTURE,false,|s|s.edit_topology(expected,ops))}
    pub fn active(&self)->usize{self.session.active()}
    pub fn ack(&mut self,s:Stamp)->Result<(),DeliveryError>{self.journal.acknowledge(s)}
    pub fn replay(&self,after:Stamp,bytes:usize,packets:usize)->Result<Vec<&Packet>,DeliveryError>{self.journal.replay(after,bytes,packets)}
    pub fn begin_legacy(&mut self,reads:&[Field],writes:&[Field])->Result<Generation,Fault>{self.session.begin_legacy(reads,writes)}
    pub fn begin_text(&mut self,reads:&[Field],writes:&[Field],slots:&[TextSlot])->Result<Generation,Reason>{self.session.begin_text(reads,writes,slots)}
    pub fn begin_components(&mut self,reads:&[Field],grants:&[Field])->Result<Generation,Reason>{self.session.begin_components(reads,grants)}
    pub fn mount(&mut self,g:Generation,seq:u64,id:u32,parent:Option<u32>,kind:ComponentKind,control:Option<(Field,String)>)->Result<Stamp,CommandError>{self.execute(SMALL,false,|s|s.mount(g,seq,id,parent,kind,control))}
    pub fn mount_data(&mut self,g:Generation,seq:u64,id:u32,parent:Option<u32>,kind:ComponentKind,data:RichData)->Result<Stamp,CommandError>{self.execute(SMALL,false,|s|s.mount_data(g,seq,id,parent,kind,None,Some(data)))}
    pub fn finish_components(&mut self,g:Generation,seq:u64)->Result<Stamp,CommandError>{self.execute(LARGE,false,|s|s.finish_components(g,seq))}
    fn execute<F>(&mut self,limit:usize,control:bool,f:F)->Result<Stamp,CommandError> where F:FnOnce(&mut Session)->Result<Update,Failure>{
        self.journal.admit(limit,control)?;
        match f(&mut self.session){
            Ok(u)=>{self.journal.publish(u,limit);Ok(self.latest())},
            Err(e)=>{self.journal.publish(e.update,limit);Err(CommandError::Session(e.reason))},
        }
    }
    pub fn feed(&mut self,g:Generation,b:&[u8])->Result<Stamp,CommandError>{self.execute(SMALL,false,|s|s.feed(g,b))}
    pub fn append(&mut self,g:Generation,seq:u64,id:u32,text:&str)->Result<Stamp,CommandError>{self.execute(SMALL,false,|s|s.append(g,seq,id,text))}
    pub fn close(&mut self,g:Generation,seq:u64,id:u32)->Result<Stamp,CommandError>{self.execute(SMALL,false,|s|s.close(g,seq,id))}
    pub fn stage(&mut self,g:Generation,id:Field,v:Value)->Result<Stamp,CommandError>{self.execute(SMALL,false,|s|s.stage(g,id,v).map(|_|Update::default()))}
    pub fn cancel(&mut self,g:Generation)->Result<Stamp,CommandError>{self.execute(SMALL,true,|s|Ok(s.cancel(g)))}
    pub fn player_edit(&mut self,id:Field,version:u64,v:Value)->Result<Stamp,CommandError>{self.execute(SMALL,true,|s|s.player_edit(id,version,v))}
    pub fn finish_text(&mut self,g:Generation,seq:u64)->Result<Stamp,CommandError>{self.execute(LARGE,false,|s|s.finish_text(g,seq))}
    pub fn finish_legacy<F>(&mut self,g:Generation,validate:F)->Result<Stamp,CommandError> where F:FnOnce(&[Event])->Option<Vec<VisibleText>>{self.execute(LARGE,false,|s|s.finish_legacy(g,validate))}
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Receive { Applied, Duplicate, Rejected }
/// Cursor for one receiver. Caller must make apply atomic (or leave projection unchanged
/// on false), and preserve projection and cursor together when reconnecting. No callback
/// on duplicates or gaps. Creating a fresh cursor does not reconstruct lost UI state.
pub struct Receiver { cursor:Stamp }
impl Receiver {
    pub fn new(cursor:Stamp)->Self{Self{cursor}}
    pub fn cursor(&self)->Stamp{self.cursor}
    pub fn receive<F>(&mut self,p:&Packet,apply:F)->Result<Receive,DeliveryError> where F:FnOnce(&Update)->bool{
        let s=p.stamp();if s.epoch!=self.cursor.epoch{return Err(DeliveryError::Epoch)}
        if s.seq<=self.cursor.seq{return Ok(Receive::Duplicate)}
        if self.cursor.seq.checked_add(1)!=Some(s.seq){return Err(DeliveryError::Gap)}
        if !apply(p.update()){return Ok(Receive::Rejected)}
        self.cursor=s;Ok(Receive::Applied)
    }
}
