//! shotlab-raw: develop a RAW in the browser.
//!
//! RAWmakase's pure-Rust decoders unpack the sensor data and read the camera facts (white balance, colour matrix,
//! CFA, orientation); this crate develops it the way ShotDrop's LibRaw call does (`dcraw_emu -4 -o 1 -w [-h]`):
//! linear, sRGB primaries, camera white balance, no gamma or auto-brighten, orientation applied.
//!
//! A plain C ABI (no wasm-bindgen) for apps/web/src/lab/raw-worker.ts. One file at a time:
//!   alloc(len) -> ptr; write the file there; open(ptr, len) -> 0 ok
//!   info() / preview() / develop(half) -> 0 ok, result in out_ptr()/out_len() (develop: u16 RGB, out_w() x out_h())
//!   close() frees everything. On error (non-zero) err_ptr()/err_len() hold the message.
use std::sync::Mutex;

use rawmakase_cancel::Cancel;
use rawmakase_raw::{RawInfo, Sensor};

mod develop;

struct State {
    bytes: Vec<u8>,
    info: RawInfo,
    sensor: Option<Sensor>,
}

static STATE: Mutex<Option<State>> = Mutex::new(None);
static OUT: Mutex<(Vec<u8>, u32, u32)> = Mutex::new((Vec::new(), 0, 0));
static ERR: Mutex<String> = Mutex::new(String::new());

fn fail(msg: impl Into<String>) -> i32 {
    *ERR.lock().unwrap() = msg.into();
    1
}

fn set_out(v: Vec<u8>, w: u32, h: u32) {
    *OUT.lock().unwrap() = (v, w, h);
}

/// A panic aborts (panic = "abort"), but its message is kept for the worker to report.
fn hook() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        std::panic::set_hook(Box::new(|p| {
            if let Ok(mut e) = ERR.try_lock() {
                *e = format!("RAW decoder crashed: {p}");
            }
        }))
    });
}

#[unsafe(no_mangle)]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len);
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// Takes ownership of the `len` bytes at `ptr` (from `alloc`) and reads the file's facts.
#[unsafe(no_mangle)]
pub extern "C" fn open(ptr: *mut u8, len: usize) -> i32 {
    hook();
    let bytes = unsafe { Vec::from_raw_parts(ptr, len, len) };
    *STATE.lock().unwrap() = None;
    match rawmakase_raw::open(&bytes) {
        Ok(info) => {
            *STATE.lock().unwrap() = Some(State { bytes, info, sensor: None });
            0
        }
        Err(e) => fail(e.to_string()),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn close() {
    *STATE.lock().unwrap() = None;
    set_out(Vec::new(), 0, 0);
}

fn json_str(s: &str) -> String {
    let mut o = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => o.push_str("\\\""),
            '\\' => o.push_str("\\\\"),
            c if (c as u32) < 0x20 => o.push_str(&format!("\\u{:04x}", c as u32)),
            c => o.push(c),
        }
    }
    o.push('"');
    o
}

fn num(v: f32) -> String {
    if v.is_finite() { format!("{v}") } else { "0".into() }
}

/// Camera facts as JSON (dimensions are the developed, oriented size).
#[unsafe(no_mangle)]
pub extern "C" fn info() -> i32 {
    let st = STATE.lock().unwrap();
    let Some(s) = st.as_ref() else { return fail("no file open") };
    let i = &s.info;
    let (w, h) = if matches!(i.flip, 5 | 6) { (i.height, i.width) } else { (i.width, i.height) };
    let json = format!(
        "{{\"make\":{},\"model\":{},\"lens\":{},\"width\":{},\"height\":{},\"flip\":{},\"iso\":{},\"shutter\":{},\"aperture\":{},\"focal\":{},\"cfa\":{},\"matrix\":{}}}",
        json_str(&i.make),
        json_str(&i.model),
        json_str(&i.lens),
        w,
        h,
        i.flip,
        num(i.iso),
        num(i.shutter),
        num(i.aperture),
        num(i.focal),
        match &i.cfa {
            Some(c) if c.is_xtrans() => "\"xtrans\"",
            Some(c) if c.rows == 2 && c.cols == 2 => "\"bayer\"",
            Some(_) => "\"other\"",
            None => "null",
        },
        i.cam_xyz.iter().flatten().any(|v| *v != 0.),
    );
    drop(st);
    set_out(json.into_bytes(), 0, 0);
    0
}

/// The largest embedded preview (usually the camera's full-size JPEG), for instant display and thumbnails.
#[unsafe(no_mangle)]
pub extern "C" fn preview() -> i32 {
    let st = STATE.lock().unwrap();
    let Some(s) = st.as_ref() else { return fail("no file open") };
    match rawmakase_raw::preview(&s.info, &s.bytes) {
        Ok(jpeg) if !rawmakase_raw::is_jpeg_xl(&jpeg, 0) => {
            let v = jpeg.into_owned();
            drop(st);
            set_out(v, 0, 0);
            0
        }
        Ok(_) => fail("the embedded preview is JPEG XL"),
        Err(e) => fail(format!("no embedded preview ({e:?})")),
    }
}

/// Develops the photo: `half` = 1 for a fast half-size (binned) image, 0 for full size. Output: linear sRGB u16 RGB.
#[unsafe(no_mangle)]
pub extern "C" fn develop(half: i32) -> i32 {
    let mut st = STATE.lock().unwrap();
    let Some(s) = st.as_mut() else { return fail("no file open") };
    if s.sensor.is_none() {
        match rawmakase_raw::decode(&s.info, &s.bytes, Cancel::NEVER) {
            Ok(sensor) => s.sensor = Some(sensor),
            Err(e) => return fail(e.to_string()),
        }
    }
    let sensor = s.sensor.as_ref().unwrap();
    match develop::develop(&s.info, sensor, half != 0) {
        Ok(img) => {
            let bytes = img.data.iter().flat_map(|v| v.to_le_bytes()).collect();
            drop(st);
            set_out(bytes, img.width, img.height);
            0
        }
        Err(e) => fail(e),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn out_ptr() -> *const u8 {
    OUT.lock().unwrap().0.as_ptr()
}
#[unsafe(no_mangle)]
pub extern "C" fn out_len() -> usize {
    OUT.lock().unwrap().0.len()
}
#[unsafe(no_mangle)]
pub extern "C" fn out_w() -> u32 {
    OUT.lock().unwrap().1
}
#[unsafe(no_mangle)]
pub extern "C" fn out_h() -> u32 {
    OUT.lock().unwrap().2
}
#[unsafe(no_mangle)]
pub extern "C" fn err_ptr() -> *const u8 {
    ERR.lock().map(|e| e.as_ptr()).unwrap_or(std::ptr::null())
}
#[unsafe(no_mangle)]
pub extern "C" fn err_len() -> usize {
    ERR.lock().map(|e| e.len()).unwrap_or(0)
}
