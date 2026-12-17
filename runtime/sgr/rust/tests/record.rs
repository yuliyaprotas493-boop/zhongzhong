use sgr_stream::{record::execute_record,authority::Patch,component::{ComponentKind,RichData},delivery::ReliableSession,evolution::Runtime,session::Session};
fn runtime()->ReliableSession{ReliableSession::new(Session::new(Runtime::new()).unwrap(),1,8*1024*1024,256).unwrap()}
#[test]fn complete_structured_fixture_uses_native_entry(){
 let mut s=runtime();let g=s.begin_components(&[],&[]).unwrap();let text=include_str!("../fixtures/structured.jsonl");let mut count=0;
 for line in text.lines(){execute_record(&mut s,g,line).unwrap().unwrap();count+=1;}
 assert_eq!(s.active(),1);s.finish_components(g,count).unwrap();assert_eq!(s.active(),0);
 let packets=s.replay(s.origin(),1024*1024,256).unwrap();assert_eq!(packets.len(),count as usize+1);
 assert!(packets.iter().any(|p|matches!(&p.update().frames[0].patches[0],Patch::Mount(h) if h.kind==ComponentKind::Bar && matches!(&h.data,Some(RichData::Bar{value:8,max:10,..})))));
 assert!(matches!(packets.last().unwrap().update().frames[0].patches.as_slice(),[Patch::Commit]));
}
#[test]fn parser_rejects_unknown_or_duplicate_keys_and_model_authority(){
 for record in [r#"{"op":"mount","seq":"0","id":1,"parent":0,"kind":"Toggle"}"#,r#"{"op":"mount","seq":"0","id":1,"parent":0,"kind":"Stat","label":"a","value":1,"unit":"x","when":false}"#,r#"{"op":"mount","seq":"0","id":1,"id":2,"parent":0,"kind":"Text"}"#,r#"{"op":"mount","seq":"0","id":1,"parent":0,"kind":"Stat","label":"a","value":1.5,"unit":"x"}"#,r#"{"op":"mount","seq":"00","id":1,"parent":0,"kind":"Text"}"#]{
  let mut s=runtime();let g=s.begin_components(&[],&[]).unwrap();assert!(execute_record(&mut s,g,record).is_err(),"{record}");assert_eq!(s.latest(),s.origin());
 }
}
#[test]fn wrong_parent_and_out_of_range_fail_closed(){
 for record in [r#"{"op":"mount","seq":"1","id":2,"parent":1,"kind":"Bar","label":"a","value":1,"max":10}"#,r#"{"op":"mount","seq":"1","id":2,"parent":1,"kind":"Range","label":"a","value":11,"min":0,"max":10}"#]{
  let mut s=runtime();let g=s.begin_components(&[],&[]).unwrap();execute_record(&mut s,g,r#"{"op":"mount","seq":"0","id":1,"parent":0,"kind":"Column"}"#).unwrap().unwrap();let before=s.latest();assert!(execute_record(&mut s,g,record).unwrap().is_err());assert_eq!(s.active(),0);assert!(matches!(s.replay(before,1024*1024,256).unwrap()[0].update().frames[0].patches.as_slice(),[Patch::Abort]));
 }
}
#[test]fn sealed_rich_leaf_cannot_receive_text(){let mut s=runtime();let g=s.begin_components(&[],&[]).unwrap();execute_record(&mut s,g,r#"{"op":"mount","seq":"0","id":1,"parent":0,"kind":"Stat","label":"钱","value":1,"unit":"文"}"#).unwrap().unwrap();assert!(s.append(g,1,1,"more").is_err());assert_eq!(s.active(),0);}
