//! R08: bounded cooperative work and ordered delivery budgeting.
//! Host owns actual tasks, clocks and viewport hints. No reordering of authoritative
//! mutations or journal packets. Work units are estimates, not wall-time guarantees.
use std::collections::{HashSet, VecDeque};
use crate::delivery::{DeliveryError, Packet, ReliableSession, Stamp};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Lane { Control, Visible, Background }
impl Lane { fn index(self)->usize {match self {Self::Control=>0,Self::Visible=>1,Self::Background=>2}} }
// At most four control, two visible and one background grants per cycle while all
// lanes are nonempty. Empty lanes are skipped without burning frame capacity.
const CYCLE:[usize;7]=[0,1,0,2,0,1,0];
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScheduleError { Config, Full, Duplicate, Unknown, Busy, FrameOpen, NoFrame, Token, Exhausted }
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Job { id:u64, lane:Lane, slice:u32 }
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Grant { pub id:u64, pub lane:Lane, pub units:u32, pub token:u64 }
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome { Yield, Finished, Failed }
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Feedback { pub elapsed_us:u32, pub input_pending:bool }
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Config { pub capacity:usize, pub control_reserve:usize, pub min_units:u32, pub max_units:u32, pub max_grants:u32, pub target_us:u32 }
impl Default for Config {fn default()->Self{Self{capacity:256,control_reserve:16,min_units:32,max_units:1024,max_grants:32,target_us:4000}}}
struct Frame { left:u32, grants:u32 }
/// Single-thread cooperative scheduler for independent, resumable host work only.
/// A grant is charged at dispatch, even when it yields early. No hidden retries.
/// Caller must complete each grant before asking for another or ending the frame.
pub struct Scheduler {
    config:Config, queues:[VecDeque<Job>;3], ids:HashSet<u64>, next_lane:usize,
    token:u64, active:Option<(Job,Grant)>, frame:Option<Frame>, budget:u32,
}
impl Scheduler {
    pub fn new(config:Config)->Result<Self,ScheduleError>{
        if config.capacity==0 || config.capacity>4096 || config.control_reserve==0 || config.control_reserve>=config.capacity || config.min_units==0 || config.max_units<config.min_units || config.max_units>1_048_576 || config.max_grants==0 || config.max_grants>4096 || config.target_us==0 {return Err(ScheduleError::Config)}
        Ok(Self{config,queues:std::array::from_fn(|_|VecDeque::new()),ids:HashSet::new(),next_lane:0,token:0,active:None,frame:None,budget:config.min_units})
    }
    pub fn len(&self)->usize{self.ids.len()}
    pub fn is_empty(&self)->bool{self.ids.is_empty()}
    pub fn budget(&self)->u32{self.budget}
    pub fn enqueue(&mut self,id:u64,lane:Lane,slice:u32)->Result<(),ScheduleError>{
        if slice==0 || slice>self.config.max_units{return Err(ScheduleError::Config)}
        if self.ids.contains(&id){return Err(ScheduleError::Duplicate)}
        let cap=self.config.capacity-if lane==Lane::Control{0}else{self.config.control_reserve};
        if self.len()>=cap{return Err(ScheduleError::Full)}
        self.ids.insert(id);self.queues[lane.index()].push_back(Job{id,lane,slice});Ok(())
    }
    pub fn cancel(&mut self,id:u64)->Result<(),ScheduleError>{
        if self.active.is_some_and(|(j,_)|j.id==id){return Err(ScheduleError::Busy)}
        for q in &mut self.queues {if let Some(i)=q.iter().position(|j|j.id==id){q.remove(i);self.ids.remove(&id);return Ok(())}}
        Err(ScheduleError::Unknown)
    }
    /// Trusted host visibility/focus hint. Control authority cannot be acquired by
    /// a normal task through a priority change. No in-flight migration.
    pub fn set_visible(&mut self,id:u64,visible:bool)->Result<(),ScheduleError>{
        if self.active.is_some_and(|(j,_)|j.id==id){return Err(ScheduleError::Busy)}
        if self.queues[0].iter().any(|j|j.id==id){return Err(ScheduleError::Config)}
        let target=if visible{Lane::Visible}else{Lane::Background};
        if self.queues[target.index()].iter().any(|j|j.id==id){return Ok(())}
        let source=if visible{2}else{1};
        let pos=self.queues[source].iter().position(|j|j.id==id).ok_or(ScheduleError::Unknown)?;
        let mut j=self.queues[source].remove(pos).expect("position");j.lane=target;self.queues[target.index()].push_back(j);Ok(())
    }
    pub fn begin_frame(&mut self)->Result<u32,ScheduleError>{
        if self.frame.is_some(){return Err(ScheduleError::FrameOpen)}
        self.frame=Some(Frame{left:self.budget,grants:self.config.max_grants});Ok(self.budget)
    }
    pub fn next(&mut self)->Result<Option<Grant>,ScheduleError>{
        if self.active.is_some(){return Err(ScheduleError::Busy)}
        let f=self.frame.as_mut().ok_or(ScheduleError::NoFrame)?;
        if f.left==0 || f.grants==0{return Ok(None)}
        for _ in 0..CYCLE.len(){
            let lane=CYCLE[self.next_lane];self.next_lane=(self.next_lane+1)%CYCLE.len();
            if self.queues[lane].is_empty(){continue}
            let token=self.token.checked_add(1).ok_or(ScheduleError::Exhausted)?;
            let job=self.queues[lane].pop_front().expect("nonempty");
            let units=f.left.min(job.slice);let g=Grant{id:job.id,lane:job.lane,units,token};
            f.left-=units;f.grants-=1;self.token=token;self.active=Some((job,g));return Ok(Some(g))
        }
        Ok(None)
    }
    pub fn complete(&mut self,token:u64,outcome:Outcome)->Result<(),ScheduleError>{
        let (job,grant)=self.active.ok_or(ScheduleError::Token)?;
        if token!=grant.token{return Err(ScheduleError::Token)}
        self.active=None;
        match outcome {Outcome::Yield=>self.queues[job.lane.index()].push_back(job),_=>{self.ids.remove(&job.id);}}
        Ok(())
    }
    /// AIMD: pressure halves next-frame budget; spare time adds 1/8 (at least one).
    /// Do not increase on idle frames: idle is not proof of spare compute capacity.
    pub fn end_frame(&mut self,feedback:Feedback)->Result<u32,ScheduleError>{
        if self.active.is_some(){return Err(ScheduleError::Busy)}
        let frame=self.frame.take().ok_or(ScheduleError::NoFrame)?;
        if feedback.input_pending || feedback.elapsed_us>self.config.target_us {
            self.budget=(self.budget/2).max(self.config.min_units);
        }else if frame.left==0 && feedback.elapsed_us<=self.config.target_us/2 {
            self.budget=self.budget.saturating_add((self.budget/8).max(1)).min(self.config.max_units);
        }
        Ok(self.budget)
    }
}

