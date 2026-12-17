//! Incremental lexical stage of K3 LiveEnvelope, not a validator or authority.
//! State is caller-owned. A batch consumes UTF-16 without retaining pointers.
const MAX_SCANNED: u32 = 262_144;
const MAX_TOKEN: u32 = 12_001;
const IDLE: u32 = 0;
const BARE: u32 = 1;
const QUOTED: u32 = 2;
const ESCAPED: u32 = 3;
const START_BARE: u32 = 1;
const START_QUOTE: u32 = 2;
const END_ATOM: u32 = 3;
const STRUCTURE: u32 = 4;
const HEADER: usize = 4;
const WIDTH: usize = 4;

fn json_space(c: u16) -> bool { matches!(c, 9 | 10 | 13 | 32) }
// The legacy observer uses JS /[\s,}\]]/ for bare-token delimiters,
// followed by the narrower JSON whitespace test. Preserve both distinctions.
fn delimiter(c: u16) -> bool {
    matches!(c, 9..=13 | 32 | 44 | 93 | 125 | 0xa0 | 0x1680 | 0x2000..=0x200a | 0x2028 | 0x2029 | 0x202f | 0x205f | 0x3000 | 0xfeff)
}
fn emit(out: &mut [u32], n: &mut usize, kind: u32, start: usize, end: usize, scanned: u32) -> Option<()> {
    let at = HEADER.checked_add(n.checked_mul(WIDTH)?)?;
    out.get_mut(at..at+WIDTH)?.copy_from_slice(&[kind, start as u32, end as u32, scanned]);
    *n += 1;
    Some(())
}
/// Header [mode, token_utf16_len, scanned_codepoints, invalid].
/// Events [kind, start, end, scanned_codepoints]. END_ATOM is zero-width,
/// at the delimiter (bare) or immediately after the closing quote.
/// All offsets refer only to this batch. No synthetic completion at EOF.
pub fn scan(text: &[u16], mut mode: u32, mut token_len: u32, mut scanned: u32, out: &mut [u32]) -> Option<u32> {
    if text.len() > 32768 || mode > ESCAPED || scanned > MAX_SCANNED || token_len > MAX_TOKEN+2 || (mode == IDLE) != (token_len == 0) || out.len() < HEADER { return None; }
    let (mut i, mut n, mut invalid) = (0usize, 0usize, false);
    while i < text.len() {
        let c = text[i];
        let width = if (0xd800..=0xdbff).contains(&c) && text.get(i+1).is_some_and(|v| (0xdc00..=0xdfff).contains(v)) {2} else {1};
        scanned += 1;
        if scanned > MAX_SCANNED || token_len > MAX_TOKEN { invalid = true; break; }
        if mode == QUOTED || mode == ESCAPED {
            token_len += width as u32;
            if mode == ESCAPED { mode = QUOTED; }
            else if c == 92 { mode = ESCAPED; }
            else if c == 34 { emit(out,&mut n,END_ATOM,i+width,i+width,scanned)?; mode = IDLE; token_len = 0; }
            i += width; continue;
        }
        if mode == BARE && delimiter(c) { emit(out,&mut n,END_ATOM,i,i,scanned)?; mode = IDLE; token_len = 0; }
        if json_space(c) { i += width; continue; }
        if mode == BARE { token_len += width as u32; }
        else if c == 34 { emit(out,&mut n,START_QUOTE,i,i+width,scanned)?; mode = QUOTED; token_len = 1; }
        else if matches!(c, 45 | 48..=57 | 116 | 102 | 110) { emit(out,&mut n,START_BARE,i,i+width,scanned)?; mode = BARE; token_len = 1; }
        else { emit(out,&mut n,STRUCTURE,i,i+width,scanned)?; }
        i += width;
    }
    out[..HEADER].copy_from_slice(&[mode,token_len,scanned,if invalid {1} else {0}]);
    Some(n as u32)
}

#[no_mangle]
pub extern "C" fn egi_alloc_words(len: u32) -> *mut u32 {
    if len == 0 || len > 262148 { return std::ptr::null_mut(); }
    Box::into_raw(vec![0u32;len as usize].into_boxed_slice()) as *mut u32
}
#[no_mangle]
pub unsafe extern "C" fn egi_free_words(ptr: *mut u32, len: u32) {
    if !ptr.is_null() && len != 0 { drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr,len as usize))); }
}
#[no_mangle]
pub unsafe extern "C" fn egi_scan_stream(ptr: *const u16,len:u32,mode:u32,token_len:u32,scanned:u32,out:*mut u32,cap:u32)->u32 {
    if len > 32768 || cap < 4 || cap > 262148 || out.is_null() || (len != 0 && ptr.is_null()) {return u32::MAX;}
    let text=if len==0 {&[]} else {std::slice::from_raw_parts(ptr,len as usize)};
    let result=std::slice::from_raw_parts_mut(out,cap as usize);
    scan(text,mode,token_len,scanned,result).unwrap_or(u32::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn split_escape_and_no_eof_completion() {
        let mut out=[0;128];
        let a:Vec<_>="{\"x\":\"a\\".encode_utf16().collect();
        let n=scan(&a,0,0,0,&mut out).unwrap();
        assert_eq!(n,5); assert_eq!(&out[..4], &[3,3,8,0]);
        let b:Vec<_>="\"b\"}".encode_utf16().collect();
        let n=scan(&b,3,3,8,&mut out).unwrap();
        assert_eq!(n,2); assert_eq!(&out[..4], &[0,0,12,0]);
        assert_eq!(&out[4..8], &[END_ATOM,3,3,11]);
    }
    #[test] fn bare_delimiter_and_surrogate_counts(){
        let mut out=[0;64]; let t=[49,0xd83d,0xde00,44];
        assert_eq!(scan(&t,0,0,0,&mut out),Some(3));
        assert_eq!(&out[..4],&[0,0,3,0]);
        assert_eq!(&out[8..12],&[END_ATOM,3,3,3]);
    }
    #[test] fn bounds_and_terminal_guard(){
        let mut out=[0;16];
        assert_eq!(scan(&[65],QUOTED,MAX_TOKEN+1,0,&mut out),Some(0));
        assert_eq!(&out[..4],&[QUOTED,MAX_TOKEN+1,1,1]);
        assert_eq!(scan(&[65],IDLE,0,MAX_SCANNED,&mut out),Some(0));
        assert_eq!(out[3],1);
        assert_eq!(scan(&[123],IDLE,0,0,&mut [0;4]),None);
    }
}
