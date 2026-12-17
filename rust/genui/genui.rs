#![no_std]
// R3: one instance / live fence; no imported marker, callback or authority.
// Compile a conservative subset of composition v1; 0 transfers the ENTIRE
// prefix to L3. Keep schema, node and column proof on the Rust side. Output
// is a preorder typed tree, not untrusted JSON prefix positions.
#[panic_handler]
fn panic(_: &core::panic::PanicInfo<'_>) -> ! { core::arch::wasm32::unreachable() }
const CAP: usize = 65536;
const DEPTH: usize = 18;
const KEYS: usize = 256;
const FIRST:u32=0;
const KEY:u32=1;
const COLON:u32=2;
const VALUE:u32=3;
const AFTER:u32=4;
const OBJ:u32=123;
const ARR:u32=91;
const STR:u32=34;
const NUM:u32=1;
const BOOL:u32=2;
const NIL:u32=3;
const ENV:u32=1;
const NODE:u32=2;
const KIDS:u32=3;
const PROPS:u32=4;
const STATE:u32=5;
const LIST:u32=6;
const COLS:u32=7;
const COL:u32=8;
const ROWS:u32=9;
const CELL:u32=10;
const BIND:u32=11;
const REF:u32=12;
const OPTIONS:u32=13;
const OPTION:u32=14;
const INTENT:u32=15;
// ABI 5: single source for wire component names and descriptor codecs.
// A new recognizer of an existing codec never adds a JS node switch.
// C children, T shorthand text, P checked props, V checked value reference.
macro_rules! routes {
    ($($key:ident => $name:literal : $codec:literal),+ $(,)?) => {
        #[repr(u32)]
        #[allow(non_camel_case_types)]
        enum Route { $($key),+ }
        $(const $key:u32 = Route::$key as u32 + 1;)+
        const NAMES:&[&str] = &[$($name),+];
        const DIRECTORY:&str = concat!($("|", $codec, $name),+);
    };
}
routes! {
    COLUMN=>"Column":"C", ROW=>"Row":"C", TEXT=>"Text":"T", TITLE=>"Title":"T",
    CAPTION=>"Caption":"T", LABEL=>"Label":"T", MARK=>"Mark":"P", METRIC=>"Metric":"P",
    GRID=>"DataGrid":"P", INPUT=>"Input":"V", AREA=>"Textarea":"V",
    CHECKBOX=>"Checkbox":"V", BUTTON=>"Button":"P", RADIO=>"Radio":"V",
    SELECT=>"Select":"V", SLIDER=>"Slider":"V",
}
fn required(kind:u32)->Option<u32> {
    Some(match kind {
      TEXT|TITLE|CAPTION|LABEL|MARK|INPUT|AREA=>1,
      METRIC|GRID|BUTTON|CHECKBOX|RADIO|SELECT=>3,
      SLIDER=>15,
      _=>return None,
    })
}
fn key_bound(kind:u32)->bool { matches!(kind,INPUT|AREA|CHECKBOX|RADIO|SELECT|SLIDER) }
// Exact integer-only slider subset. No rounding or JS-compatible coercion guessed.
fn integer(s:&[u16])->Option<i32> {
    if s.len()>7 || s.is_empty() || eq(s,b"-0"){return None}
    let neg=s[0]==45;
    let mut out=0i32;
    for &c in &s[neg as usize..] {
        if !(48..=57).contains(&c){return None}
        out=10*out+i32::from(c-48);
    }
    Some(if neg{-out}else{out})
}
#[repr(C)]
#[derive(Clone,Copy,Default)]
struct Frame {
    array:u32, at:u32, len:u32, start:u32, // path metadata, plus source start.
    expect:u32, count:u32, key:u32, size:u32, base:u32, role:u32,
    id:u32, flags:u32,
}
// kind, literal span, direct child count or checked field reference. Never dispatch.
#[repr(C)]
#[derive(Clone,Copy,Default)]
struct Descriptor { kind:u32, start:u32, end:u32, children:u32 }
#[repr(C)]
struct View {
    scanned:u32, nodes:u32, depth:u32, ended:u32,
    ready:u32, state_start:u32, state_end:u32,
    stack:[Frame;DEPTH],
    tape:[Descriptor;120],
}
#[repr(C)]
struct Cursor {
    data:[u16;CAP], view:View,
    start:usize, end:usize, scalar:bool, quote:bool, escape:bool,
    keys:[[u32;2];KEYS], used:usize, allocated:usize,
    columns:[[u32;2];5], width:usize,
    choices:[[u32;2];50], options:usize, fields:[[u32;5];32], declared:usize,
    range:[i32;3],
}
// SAFETY: fields only integers, bools and plain arrays. No imported memory.
static mut STREAM: Cursor = unsafe{ core::mem::zeroed() };
fn eq(s:&[u16], key:&[u8])->bool {
    s.len()==key.len() && s.iter().zip(key).all(|(&c,&t)|c==t as u16)
}
fn atom(s:&[u16])->Option<u32> {
    if eq(s,b"null"){return Some(NIL)}
    if eq(s,b"true") || eq(s,b"false"){return Some(BOOL)}
    let body=s.strip_prefix(&[45]).unwrap_or(s);
    let mut it=body.split(|c| *c==46);
    let whole=it.next().unwrap_or_default();
    let digits=|v:&[u16]| !v.is_empty() && v.iter().all(|c|(48..=57).contains(c));
    (digits(whole) && (whole.len()==1 || whole[0]!=48)
      && it.next().is_none_or(digits) && it.next().is_none()).then_some(NUM)
}
fn name(s:&[u16])->bool {
    !s.is_empty() && s.len()<=64 && !eq(s,b"type") && !eq(s,b"constructor") && !eq(s,b"prototype")
      && s.iter().enumerate().all(|(i,c)|matches!(*c,65..=90|97..=122|0x4e00..=0x9fff) ||
                              (i!=0 && matches!(*c,45|95|48..=57)))
}
fn component(s:&[u16])->Option<u32> {
    if eq(s,b"Table") { return Some(GRID) } // canonical legacy Table -> current DataGrid
    NAMES.iter().position(|candidate|eq(s,candidate.as_bytes())).map(|i|i as u32+1)
}
impl Cursor {
    fn top(&mut self)->&mut Frame{ &mut self.view.stack[self.view.depth as usize-1] }
    // Consume exactly one member. A new object or array gets a concrete
    // schema state before any child can be published.
    fn member(&mut self, kind:u32, a:usize, b:usize)->Option<Frame>{
        let f=&mut self.view.stack[self.view.depth as usize-1];
        if f.expect!=VALUE && !(f.expect==FIRST && f.array!=0){return None}
        f.expect=AFTER;
        let slot=f.count;f.count+=1;
        let k=&self.data[f.key as usize..(f.key+f.size)as usize];
        let v=&self.data[a..b];
        let mut id=f.id;
        let mut role=0;
        match f.role {
            ENV=>{
                if eq(k,b"schema") && kind==STR && eq(v,b"wanshi-composition") { f.flags|=1 }
                else if eq(k,b"version") && kind==NUM && eq(v,b"1") { f.flags|=2 }
                else if eq(k,b"state") && kind==OBJ && f.flags<4 {role=STATE}
                else if eq(k,b"root") && kind==OBJ && f.flags==3 {
                    role=NODE;f.flags|=4;self.allocated=1;self.view.ready=1;
                }else{return None}
            }
            STATE=>{
                if !name(k)||eq(k,b"derived"){return None}
                match kind{ARR=>role=LIST,STR|NUM|BOOL|NIL=>(),_=>return None}
                self.fields[self.declared]=[f.key,f.key+f.size,kind,a as u32,b as u32];
                self.declared+=1;
            }
            LIST if kind==STR && f.count<=50=>(),
            KIDS if kind==OBJ && self.allocated<120=>{
                id=self.allocated as u32;self.allocated+=1;role=NODE;
            }
            NODE=>{
                let node=&mut self.view.tape[id as usize];
                if eq(k,b"type") && kind==STR && f.flags==0 {
                    node.kind=component(v)?;
                    if id==0 && node.kind!=COLUMN{return None}
                    f.flags=1;
                }else if f.flags==1 && matches!(node.kind,ROW|COLUMN) && eq(k,b"children") && kind==ARR {
                    f.flags=3; role=KIDS;
                }else if f.flags==1 && required(node.kind).is_some() && eq(k,b"props") && kind==OBJ {
                    f.flags=3;role=PROPS;
                    if node.kind==GRID{self.width=0}
                }else if f.flags==3 && key_bound(node.kind) && eq(k,b"bind") && kind==OBJ {
                    f.flags=7;role=BIND;
                }else if f.flags==1 && matches!(node.kind,TEXT|TITLE|CAPTION|LABEL) && eq(k,b"text") && kind==STR && v.first()!=Some(&123) {
                    // Normalize a literal shorthand at the point of admission.
                    node.start=a as u32-1;node.end=b as u32+1;f.flags=3;
                }else{return None}
            }
            PROPS=>{
                let node=&mut self.view.tape[id as usize];
                // {data:...} belongs to the host expansion pass, never here.
                if kind==STR && v.first()==Some(&123){return None}
                match node.kind {
                    TEXT|TITLE|CAPTION|LABEL if eq(k,b"text") && kind==STR=>{
                        node.start=a as u32-1;node.end=b as u32+1;f.flags=1;
                    }
                    MARK if kind==STR && eq(k,b"label")=>(),
                    MARK if kind==STR && eq(k,b"status") &&
                       [b"normal" as &[u8],b"active",b"caution",b"damaged",b"unknown"].iter().any(|s|eq(v,s))=>f.flags|=1,
                    METRIC if kind==STR && eq(k,b"label")=>f.flags|=1,
                    METRIC if matches!(kind,STR|NUM) && eq(k,b"value")=>f.flags|=2,
                    INPUT|AREA|CHECKBOX|SELECT|RADIO|SLIDER if eq(k,b"name") && kind==STR=>f.flags|=1,
                    INPUT|AREA|SELECT if eq(k,b"placeholder") && kind==STR=>(),
                    INPUT|AREA if eq(k,b"required") && kind==BOOL=>(),
                    INPUT|AREA|CHECKBOX|RADIO|SELECT|SLIDER|BUTTON if eq(k,b"disabled") && kind==BOOL=>(),
                    CHECKBOX|RADIO if kind==STR && eq(k,b"layout") && (eq(v,b"row") || eq(v,b"column"))=>(),
                    SLIDER if kind==STR && (eq(k,b"unit") || eq(k,b"label"))=>(),
                    SLIDER if kind==NUM=>{
                        let pos=if eq(k,b"min"){0}else if eq(k,b"max"){1}else if eq(k,b"step"){2}else{return None};
                        self.range[pos]=integer(v)?;f.flags|=2<<pos;
                    }
                    CHECKBOX|RADIO|SELECT if eq(k,b"options") && kind==ARR=>{f.flags|=2;role=OPTIONS;self.options=0}
                    BUTTON if eq(k,b"label") && kind==STR=>f.flags|=1,
                    BUTTON if eq(k,b"action") && kind==OBJ=>{f.flags|=2;role=INTENT}
                    GRID if kind==ARR && eq(k,b"columns") && f.flags==0=>{role=COLS;f.flags=1}
                    GRID if kind==ARR && eq(k,b"rows") && f.flags==1=>{role=ROWS;f.flags=3}
                    _=>return None
                }
            }
            BIND if kind==OBJ && eq(k,b"value")=>role=REF,
            REF if kind==STR && eq(k,b"state") && name(v)=>{
                let kind=self.view.tape[id as usize].kind;
                let ty=match kind{CHECKBOX=>ARR,SLIDER=>NUM,_=>STR};
                let &[x,y,_,u,w]=self.fields[..self.declared].iter().find(|&&[x,y,t,_,_]|
                    t==ty && &self.data[x as usize..y as usize]==v)?;
                let value=&self.data[u as usize..w as usize];
                if kind==SLIDER {
                    let [min,max,step]=self.range;
                    let cur=integer(value)?;
                    if max<=min||step<=0||cur<min||cur>max||(cur-min)%step!=0{return None}
                }
                if matches!(kind,RADIO|SELECT) && !value.is_empty() &&
                    !self.choices[..self.options].iter().any(|&[lo,hi]| &self.data[lo as usize..hi as usize]==value){return None}
                // Empty initial values plus numeric choices can turn into a
                // Slider in L3. Require a clearly non-numeric option instead.
                if matches!(kind,RADIO|SELECT) && value.is_empty() &&
                    !self.choices[..self.options].iter().any(|&[lo,hi]|
                        self.data[lo as usize..hi as usize].iter().any(|&c|matches!(c,0x4e00..=0x9fff|95|103..=110|112..=119))) {return None}
                self.view.tape[id as usize].children=(x<<16)|y;
            }
            OPTIONS if kind==OBJ && f.count<=50=>role=OPTION,
            OPTION if kind==STR && v.iter().any(|&c|matches!(c,33..=126|0x4e00..=0x9fff)) && !v.contains(&92)=>{
                if eq(k,b"label"){f.flags|=1}
                else if eq(k,b"value"){
                    if self.options>=50 || self.choices[..self.options].iter()
                        .any(|&[x,y]| &self.data[x as usize..y as usize]==v){return None}
                    self.choices[self.options]=[a as u32,b as u32];self.options+=1;f.flags|=2;
                }else{return None}
            }
            INTENT if kind==STR && eq(k,b"type") && eq(v,b"submitIntent")=>f.flags|=1,
            INTENT if kind==STR && eq(k,b"value") && ["确认行动","落笔定命"].iter().any(|s|s.encode_utf16().eq(v.iter().copied()))=>f.flags|=2,
            COLS if kind==OBJ && f.count<=5=>role=COL,
            COL if kind==STR && eq(k,b"key") && name(v)=>{
                if self.width>=5 || self.columns[..self.width].iter()
                    .any(|&[x,y]| &self.data[x as usize..y as usize]==v) {return None}
                self.columns[self.width]=[a as u32,b as u32]; self.width+=1; f.flags|=1;
            }
            COL if kind==STR && eq(k,b"label") && v.iter().any(|&c|matches!(c,33..=126|0x4e00..=0x9fff))=>f.flags|=2,
            ROWS if kind==OBJ && f.count<=50=>role=CELL,
            CELL if matches!(kind,STR|NUM|BOOL) && self.columns[..self.width].iter()
                  .any(|&[x,y]| &self.data[x as usize..y as usize]==k)=>(),
            _=>return None
        }
        let (at,len)=if f.array!=0{(slot,0)}else{(f.key,f.size)};
        Some(Frame{array:(kind==ARR)as u32,at,len,start:a as u32,base:self.used as u32,role,id,..Frame::default()})
    }
    fn close(&mut self,i:usize)->Option<()>{
        let f=*self.top();
        let depth=self.view.depth as usize;
        let node=&mut self.view.tape[f.id as usize];
        match f.role{
            ENV if f.flags==7=>(),
            NODE if f.flags==if key_bound(node.kind){7}else{3}=>{
                self.view.nodes+=1;
                if f.id!=0 {
                    let parent=self.view.stack[depth-2].id;
                    self.view.tape[parent as usize].children+=1;
                    // Never expose a closed grandchild of a still-open child.
                    if parent==0{self.view.ready=self.allocated as u32}
                }
            }
            STATE=>{self.view.state_start=f.start;self.view.state_end=i as u32+1}
            PROPS if Some(f.flags)==required(node.kind)=>{
                if !matches!(node.kind,TEXT|TITLE|CAPTION|LABEL) {node.start=f.start;node.end=i as u32+1}
            }
            COLS if self.width==f.count as usize && self.width!=0=>(),
            COL if f.flags==3=>(),
            CELL if f.count as usize==self.width=>(),
            BIND|REF if f.count==1=>(),
            OPTIONS if f.count>0 && self.options==f.count as usize=>(),
            OPTION if f.flags==3=>(),
            INTENT if f.flags==3=>self.view.nodes+=1, // L3 counts every typed object, actions included
            LIST=>{if f.count!=0{self.fields[self.declared-1][2]=0}} // nonempty selection needs host reconciliation
            ROWS|KIDS=>(),
            _=>return None,
        }
        if self.view.nodes>120{return None}
        self.used=f.base as usize; self.view.depth-=1;
        self.view.ended=(depth==1) as u32;
        Some(())
    }
    fn string(&mut self,i:usize)->Option<()>{
        let f=&mut self.view.stack[self.view.depth as usize-1];
        if f.array!=0 || !matches!(f.expect,FIRST|KEY){
            self.member(STR,self.start,i)?; return Some(())
        }
        let key=&self.data[self.start..i];
        if key.is_empty() || key.len()>96 || self.used==KEYS || self.used-f.base as usize>=32 ||
           eq(key,b"__proto__") || key.iter().any(|&c|matches!(c,46|91|92|93)){return None}
        for &[a,b] in &self.keys[f.base as usize..self.used] {
            if &self.data[a as usize..b as usize]==key{return None}
        }
        let start=self.start as u32;
        self.keys[self.used]=[start,i as u32];self.used+=1;
        f.key=start;f.size=i as u32-start;f.expect=COLON;
        Some(())
    }
    fn push(&mut self,n:usize)->Option<()> {
        if n>CAP-self.end{return None}
        for i in self.end..self.end+n {
            let ch=self.data[i];
            if !(i>self.end && (0xdc00..=0xdfff).contains(&ch) &&
                (0xd800..=0xdbff).contains(&self.data[i-1])){self.view.scanned+=1}
            if self.quote {
                if i-self.start>2000{return None}
                if self.escape {
                    if !matches!(ch,34|47|92|98|102|110|114|116){return None}
                    self.escape=false;
                }else if ch==92 { self.escape=true; }
                else if ch==34 { self.quote=false; self.string(i)?; }
                else if ch<32 {return None}
                continue
            }
            let space=matches!(ch,9|10|13|32);
            if self.scalar {
                if !space && !matches!(ch,44|93|125){
                    if i-self.start>40 || !matches!(ch,46|48..=57|97..=122){return None}
                    continue
                }
                self.member(atom(&self.data[self.start..i])?,self.start,i)?;self.scalar=false;
            }
            if space {continue}
            let d=self.view.depth as usize;
            if self.view.ended!=0 || (d==0 && ch!=123){return None}
            match ch {
                123|91=>{
                    if d==DEPTH{return None}
                    let frame=if d==0{Frame{role:ENV,..Frame::default()}}else{self.member(ch as u32,i,i)?};
                    self.view.stack[d]=frame; self.view.depth+=1;
                }
                125|93=>{
                    let f=*self.top();
                    if f.array!=(ch==93)as u32 || !matches!(f.expect,FIRST|AFTER){return None}
                    self.close(i)?;
                }
                44 if self.top().expect==AFTER=>{
                    let f=self.top();f.expect=if f.array!=0{VALUE}else{KEY};
                }
                58 if self.top().expect==COLON=>{self.top().expect=VALUE;}
                34=>{self.quote=true;self.start=i+1;}
                45|48..=57|116|102|110=>{self.scalar=true;self.start=i;}
                _=>return None,
            }
        }
        self.end+=n;
        Some(())
    }
}
#[unsafe(no_mangle)]
pub extern "C" fn genui_abi()->u32 {5}
#[unsafe(no_mangle)]
pub extern "C" fn catalog()->u32 {DIRECTORY.as_ptr() as u32}
#[unsafe(no_mangle)]
pub extern "C" fn catalog_len()->u32 {DIRECTORY.len() as u32}
#[unsafe(no_mangle)]
pub extern "C" fn input()->u32 {
    // SAFETY: host writes only the next suffix between calls, no re-entrancy.
    unsafe { core::ptr::addr_of_mut!(STREAM.data) as u32 }
}
#[unsafe(no_mangle)]
pub extern "C" fn compile_nodes(n:usize)->u32 {
    // SAFETY: single-owner instance per fence. A failed prefix is discarded.
    let s=unsafe{ &mut *core::ptr::addr_of_mut!(STREAM) };
    if s.push(n).is_some(){core::ptr::addr_of!(s.view) as u32}else{0}
}
