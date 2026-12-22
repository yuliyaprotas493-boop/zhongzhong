//! Zero-dependency, zero-warning Rust -> WebAssembly core for streaming generative UI widgets.
//! Handles fast streaming HTML sanitization, incomplete <script>/<style> repair,
//! and FNV-1a hashing so the browser can incrementally morph widget DOM without flicker.

use std::alloc::{alloc as std_alloc, dealloc as std_dealloc, Layout};
use std::cell::RefCell;
use std::slice;

thread_local! {
    static OUT_BUF: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

#[no_mangle]
pub extern "C" fn wasm_alloc(len: usize) -> *mut u8 {
    if len == 0 {
        return std::ptr::null_mut();
    }
    let layout = Layout::from_size_align(len, 1).unwrap();
    unsafe { std_alloc(layout) }
}

#[no_mangle]
pub extern "C" fn wasm_dealloc(ptr: *mut u8, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    let layout = Layout::from_size_align(len, 1).unwrap();
    unsafe { std_dealloc(ptr, layout) }
}

#[no_mangle]
pub extern "C" fn wasm_out_ptr() -> *const u8 {
    OUT_BUF.with(|b| b.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn wasm_out_len() -> usize {
    OUT_BUF.with(|b| b.borrow().len())
}

/// Fast 32-bit FNV-1a hash for change detection without extra allocations.
#[no_mangle]
pub extern "C" fn fnv1a_32(ptr: *const u8, len: usize) -> u32 {
    if ptr.is_null() || len == 0 {
        return 2166136261;
    }
    let bytes = unsafe { slice::from_raw_parts(ptr, len) };
    let mut hash: u32 = 2166136261;
    for &b in bytes {
        hash ^= b as u32;
        hash = hash.wrapping_mul(16777619);
    }
    hash
}

fn find_ascii_ci(haystack: &[u8], needle: &[u8], start: usize) -> Option<usize> {
    if needle.is_empty() || start + needle.len() > haystack.len() {
        return None;
    }
    let end = haystack.len() - needle.len();
    for i in start..=end {
        let mut matched = true;
        for j in 0..needle.len() {
            if !haystack[i + j].eq_ignore_ascii_case(&needle[j]) {
                matched = false;
                break;
            }
        }
        if matched {
            return Some(i);
        }
    }
    None
}

/// Prepare raw streaming HTML for live progressive rendering:
/// - When `streaming != 0`:
///   1. Strips `<script ...>...</script>` and any unterminated `<script ...` tail.
///   2. Drops an incomplete trailing `<...` tag fragment.
///   3. Auto-closes an unterminated `<style ...` block.
/// - When `streaming == 0`:
///   Passes the completed HTML through untouched.
/// Returns FNV-1a hash of the resulting buffer.
#[no_mangle]
pub extern "C" fn prepare_widget_html(ptr: *const u8, len: usize, streaming: u32) -> u32 {
    let input = if ptr.is_null() || len == 0 {
        &[][..]
    } else {
        unsafe { slice::from_raw_parts(ptr, len) }
    };

    let mut out = Vec::with_capacity(input.len() + 16);

    if streaming == 0 {
        out.extend_from_slice(input);
    } else {
        let mut pos = 0;
        while pos < input.len() {
            if let Some(s_start) = find_ascii_ci(input, b"<script", pos) {
                out.extend_from_slice(&input[pos..s_start]);
                if let Some(s_end) = find_ascii_ci(input, b"</script>", s_start + 7) {
                    pos = s_end + 9;
                } else {
                    break;
                }
            } else {
                out.extend_from_slice(&input[pos..]);
                break;
            }
        }

        if let Some(last_lt) = out.iter().rposition(|&b| b == b'<') {
            if !out[last_lt..].contains(&b'>') {
                out.truncate(last_lt);
            }
        }

        let mut unclosed_style = false;
        let mut scan = 0;
        while scan < out.len() {
            if let Some(open) = find_ascii_ci(&out, b"<style", scan) {
                if let Some(close) = find_ascii_ci(&out, b"</style>", open + 6) {
                    scan = close + 8;
                } else {
                    unclosed_style = true;
                    break;
                }
            } else {
                break;
            }
        }
        if unclosed_style {
            out.extend_from_slice(b"</style>");
        }
    }

    let mut hash: u32 = 2166136261;
    for &b in &out {
        hash ^= b as u32;
        hash = hash.wrapping_mul(16777619);
    }

    OUT_BUF.with(|b| {
        *b.borrow_mut() = out;
    });
    hash
}
