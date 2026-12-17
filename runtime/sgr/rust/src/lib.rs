//! Experimental syntax-only incremental JSON journal. Never an authorization boundary.
use std::collections::HashSet;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Slot { Root, Key(String), Index(u32) }
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind { Object, Array, String, Scalar }
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    Begin { id: u32, parent: Option<u32>, slot: Slot, kind: Kind },
    Text { id: u32, delta: String },
    Scalar { id: u32, raw: String },
    End { id: u32 },
    Complete,
    Abort,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error { Syntax, Limit, Unicode, Duplicate, Incomplete, Terminal }
#[derive(Clone, Copy, PartialEq, Eq)]
enum Expect { First, Key, Colon, Value, Separator }
struct Frame { id: u32, kind: Kind, expect: Expect, keys: HashSet<String>, key: Option<String>, index: u32 }
#[derive(Clone, Copy)]
enum Escape { Plain, Slash, Hex(u16,u8), LowSlash(u16), LowU(u16), LowHex(u16,u16,u8) }
struct Quoted { id: Option<u32>, key: String, delta: String, escape: Escape, units: usize }
enum Token { Idle, Quoted(Quoted), Scalar(u32,String) }

pub struct Compiler {
    stack: Vec<Frame>, token: Token, next: u32, bytes: usize, root: bool,
    done: bool, failed: bool, sealed: bool, events: Vec<Event>,
}
impl Default for Compiler { fn default() -> Self { Self::new() } }
impl Compiler {
    pub fn new() -> Self { Self { stack: vec![], token: Token::Idle, next: 1, bytes: 0, root: false, done: false, failed: false, sealed: false, events: vec![] } }
    /// UTF-8 transport decoder must supply valid str chunks; split byte sequences belong to transport.
    pub fn feed(&mut self, chunk: &str) -> Result<(), Error> {
        if self.failed || self.sealed { return Err(Error::Terminal); }
        self.bytes = self.bytes.saturating_add(chunk.len());
        if self.bytes > 262_144 { return self.fail(Error::Limit); }
        for c in chunk.chars() { if let Err(e) = self.step(c) { return self.fail(e); } }
        self.flush_text(); Ok(())
    }
    /// Drain once per host batch; no whole-document snapshots.
    pub fn drain(&mut self) -> Vec<Event> { std::mem::take(&mut self.events) }
    pub fn finish(&mut self) -> Result<(), Error> {
        if self.failed || self.sealed { return Err(Error::Terminal); }
        if !self.done || !matches!(&self.token,Token::Idle) { return self.fail(Error::Incomplete); }
        self.sealed = true; self.events.push(Event::Complete); Ok(())
    }
    pub fn cancel(&mut self) { if !self.failed && !self.sealed { let _ = self.fail::<()>(Error::Incomplete); } }
    fn fail<T>(&mut self, e: Error) -> Result<T,Error> { self.failed = true; self.events.clear(); self.events.push(Event::Abort); self.stack.clear(); self.token = Token::Idle; Err(e) }
    fn flush_text(&mut self) {
        if let Token::Quoted(q) = &mut self.token { if let Some(id) = q.id { if !q.delta.is_empty() { self.events.push(Event::Text{id,delta:std::mem::take(&mut q.delta)}); } } }
    }
    fn begin(&mut self, kind: Kind) -> Result<u32,Error> {
        if self.next > 16_384 { return Err(Error::Limit); }
        let (parent,slot) = if let Some(f) = self.stack.last_mut() {
            let slot = match f.kind {
                Kind::Object if f.expect == Expect::Value => Slot::Key(f.key.take().ok_or(Error::Syntax)?),
                Kind::Array if matches!(f.expect,Expect::First|Expect::Value) => { let i=f.index; f.index+=1; Slot::Index(i) },
                _ => return Err(Error::Syntax),
            }; f.expect=Expect::Separator; (Some(f.id),slot)
        } else { if self.root || kind != Kind::Object { return Err(Error::Syntax); } self.root=true; (None,Slot::Root) };
        let id=self.next; self.next+=1; self.events.push(Event::Begin{id,parent,slot,kind}); Ok(id)
    }
    fn step(&mut self,c:char) -> Result<(),Error> {
        match std::mem::replace(&mut self.token,Token::Idle) {
            Token::Quoted(mut q) => {
                if matches!(q.escape,Escape::Plain) && c=='"' {
                    if let Some(id)=q.id { if !q.delta.is_empty() { self.events.push(Event::Text{id,delta:q.delta}); } self.events.push(Event::End{id}); }
                    else { let f=self.stack.last_mut().ok_or(Error::Syntax)?; if matches!(q.key.as_str(),"__proto__"|"constructor"|"prototype") || !f.keys.insert(q.key.clone()) { return Err(Error::Duplicate); } f.key=Some(q.key); f.expect=Expect::Colon; }
                } else { if let Some(ch)=decode(&mut q.escape,c)? { q.units+=ch.len_utf16(); if q.units>2000 {return Err(Error::Limit);} if q.id.is_some() {q.delta.push(ch);} else {q.key.push(ch);} } self.token=Token::Quoted(q); }
                return Ok(());
            }
            Token::Scalar(id,mut raw) => {
                if matches!(c,' '| '\t'|'\r'|'\n'|','|'}'|']') { if !valid_scalar(&raw) {return Err(Error::Syntax);} self.events.push(Event::Scalar{id,raw}); self.events.push(Event::End{id}); }
                else { if raw.len()>=128 || !c.is_ascii() {return Err(Error::Limit);} raw.push(c); self.token=Token::Scalar(id,raw); return Ok(()); }
            }
            Token::Idle => {}
        }
        if matches!(c,' '| '\t'|'\r'|'\n') { return Ok(()); }
        if self.done { return Err(Error::Syntax); }
        match c {
            '{'|'[' => { if self.stack.len()>=64 {return Err(Error::Limit);} let kind=if c=='{' {Kind::Object}else{Kind::Array}; let id=self.begin(kind)?; self.stack.push(Frame{id,kind,expect:Expect::First,keys:HashSet::new(),key:None,index:0}); }
            '}'|']' => { let f=self.stack.pop().ok_or(Error::Syntax)?; if (c=='}')!=(f.kind==Kind::Object) || !matches!(f.expect,Expect::First|Expect::Separator) {return Err(Error::Syntax);} self.events.push(Event::End{id:f.id}); self.done=self.stack.is_empty(); }
            ':' => {let f=self.stack.last_mut().ok_or(Error::Syntax)?; if f.expect!=Expect::Colon {return Err(Error::Syntax);} f.expect=Expect::Value;}
            ',' => {let f=self.stack.last_mut().ok_or(Error::Syntax)?; if f.expect!=Expect::Separator {return Err(Error::Syntax);} f.expect=if f.kind==Kind::Object {Expect::Key}else{Expect::Value};}
            '"' => {let key=self.stack.last().is_some_and(|f| f.kind==Kind::Object && matches!(f.expect,Expect::First|Expect::Key)); let id=if key {None}else{Some(self.begin(Kind::String)?)}; self.token=Token::Quoted(Quoted{id,key:String::new(),delta:String::new(),escape:Escape::Plain,units:0});}
            '-'|'0'..='9'|'t'|'f'|'n' => {let id=self.begin(Kind::Scalar)?;self.token=Token::Scalar(id,c.to_string());}
            _ => return Err(Error::Syntax),
        } Ok(())
    }
}
fn decode(state:&mut Escape,c:char)->Result<Option<char>,Error> {
    use Escape::*;
    let mut out=None;
    *state=match *state {
        Plain => match c {'\\'=>Slash, '\u{0}'..='\u{1f}'=>return Err(Error::Syntax), _=>{out=Some(c);Plain}},
        Slash => match c {'u'=>Hex(0,0), '"'|'\\'|'/'=>{out=Some(c);Plain}, 'b'|'f'|'n'|'r'|'t'=>{out=Some(match c {'b'=>'\u{8}','f'=>'\u{c}','n'=>'\n','r'=>'\r',_=>'\t'});Plain}, _=>return Err(Error::Syntax)},
        Hex(v,n)=>{let v=(v<<4)|c.to_digit(16).ok_or(Error::Unicode)? as u16; if n<3 {Hex(v,n+1)}else if (0xd800..=0xdbff).contains(&v){LowSlash(v)}else{out=Some(char::from_u32(v as u32).ok_or(Error::Unicode)?);Plain}},
        LowSlash(h)=>{if c!='\\'{return Err(Error::Unicode);}LowU(h)},
        LowU(h)=>{if c!='u'{return Err(Error::Unicode);}LowHex(h,0,0)},
        LowHex(h,v,n)=>{let v=(v<<4)|c.to_digit(16).ok_or(Error::Unicode)? as u16;if n<3{LowHex(h,v,n+1)}else{if !(0xdc00..=0xdfff).contains(&v){return Err(Error::Unicode);}out=Some(char::from_u32(0x10000+(((h as u32)-0xd800)<<10)+(v as u32-0xdc00)).ok_or(Error::Unicode)?);Plain}},
    }; Ok(out)
}
fn valid_scalar(s:&str)->bool {
    if matches!(s,"true"|"false"|"null"){return true;}
    let b=s.as_bytes();let mut i=0;
    if b.get(i)==Some(&b'-'){i+=1;}
    match b.get(i){Some(b'0')=>i+=1,Some(b'1'..=b'9')=>{i+=1;while b.get(i).is_some_and(u8::is_ascii_digit){i+=1;}},_=>return false}
    if b.get(i)==Some(&b'.'){i+=1;let a=i;while b.get(i).is_some_and(u8::is_ascii_digit){i+=1;}if i==a{return false;}}
    if matches!(b.get(i),Some(b'e'|b'E')){i+=1;if matches!(b.get(i),Some(b'+'|b'-')){i+=1;}let a=i;while b.get(i).is_some_and(u8::is_ascii_digit){i+=1;}if i==a{return false;}}
    i==b.len()
}

pub mod semantic;
pub mod authority;

pub mod evolution;
pub mod session;

pub mod delivery;

pub mod schedule;

pub mod topology;

pub mod component;
#[cfg(feature="wire")] pub mod wire;

pub mod record;

pub mod history;

pub mod compat;

pub mod supervision;
