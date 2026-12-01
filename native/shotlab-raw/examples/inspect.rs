//! Dev tool: what RAWmakase reports about a file (levels, CFA, crop), for debugging the develop.
//!   cargo run --release --example inspect -- <file>
use rawmakase_cancel::Cancel;

fn main() {
    let path = std::env::args().nth(1).expect("usage: inspect <file>");
    let bytes = std::fs::read(&path).expect("read");
    let i = rawmakase_raw::open(&bytes).expect("open");
    println!("{} {} variant={:?} flip={} sraw={} balanced={} mono={}", i.make, i.model, i.variant, i.flip, i.sraw, i.balanced, i.monochrome);
    println!("raw {}x{} visible {}x{} margins {:?} frame {:?}", i.raw_width, i.raw_height, i.width, i.height, i.margins, i.frame);
    println!("cam_mul {:?} pre_mul {:?}", i.cam_mul, i.pre_mul);
    println!("fuji dr {} shift {}", i.fuji_dynamic_range, i.fuji_exposure_shift);
    println!("matrix {:?} cam_xyz {:?}", i.matrix_source, i.cam_xyz);
    println!("rgb_cam {:?}", i.rgb_cam);
    if let Some(c) = &i.cfa {
        println!("cfa {}x{} {:?}", c.rows, c.cols, c.colors);
    }
    let s = rawmakase_raw::decode(&i, &bytes, Cancel::NEVER).expect("decode");
    println!("sensor {}x{} ch={} area {:?} black {:?} pattern {:?} white {} linear_white {:?}", s.width, s.height, s.channels, s.area, s.black, (s.black_pattern.0, s.black_pattern.1, s.black_pattern.2.len()), s.white, s.linear_white);
    // Mean of each CFA position over the visible area (2x2), to see which positions are green.
    if let (rawmakase_raw::SensorData::U16(d), 1) = (&s.data, s.channels) {
        let [l, t, w, h] = s.area.map(|v| v as usize);
        let mut sum = [0f64; 4];
        let mut n = [0f64; 4];
        let mut max = 0u16;
        for y in (0..h).step_by(3) {
            for x in (0..w).step_by(3) {
                let v = d[(t + y) * s.width as usize + l + x];
                max = max.max(v);
                let k = (y % 2) * 2 + x % 2;
                sum[k] += v as f64;
                n[k] += 1.;
            }
        }
        let means: Vec<i64> = (0..4).map(|k| (sum[k] / n[k]) as i64).collect();
        println!("2x2 position means (row,col: 00 01 10 11) {:?}, max sample {}", means, max);
    }
}
