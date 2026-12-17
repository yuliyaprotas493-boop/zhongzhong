// Independent JavaScript lexical oracle; never a production backend.
export function lex(text,initial){
  let {mode,tokenLength,scanned}=initial, at=0, invalid=false;const events=[];
  const ev=(kind,a,b)=>events.push(kind,a,b,scanned);
  for(const c of text){
    const end=at+c.length;
    if(++scanned>262144||tokenLength>12001){invalid=true;break;}
    if(mode===2||mode===3){
      tokenLength+=c.length;
      if(mode===3)mode=2;
      else if(c==='\\')mode=3;
      else if(c==='"'){ev(3,end,end);mode=0;tokenLength=0;}
    }else{
      if(mode===1&&/[\s,}\]]/.test(c)){ev(3,at,at);mode=0;tokenLength=0;}
      if(!/[ \n\t\r]/.test(c)){
        if(mode===1)tokenLength+=c.length;
        else if(c==='"'){ev(2,at,end);mode=2;tokenLength=1;}
        else if(/[-0-9tfn]/.test(c)){ev(1,at,end);mode=1;tokenLength=1;}
        else ev(4,at,end);
      }
    }
    at=end;
  }
  return {state:{mode,tokenLength,scanned},invalid,events:Uint32Array.from(events)};
}
