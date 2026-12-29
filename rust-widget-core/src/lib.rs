//! Streaming preview preparation, not a security boundary. The actual widget
//! runs only after completion in the sandbox. No allocator or wasm-bindgen.
#![cfg_attr(target_arch = "wasm32", no_std)]

const OFFSET: u32 = 2_166_136_261;
const REPAIR: &[u8] = b"</style>";

fn fingerprint(bytes: &[u8]) -> u32 {
    bytes
        .iter()
        .fold(OFFSET, |h, &b| (h ^ u32::from(b)).wrapping_mul(16_777_619))
}

fn tag(s: &[u8], name: &[u8]) -> bool {
    s.get(..name.len())
        .is_some_and(|v| v.eq_ignore_ascii_case(name))
        && s.get(name.len())
            .is_none_or(|b| matches!(b, b' ' | b'\t' | b'\r' | b'\n' | 12 | b'/' | b'>'))
}

// Read one tag at a time. The write cursor never passes the read cursor;
// unmodified ranges (usually the entire document) are not copied.
fn preview(buf: &mut [u8], len: usize) -> usize {
    let (mut i, mut source, mut dest) = (0, 0, 0);
    let (mut script, mut style) = (false, false);
    while i < len {
        if buf[i] != b'<' {
            i += 1;
            continue;
        }
        let start = i;
        i += 1;
        // A trailing "<..." is the next, as yet incomplete, token. Nested
        // '<' in JS/CSS cannot consume the opening of a closing tag.
        while i < len && buf[i] != b'>' && buf[i] != b'<' {
            i += 1;
        }
        if i == len {
            if !script {
                dest = retain(buf, source, start, dest);
            }
            source = len;
            break;
        }
        let name = &buf[start + 1..i + 1];
        if script {
            if buf[i] == b'>' && tag(name, b"/script") {
                script = false;
                source = i + 1;
            }
        } else if tag(name, b"script") {
            dest = retain(buf, source, start, dest);
            script = true;
        } else if buf[i] == b'>' {
            if tag(name, b"style") {
                style = true;
            } else if tag(name, b"/style") {
                style = false;
            }
        }
        if buf[i] == b'>' {
            i += 1;
        }
    }
    if !script {
        dest = retain(buf, source, len, dest);
    }
    if style {
        buf[dest..dest + REPAIR.len()].copy_from_slice(REPAIR);
        dest += REPAIR.len();
    }
    dest
}

fn retain(buf: &mut [u8], start: usize, end: usize, dest: usize) -> usize {
    if dest != start && end != start {
        buf.copy_within(start..end, dest);
    }
    dest + (end - start)
}

#[cfg(target_arch = "wasm32")]
#[panic_handler]
fn trap(_: &core::panic::PanicInfo<'_>) -> ! {
    core::arch::wasm32::unreachable()
}

// A single synchronous JS owner leases a reusable high-water buffer. No wasm
// imports, callbacks, threads or second outstanding leases; no retained Rust
// references across an export. Failing a lease tells the host to use TS.
#[cfg(target_arch = "wasm32")]
mod bridge {
    use super::*;
    use core::arch::wasm32::{memory_grow, memory_size};
    use core::slice;

    const PAGE: usize = 65_536;
    const LIMIT: usize = 8 * 1024 * 1024;
    static mut START: usize = 0;
    static mut LEASE: usize = 0;
    static mut USED: usize = 0;

    #[no_mangle]
    pub extern "C" fn wasm_alloc(capacity: usize) -> usize {
        unsafe {
            if capacity == 0 || capacity > LIMIT || LEASE != 0 {
                return 0;
            }
            let pages = memory_size::<0>();
            if START == 0 {
                START = pages * PAGE;
            }
            let end = (START + capacity + REPAIR.len()).div_ceil(PAGE);
            if end > pages && memory_grow::<0>(end - pages) == usize::MAX {
                return 0;
            }
            LEASE = capacity;
            USED = 0;
            START
        }
    }

    #[no_mangle]
    pub extern "C" fn wasm_dealloc(ptr: usize, capacity: usize) {
        unsafe {
            if ptr == START && capacity == LEASE {
                LEASE = 0;
                USED = 0;
            }
        }
    }

    #[no_mangle]
    pub extern "C" fn wasm_out_ptr() -> usize {
        unsafe { START }
    }

    #[no_mangle]
    pub extern "C" fn wasm_out_len() -> usize {
        unsafe { USED }
    }

    #[no_mangle]
    pub extern "C" fn fnv1a_32(ptr: usize, len: usize) -> u32 {
        unsafe {
            if ptr != START || len == 0 || len > LEASE.max(USED) {
                return OFFSET;
            }
            fingerprint(slice::from_raw_parts(ptr as *const u8, len))
        }
    }

    #[no_mangle]
    pub extern "C" fn prepare_widget_html(ptr: usize, len: usize, streaming: u32) -> u32 {
        unsafe {
            USED = 0;
            if ptr != START || len == 0 || len > LEASE {
                return OFFSET;
            }
            let buf = slice::from_raw_parts_mut(ptr as *mut u8, len + REPAIR.len());
            USED = if streaming == 0 {
                len
            } else {
                preview(buf, len)
            };
            fingerprint(&buf[..USED])
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn partial_and_multiple_blocks() {
        for (input, expected) in [
            ("<sCrIpT>x", ""),
            ("<div>晨光</div><s", "<div>晨光</div>"),
            ("<style>p{color:red}<sc", "<style>p{color:red}</style>"),
            (
                "<script>if (x < 3) log(x)</script>甲<script>乙</script >丙",
                "甲丙",
            ),
            (
                "<scripture>字</scripture><style>a</style>",
                "<scripture>字</scripture><style>a</style>",
            ),
            ("<script></script>🔎<style>", "🔎<style></style>"),
        ] {
            let mut buf = input.as_bytes().to_vec();
            buf.resize(input.len() + REPAIR.len(), 0);
            let n = preview(&mut buf, input.len());
            assert_eq!(&buf[..n], expected.as_bytes());
            assert_eq!(fingerprint(&buf[..n]), fingerprint(expected.as_bytes()));
        }
    }
}
