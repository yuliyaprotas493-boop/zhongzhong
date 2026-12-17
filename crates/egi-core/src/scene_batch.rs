//! Optional Scene numeric batch ABI v1. No parsing, state, IO or host writes.
//! Host sends a bounded postfix tape, numeric input rows and output slots.
const MAX_CELLS: usize = 150_000;
const MAX_CODE: usize = 16_384;
fn integer(x: f64, max: usize) -> Option<usize> {
    if x.is_finite() && x >= 0.0 && x <= max as f64 && x.fract() == 0.0 { Some(x as usize) } else { None }
}
fn valid(x: f64) -> bool { x.is_finite() && x.abs() <= 1_000_000.0 }
// JS Math.min/max preserve negative zero; Rust's min/max may choose either.
fn min_js(a: f64,b: f64) -> f64 { if a < b || (a == b && a.is_sign_negative()) {a} else {b} }
fn max_js(a: f64,b: f64) -> f64 { if a > b || (a == b && !a.is_sign_negative()) {a} else {b} }
fn boolean(b: bool) -> f64 { if b {1.0} else {0.0} }
fn execute(code: &[f64], rows: &[f64], out: &mut [f64], slots: usize, width: usize, output_start: usize) -> Option<()> {
    if width == 0 || width > output_start || output_start >= slots || slots > 128 || code.is_empty() || code.len() > MAX_CODE || code.len()%2 != 0 || rows.is_empty() || rows.len()%width != 0 || rows.len()/width > 513 || out.len() != rows.len()/width*(slots-output_start) { return None; }
    let mut cells = vec![f64::NAN; slots];
    let mut stack = Vec::<f64>::with_capacity(code.len()/2);
    for (row, output) in rows.chunks_exact(width).zip(out.chunks_exact_mut(slots-output_start)) {
        cells.fill(f64::NAN); cells[..width].copy_from_slice(row); stack.clear();
        for pair in code.chunks_exact(2) {
            let op=integer(pair[0],17)?; let arg=pair[1];
            let v=match op {
                0 => arg,
                1 => cells[integer(arg,slots-1)?],
                2 => {
                    let slot=integer(arg,slots-1)?;
                    if slot < width || stack.len()!=1 || !cells[slot].is_nan() {return None;}
                    cells[slot]=stack.pop()?; continue;
                },
                _ => {
                    let n=integer(arg,stack.len())?;
                    if n==0 || (matches!(op,6|11..=16) && n!=2) || (matches!(op,9|10|17) && n!=1) { return None; }
                    let start=stack.len()-n; let a=&stack[start..];
                    let x=a[0]; let y=a.get(1).copied().unwrap_or(0.0);
                    let v=match op {
                        3=>a.iter().fold(0.0,|acc,&v|acc+v),
                        4=>a[1..].iter().fold(x,|acc,&v|acc-v),
                        5=>a.iter().fold(1.0,|acc,&v|acc*v),
                        6=>x/y,7=>a.iter().copied().fold(f64::INFINITY,min_js),8=>a.iter().copied().fold(f64::NEG_INFINITY,max_js),
                        9=>x.abs(),10=>-x,11=>boolean(x==y),12=>boolean(x!=y),13=>boolean(x<y),14=>boolean(x<=y),15=>boolean(x>y),16=>boolean(x>=y),17=>x.sqrt(),_=>return None,
                    }; stack.truncate(start);v
                }
            };
            if !valid(v) {return None;} stack.push(v);
        }
        if !stack.is_empty() || !cells[output_start..].iter().copied().all(valid) {return None;}
        output.copy_from_slice(&cells[output_start..]);
    }
    Some(())
}
#[no_mangle]
pub extern "C" fn egi_scene_batch_version()->u32 {1}
#[no_mangle]
pub extern "C" fn egi_scene_alloc(len:u32)->*mut f64 {
    if len==0 || len as usize>MAX_CELLS {return std::ptr::null_mut();}
    Box::into_raw(vec![0.0_f64;len as usize].into_boxed_slice()) as *mut f64
}
#[no_mangle]
pub unsafe extern "C" fn egi_scene_free(ptr:*mut f64,len:u32){
    if !ptr.is_null() && len>0 && len as usize<=MAX_CELLS {drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr,len as usize)));}
}
/// Host-owned allocation, freed by the same host. All sections are disjoint.
#[no_mangle]
pub unsafe extern "C" fn egi_scene_batch(ptr:*mut f64,len:u32,code_len:u32,slots:u32,width:u32,output_start:u32,row_count:u32)->u32 {
    let (len,code_len,slots,width,output_start,row_count)=(len as usize,code_len as usize,slots as usize,width as usize,output_start as usize,row_count as usize);
    if ptr.is_null() || len>MAX_CELLS || code_len>MAX_CODE || width==0 || width>output_start || output_start>=slots || slots>128 || row_count==0 || row_count>513 || len!=code_len+row_count*width+row_count*(slots-output_start) {return 0;}
    let all=std::slice::from_raw_parts_mut(ptr,len);
    let (code,rest)=all.split_at_mut(code_len);let (rows,out)=rest.split_at_mut(row_count*width);
    if execute(code,rows,out,slots,width,output_start).is_some(){1}else{0}
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn numeric_rows(){let code=[1.,0.,1.,1.,3.,2.,2.,2.];let mut out=[0.;2];assert!(execute(&code,&[2.,3.,-1.,5.],&mut out,3,2,2).is_some());assert_eq!(out,[5.,4.]);}
    #[test] fn zero_and_failure(){let code=[1.,0.,0.,-0.,7.,2.,2.,1.];let mut out=[0.];assert!(execute(&code,&[0.],&mut out,2,1,1).is_some());assert!(out[0].is_sign_negative());assert!(execute(&code,&[f64::NAN],&mut out,2,1,1).is_none());}
}
