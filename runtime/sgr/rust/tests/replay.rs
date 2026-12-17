use sgr_stream::{Compiler,Event,Error,Slot,Kind};
use std::collections::BTreeMap;
fn replay(s:&str, size:usize)->Result<(Vec<Event>,usize),Error>{
    let mut c=Compiler::new();let mut all=vec![];let mut buf=String::new();let mut count=0;
    for ch in s.chars(){buf.push(ch);count+=1;if count==size {c.feed(&buf)?;all.extend(c.drain());buf.clear();count=0;}}
    if !buf.is_empty(){c.feed(&buf)?;all.extend(c.drain());}c.finish()?;all.extend(c.drain());
    let n=all.len();Ok((normalize(all),n))
}
fn normalize(events:Vec<Event>)->Vec<Event>{
    let mut out=vec![];
    for e in events { match e { Event::Text{id,delta} => {if let Some(Event::Text{id:prev,delta:txt})=out.last_mut(){if *prev==id {txt.push_str(&delta);continue;}}out.push(Event::Text{id,delta});}, _=>out.push(e) } } out
}
#[test]fn real_replay(){for s in [include_str!("fixtures/00.json"),include_str!("fixtures/01.json"),include_str!("fixtures/02.json")]{let (baseline,_)=replay(s,usize::MAX).unwrap();for size in [1,2,3,7,16,64,256,1024]{assert_eq!(replay(s,size).unwrap().0,baseline);}}}
#[test]fn before_close(){let mut c=Compiler::new();c.feed(r#"{"root":{"type":"Text","props":{"text":"长夜"#).unwrap();let a=c.drain();assert!(a.iter().any(|e|matches!(e,Event::Text{delta,..} if delta=="长夜")));assert!(!a.contains(&Event::Complete));c.feed(r#"过去"}}}"#).unwrap();c.finish().unwrap();assert!(c.drain().contains(&Event::Complete));}
#[test]fn unicode(){let s=r#"{"x":"甲\uD83D\uDE00\n乙\\\""}"#;let (e,_)=replay(s,1).unwrap();let text:String=e.iter().filter_map(|e|if let Event::Text{delta,..}=e{Some(delta.as_str())}else{None}).collect();assert_eq!(text,"甲😀\n乙\\\"");assert_eq!(e,replay(s,999).unwrap().0);}
#[test]fn invalid(){for s in [r#"{"x":1,"x":2}"#,r#"{"x":1,"\u0078":2}"#,r#"{"__proto__":{}}"#,r#"{"x":01}"#,r#"{"x":1e}"#,r#"{"x":true,}"#,r#"{"x":[1,]}"#,r#"{"x":"\uD800"}"#,r#"{"x":null}x"#,r#"{"x":false"#,r#"{"x":"\q"}"#]{assert!(replay(s,1).is_err(),"accepted {s}");}}
#[test]fn abort_after_visible(){let mut c=Compiler::new();c.feed(r#"{"x":"hello"#).unwrap();assert!(!c.drain().is_empty());assert!(c.feed(r#"\q"#).is_err());assert_eq!(c.drain(),vec![Event::Abort]);assert_eq!(c.finish(),Err(Error::Terminal));}
#[test]fn complete_is_explicit(){let mut c=Compiler::new();c.feed("{}").unwrap();assert!(!c.drain().contains(&Event::Complete));c.finish().unwrap();assert_eq!(c.drain(),vec![Event::Complete]);assert_eq!(c.feed(" "),Err(Error::Terminal));}
#[test]fn cancel_and_limits(){let mut c=Compiler::new();c.feed("{").unwrap();c.cancel();assert_eq!(c.drain(),vec![Event::Abort]);let mut c=Compiler::new();assert_eq!(c.feed(&format!("{{\"x\":\"{}", "a".repeat(2001))),Err(Error::Limit));let mut c=Compiler::new();assert_eq!(c.feed(&format!("{{\"x\":{}", "[".repeat(65))),Err(Error::Limit));}
#[test]fn stable_slots(){let (events,_)=replay(r#"{"a.b":[{"x":1}],"a":{"b":2}}"#,1).unwrap();let mut ids=BTreeMap::new();for e in events{if let Event::Begin{id,parent,slot,kind}=e{assert!(ids.insert(id,(parent,slot,kind)).is_none());if let Some(p)=parent{assert!(ids.contains_key(&p));}}}assert_eq!(ids[&1],(None,Slot::Root,Kind::Object));assert_eq!(ids[&2],(Some(1),Slot::Key("a.b".into()),Kind::Array));}
