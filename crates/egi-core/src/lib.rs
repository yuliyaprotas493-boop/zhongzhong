//! EGI R3 Rust core. All text is JavaScript UTF-16 code units, not Rust UTF-8.
//! No model, DOM, I/O, permissions, storage or world mutation in this crate.
const FULL: u32 = u32::MAX;
const OMIT: u32 = u32::MAX - 1;
const ERROR: u64 = u64::MAX;

fn high(c: u16) -> bool { (0xd800..=0xdbff).contains(&c) }
fn low(c: u16) -> bool { (0xdc00..=0xdfff).contains(&c) }

/// Serialized JSON text: TextEncoder UTF-8 bytes and ASCII UTF-16 unit count.
/// A high surrogate + low surrogate counts as 4 bytes, but two non-ASCII units.
pub fn measure(text: &[u16]) -> (u64, u64) {
    let (mut bytes, mut ascii, mut i) = (0u64, 0u64, 0usize);
    while i < text.len() {
        let c = text[i];
        if c < 128 { bytes += 1; ascii += 1; }
        else if c < 0x800 { bytes += 2; }
        else if high(c) && text.get(i+1).is_some_and(|&v| low(v)) { bytes += 4; i += 1; }
        else { bytes += 3; }
        i += 1;
    }
    (bytes, ascii)
}

/// Well-formed JSON.stringify(string) length, including the two quotes.
/// Lone surrogate units escape as six ASCII characters; paired ones remain two.
pub fn quoted_chars(text: &[u16]) -> u64 {
    let (mut n, mut i) = (2u64, 0usize);
    while i < text.len() {
        let c = text[i];
        n += match c {
            0x22 | 0x5c | 8 | 9 | 10 | 12 | 13 => 2,
            0..=31 => 6,
            0xd800..=0xdbff if text.get(i+1).is_some_and(|&v| low(v)) => { i += 1; 2 },
            0xd800..=0xdfff => 6,
            _ => 1,
        };
        i += 1;
    }
    n
}

#[derive(Debug, PartialEq, Eq)]
pub enum Fit { Full(i64), Prefix { end: Option<usize>, cost: u64 } }

/// The host copies only min(original_len, budget + stub_json_chars + 1) units.
/// The extra unit is lookahead at the whole-line boundary. Do not treat the
/// end of a truncated transfer as the end of the original receipt.
pub fn fit_receipt(prefix: &[u16], original_len: usize, remaining: u64, stub: u64) -> Option<Fit> {
    let cap = remaining.checked_add(stub)?.checked_add(1)?;
    if prefix.len() > original_len || (prefix.len() as u64) < (original_len as u64).min(cap) { return None; }
    if prefix.len() == original_len && original_len as u64 + 2 <= remaining + stub {
        let cost = quoted_chars(prefix) as i64 - stub as i64;
        if cost <= remaining as i64 { return Some(Fit::Full(cost)); }
    }
    let (mut cost, mut start, mut last) = (0u64, 0usize, None);
    while start <= original_len && remaining - cost >= 2 {
        let available = remaining - cost;
        let max_end = (start as u64 + available - 2).min(original_len as u64) as usize;
        let mut end = start;
        while end <= max_end && end < original_len {
            if *prefix.get(end)? == 10 { break; }
            end += 1;
        }
        if end > max_end { break; }
        let extra = quoted_chars(prefix.get(start..end)?);
        if extra > available { break; }
        cost += extra;
        last = Some(end);
        if end == original_len { break; }
        start = end + 1;
    }
    Some(Fit::Prefix { end: last, cost })
}

#[no_mangle]
pub extern "C" fn egi_abi_version() -> u32 { 2 }

/// Host-only ABI. `len` must be positive and the allocation freed with the
/// same length exactly once. No raw pointer is reachable from generated UI.
#[no_mangle]
pub extern "C" fn egi_alloc(len: u32) -> *mut u16 {
    if len == 0 { return std::ptr::null_mut(); }
    Box::into_raw(vec![0u16; len as usize].into_boxed_slice()) as *mut u16
}
#[no_mangle]
pub unsafe extern "C" fn egi_free(ptr: *mut u16, len: u32) {
    if !ptr.is_null() && len != 0 {
        drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len as usize)));
    }
}
#[no_mangle]
pub unsafe extern "C" fn egi_measure(ptr: *const u16, len: u32) -> u64 {
    let text = if len == 0 { &[] } else { std::slice::from_raw_parts(ptr, len as usize) };
    let (bytes, ascii) = measure(text);
    if bytes > u32::MAX as u64 { return ERROR; }
    (bytes << 32) | ascii
}
#[no_mangle]
pub unsafe extern "C" fn egi_fit_receipt(ptr: *const u16, len: u32, original_len: u32, remaining: u32, stub: u32) -> u64 {
    let text = if len == 0 { &[] } else { std::slice::from_raw_parts(ptr, len as usize) };
    let Some(result) = fit_receipt(text, original_len as usize, remaining as u64, stub as u64) else { return ERROR; };
    let (end, biased) = match result {
        Fit::Full(cost) => (FULL, cost + stub as i64),
        Fit::Prefix { end, cost } => {
            if end.is_some_and(|n| n >= OMIT as usize) { return ERROR; }
            (end.map(|n| n as u32).unwrap_or(OMIT), cost as i64 + stub as i64)
        },
    };
    if !(0..u32::MAX as i64).contains(&biased) { return ERROR; }
    ((biased as u64) << 32) | end as u64
}

#[cfg(test)]
mod tests {
    use super::*;
    fn u(s: &str) -> Vec<u16> { s.encode_utf16().collect() }
    #[test] fn unicode_meter() { assert_eq!(measure(&[65, 0xe9, 0x4e2d, 0xd83d, 0xde00, 0xd800]), (13,1)); }
    #[test] fn quote_controls_and_surrogates() { assert_eq!(quoted_chars(&[0,10,34,92,0xd800,0xd83d,0xde00,0xdc00]),28); }
    #[test] fn full_negative_cost() { assert_eq!(fit_receipt(&u("a"),1,0,10),Some(Fit::Full(-7))); }
    #[test] fn truncated_transfer_not_a_line() { let p=u("aaaaa"); assert_eq!(fit_receipt(&p,100,2,2),Some(Fit::Prefix{end:None,cost:0})); }
    #[test] fn line_and_lookahead() { let p=u("a\nbbbbb"); assert_eq!(fit_receipt(&p,100,4,2),Some(Fit::Prefix{end:Some(1),cost:3})); }
    #[test] fn trailing_empty_line() { let p=u("a\n"); assert_eq!(fit_receipt(&p,p.len(),3,0),Some(Fit::Prefix{end:Some(1),cost:3})); }
    #[test] fn incomplete_transfer_rejected() { assert_eq!(fit_receipt(&[65],100,10,5),None); }
}

mod stream;

mod scene_batch;