/// Ordered batch controller. Soft budget may shrink; a head packet is atomic and
/// may exceed soft budget, but never hard budget. No skipping or implicit ACK.
pub struct BatchPolicy { soft:usize, min:usize, hard:usize, packets:usize, target_us:u32 }
impl BatchPolicy {
    pub fn new(min:usize,hard:usize,packets:usize,target_us:u32)->Result<Self,ScheduleError>{
        if min==0 || hard<min || hard>64*1024*1024 || packets==0 || packets>8192 || target_us==0{return Err(ScheduleError::Config)}
        Ok(Self{soft:min,min,hard,packets,target_us})
    }
    pub fn budget(&self)->usize{self.soft}
    pub fn plan<'a>(&self,session:&'a ReliableSession,after:Stamp)->Result<Vec<&'a Packet>,DeliveryError>{
        match session.replay(after,self.soft,self.packets){
            Err(DeliveryError::Budget) if self.soft<self.hard=>session.replay(after,self.hard,1),
            other=>other,
        }
    }
    /// Host reports measured processing time and whether a full soft-budget batch
    /// was useful. Backlog/visibility do not change packet ordering.
    pub fn observe(&mut self,feedback:Feedback,saturated:bool){
        if feedback.input_pending || feedback.elapsed_us>self.target_us{self.soft=(self.soft/2).max(self.min)}
        else if saturated && feedback.elapsed_us<=self.target_us/2{self.soft=self.soft.saturating_add((self.soft/8).max(1)).min(self.hard)}
    }
}
