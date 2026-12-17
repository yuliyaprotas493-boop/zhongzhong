//! Experimental application-level supervisor, not a second state/save authority.
//! Trusted host registers dependencies and authenticates recovery evidence.
//! IDs/epochs are scoped to one supervisor lifetime; durable namespaces are external.
use std::collections::{BTreeMap, BTreeSet, VecDeque};
pub type Domain = u32;
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Lease { pub domain: Domain, pub epoch: u64 }
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Operation { pub lease: Lease, pub number: u64 }
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status { Live, Faulted, Blocked }
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome { NotApplied, Committed(u64) }
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fault { Unknown, Duplicate, Limit, Stale, Dependency, Pending, Evidence, Exhausted, Compatibility, Impact, Changed }
#[derive(Debug, PartialEq, Eq)]
pub struct Impact { pub affected: Vec<Lease>, pub visited: usize, pub edges: usize }
/// All outcomes and restored revision MUST be vouched for by the sole transaction authority.
/// This struct is NOT proof of durability, authenticity or an actual restore.
pub struct RecoveryEvidence { pub previous: Lease, pub restored_revision: u64, pub outcomes: BTreeMap<u64,Outcome> }
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Fence { lease: Lease, revision: u64, next: u64 }
/// A proposal is local to the trusted supervisor that prepared it. Not a durable migration token.
pub struct ChangePlan { root: Lease, bound: usize, members: BTreeMap<Domain,Fence>, upstream: BTreeMap<Domain,Fence> }
impl ChangePlan { pub fn members(&self)->Vec<Lease>{self.members.values().map(|f|f.lease).collect()} }
/// Candidate metadata must be supplied only by a trusted staging/migration adapter.
pub struct Candidate { pub peer: crate::compat::Profile, pub required: u32, pub restored_revision: u64 }
struct Node { epoch:u64, status:Status, deps:BTreeSet<Domain>, children:BTreeSet<Domain>, next:u64, pending:BTreeSet<u64>, revision:u64 }
#[derive(Default)]
pub struct Supervisor { nodes:BTreeMap<Domain,Node> }
impl Supervisor {
    pub fn new()->Self {Self::default()}
    /// Topological registration (dependencies already exist) rules out cycles by construction.
    pub fn register(&mut self,id:Domain,deps:&[Domain],revision:u64)->Result<Lease,Fault>{
        if self.nodes.contains_key(&id){return Err(Fault::Duplicate)}
        if id==0||self.nodes.len()>=4096||deps.len()>32{return Err(Fault::Limit)}
        let parents:BTreeSet<_>=deps.iter().copied().collect();
        if parents.len()!=deps.len(){return Err(Fault::Duplicate)}
        for d in &parents {if self.nodes.get(d).ok_or(Fault::Unknown)?.status!=Status::Live{return Err(Fault::Dependency)}}
        for d in &parents {self.nodes.get_mut(d).unwrap().children.insert(id);}
        self.nodes.insert(id,Node{epoch:1,status:Status::Live,deps:parents,children:BTreeSet::new(),next:0,pending:BTreeSet::new(),revision});
        Ok(Lease{domain:id,epoch:1})
    }
    pub fn status(&self,id:Domain)->Option<Status>{self.nodes.get(&id).map(|n|n.status)}
    pub fn live(&self,l:Lease)->bool{self.nodes.get(&l.domain).is_some_and(|n|n.epoch==l.epoch&&n.status==Status::Live)}
    pub fn admit_write(&mut self,l:Lease)->Result<Operation,Fault>{
        if !self.live(l){return Err(Fault::Stale)}
        let n=self.nodes.get_mut(&l.domain).unwrap();
        if n.pending.len()>=64{return Err(Fault::Limit)}
        n.next=n.next.checked_add(1).ok_or(Fault::Exhausted)?;n.pending.insert(n.next);
        Ok(Operation{lease:l,number:n.next})
    }
    /// Only an authority-confirmed outcome is accepted. Stale callbacks cannot settle writes.
    pub fn settle(&mut self,op:Operation,outcome:Outcome)->Result<(),Fault>{
        if !self.live(op.lease){return Err(Fault::Stale)}
        let n=self.nodes.get_mut(&op.lease.domain).unwrap();
        if !n.pending.remove(&op.number){return Err(Fault::Unknown)}
        if let Outcome::Committed(r)=outcome {n.revision=n.revision.max(r)} Ok(())
    }
    /// Fault the source and its live transitive dependents only; unrelated domains untouched.
    /// Pending writes remain unresolved, never automatically replayed.
    pub fn fault(&mut self,l:Lease)->Result<Impact,Fault>{
        if !self.live(l){return Err(Fault::Stale)}
        let mut q=VecDeque::from([l.domain]);let mut seen=BTreeSet::from([l.domain]);
        let mut impact=Impact{affected:vec![],visited:0,edges:0};
        while let Some(id)=q.pop_front(){
            impact.visited+=1;let n=self.nodes.get_mut(&id).unwrap();
            if n.status!=Status::Live{continue} // its descendants are already non-live
            n.status=if id==l.domain{Status::Faulted}else{Status::Blocked};
            impact.affected.push(Lease{domain:id,epoch:n.epoch});
            for &child in &n.children {impact.edges+=1;if seen.insert(child){q.push_back(child)}}
        } Ok(impact)
    }
    fn fence(&self,id:Domain)->Result<Fence,Fault>{let n=self.nodes.get(&id).ok_or(Fault::Unknown)?;if n.status!=Status::Live{return Err(Fault::Stale)}if !n.pending.is_empty(){return Err(Fault::Pending)}Ok(Fence{lease:Lease{domain:id,epoch:n.epoch},revision:n.revision,next:n.next})}
    /// Read-only preflight. All hard dependents must participate, including currently blocked domains.
    /// An upstream boundary is fenced too; unrelated activity is not a reason to invalidate a plan.
    pub fn prepare_change(&self,root:Lease,bound:usize)->Result<ChangePlan,Fault>{
        if !self.live(root){return Err(Fault::Stale)}if bound==0||bound>4096{return Err(Fault::Limit)}
        let mut ids=BTreeSet::from([root.domain]);let mut q=VecDeque::from([root.domain]);
        while let Some(id)=q.pop_front(){for &child in &self.nodes[&id].children{if ids.insert(child){if ids.len()>bound{return Err(Fault::Impact)}q.push_back(child)}}}
        let mut members=BTreeMap::new();let mut upstream=BTreeMap::new();
        for &id in &ids{members.insert(id,self.fence(id)?);for &dep in &self.nodes[&id].deps{if !ids.contains(&dep){upstream.insert(dep,self.fence(dep)?);}}}
        Ok(ChangePlan{root,bound,members,upstream})
    }
    /// Atomic lease cutover, not a storage migration or Worker replacement. Trusted host must
    /// first drain reads/tasks and stage candidates without side effects, then fence the real authority.
    /// On rejection no active lease changes. A later rollback must use a fresh epoch, never resurrect an old one.
    pub fn commit_change(&mut self,plan:ChangePlan,candidates:&BTreeMap<Domain,Candidate>)->Result<Vec<Lease>,Fault>{
        let now=self.prepare_change(plan.root,plan.bound)?;
        if now.members!=plan.members||now.upstream!=plan.upstream{return Err(Fault::Changed)}
        if candidates.len()!=plan.members.len(){return Err(Fault::Evidence)}
        let mut next=Vec::with_capacity(plan.members.len());
        for (&id,f) in &plan.members{let c=candidates.get(&id).ok_or(Fault::Evidence)?;
            crate::compat::negotiate(c.peer,c.required).map_err(|_|Fault::Compatibility)?;
            if c.restored_revision!=f.revision{return Err(Fault::Evidence)}
            next.push(Lease{domain:id,epoch:f.lease.epoch.checked_add(1).ok_or(Fault::Exhausted)?});}
        for l in &next{self.nodes.get_mut(&l.domain).unwrap().epoch=l.epoch;}
        Ok(next)
    }
    pub fn pending(&self,l:Lease)->Result<Vec<u64>,Fault>{let n=self.nodes.get(&l.domain).ok_or(Fault::Unknown)?;if n.epoch!=l.epoch{return Err(Fault::Stale)}Ok(n.pending.iter().copied().collect())}
    /// Reopen admission only AFTER a trusted adapter verifies recovery and restores a fresh instance.
    /// Does not restore data, authenticate receipts, perform writes, or retry unknown operations.
    pub fn reopen(&mut self,e:RecoveryEvidence)->Result<Lease,Fault>{
        let n=self.nodes.get(&e.previous.domain).ok_or(Fault::Unknown)?;
        if n.epoch!=e.previous.epoch||n.status==Status::Live{return Err(Fault::Stale)}
        if n.deps.iter().any(|d|self.nodes[d].status!=Status::Live){return Err(Fault::Dependency)}
        if n.pending.len()!=e.outcomes.len()||n.pending.iter().any(|o|!e.outcomes.contains_key(o)){return Err(Fault::Pending)}
        if e.restored_revision<n.revision||e.outcomes.values().any(|o|matches!(o,Outcome::Committed(r) if *r>e.restored_revision)){return Err(Fault::Evidence)}
        let epoch=n.epoch.checked_add(1).ok_or(Fault::Exhausted)?;
        let n=self.nodes.get_mut(&e.previous.domain).unwrap();n.epoch=epoch;n.status=Status::Live;n.pending.clear();n.revision=e.restored_revision;
        Ok(Lease{domain:e.previous.domain,epoch})
    }
}
