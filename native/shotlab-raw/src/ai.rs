//! AI Denoise assembly for RawNIND UtNet2 (Bayer), following RAWmakase's method (docs/rendering-quality.md#ai-denoise,
//! MIT): the visible mosaic is packed as RGGB planes and run in 512-pixel packed tiles with 64 pixels of context
//! (the model runs in the browser, outside this crate); here the tiles' cores are assembled at sensor resolution,
//! brought to the mosaic's scale by one gain fitted on 8x8 packed blocks without clipped samples or dark channels,
//! deep shadows are scaled back to the mosaic's own means over 64-pixel packed blocks (in full below 0.01 of white,
//! not at all above 0.03), and within 8 pixels of a clipped sample (feathered over 8 more) the plain demosaic is used,
//! which the model never saw unclipped. Then white balance, colour and orientation exactly as the plain develop.
use rawmakase_raw::{RawInfo, Sensor};

use crate::develop::{self, Image, Plane};

pub const TILE: usize = 512;
pub const OVERLAP: usize = 64;
pub const CORE: usize = TILE - 2 * OVERLAP;
/// A sample at or above this (of white) counts as clipped.
const CLIP: f32 = 0.98;

pub struct Ai {
    /// Packed (RGGB cell) size of the mosaic.
    pub pw: usize,
    pub ph: usize,
    ox: usize,
    oy: usize,
    /// The model's output at sensor resolution (2pw x 2ph), camera RGB at its own scale x SCALE, interleaved, as half
    /// floats: 6 bytes a pixel instead of 12 (half precision is plenty for a denoised image).
    buf: Vec<u16>,
    filled: usize,
}

impl Ai {
    pub fn tiles(&self) -> (usize, usize) {
        (self.pw.div_ceil(CORE), self.ph.div_ceil(CORE))
    }
}

pub fn begin(info: &RawInfo, s: &Sensor) -> Result<Ai, String> {
    let cfa = info.cfa.as_ref().ok_or("AI Denoise needs a Bayer mosaic")?;
    if cfa.rows != 2 || cfa.cols != 2 || s.channels != 1 || info.monochrome {
        return Err("AI Denoise needs a Bayer mosaic (not X-Trans, small RAW or linear DNG)".into());
    }
    let p = Plane::new(s)?;
    let (ox, oy) = develop::rggb_origin(cfa).ok_or("unusual Bayer layout")?;
    let (pw, ph) = ((p.w - ox) / 2, (p.h - oy) / 2);
    Ok(Ai { pw, ph, ox, oy, buf: vec![0u16; 4 * pw * ph * 3], filled: 0 })
}

/// Copy tile (`tx`, `ty`)'s core from the model's output (`out`: 3 x 1024 x 1024 planar) into place.
pub fn put(ai: &mut Ai, tx: usize, ty: usize, out: &[f32]) -> Result<(), String> {
    let side = 2 * TILE;
    if out.len() < 3 * side * side {
        return Err("model output too small".into());
    }
    let (sw, plane) = (2 * ai.pw, side * side);
    let (x0, y0) = (tx * CORE, ty * CORE);
    let (x1, y1) = ((x0 + CORE).min(ai.pw), (y0 + CORE).min(ai.ph));
    for py in y0..y1 {
        for r in 0..2 {
            let sy = 2 * py + r;
            let ly = 2 * (py - y0 + OVERLAP) + r;
            for pxx in x0..x1 {
                for q in 0..2 {
                    let sx = 2 * pxx + q;
                    let lx = 2 * (pxx - x0 + OVERLAP) + q;
                    let o = (sy * sw + sx) * 3;
                    let i = ly * side + lx;
                    ai.buf[o] = f2h(out[i] * SCALE);
                    ai.buf[o + 1] = f2h(out[plane + i] * SCALE);
                    ai.buf[o + 2] = f2h(out[2 * plane + i] * SCALE);
                }
            }
        }
    }
    ai.filled += 1;
    Ok(())
}

pub fn finish(info: &RawInfo, s: &Sensor, ai: Ai) -> Result<Image, String> {
    let (tx, ty) = ai.tiles();
    if ai.filled < tx * ty {
        return Err(format!("AI Denoise is missing tiles ({} of {})", ai.filled, tx * ty));
    }
    let cfa = info.cfa.as_ref().ok_or("no mosaic")?;
    let p = Plane::new(s)?;
    let mul = develop::multipliers(info);
    let (pw, ph, ox, oy, sw) = (ai.pw, ai.ph, ai.ox, ai.oy, 2 * ai.pw);
    // The mosaic's own samples by packed cell: R, G1, G2, B (levels applied, not white balanced).
    let inp = |c: usize, x: usize, y: usize| -> f32 {
        let (sx, sy) = (ox + 2 * x + (c == 1 || c == 3) as usize, oy + 2 * y + (c >= 2) as usize);
        p.at(sx, sy, 0, cfa.color(sy, sx) as usize)
    };
    let lut = half_lut();
    let out_at = |c: usize, sx: usize, sy: usize| lut[ai.buf[(sy * sw + sx) * 3 + c] as usize];

    // 1. One gain: the mosaic's mean over the model's, on 8x8 packed blocks with nothing clipped and no dark channel.
    let (mut si, mut so) = (0f64, 0f64);
    for by in 0..ph / 8 {
        for bx in 0..pw / 8 {
            let (mut mi, mut mo) = ([0f64; 3], [0f64; 3]);
            let mut clipped = false;
            for y in by * 8..by * 8 + 8 {
                for x in bx * 8..bx * 8 + 8 {
                    let (r, g1, g2, b) = (inp(0, x, y), inp(1, x, y), inp(2, x, y), inp(3, x, y));
                    clipped |= r >= CLIP || g1 >= CLIP || g2 >= CLIP || b >= CLIP;
                    mi[0] += r as f64;
                    mi[1] += (g1 + g2) as f64 / 2.;
                    mi[2] += b as f64;
                    for q in 0..4 {
                        let (sx, sy) = (2 * x + (q & 1), 2 * y + (q >> 1));
                        for c in 0..3 {
                            mo[c] += out_at(c, sx, sy) as f64 / 4.;
                        }
                    }
                }
            }
            if clipped || mi.iter().any(|&v| v / 64. < 0.02) || mo.iter().any(|&v| v <= 0.) {
                continue;
            }
            si += mi.iter().sum::<f64>();
            so += mo.iter().sum::<f64>();
        }
    }
    if so <= 0. {
        // Nothing qualified (a very dark or blown photo): fit on everything.
        for y in 0..ph {
            for x in 0..pw {
                si += (inp(0, x, y) + (inp(1, x, y) + inp(2, x, y)) / 2. + inp(3, x, y)) as f64;
                for c in 0..3 {
                    so += out_at(c, 2 * x, 2 * y) as f64;
                }
            }
        }
    }
    let gain = if so > 0. { (si / so) as f32 } else { 1. };

    // 2. Deep shadows: per 64-pixel packed block and channel, the factor that brings the model's mean back to the
    //    mosaic's (in full below 0.01 of white, fading out by 0.03), interpolated between block centres.
    const B: usize = 64;
    let (gw, gh) = (pw.div_ceil(B), ph.div_ceil(B));
    let mut fac = vec![1f32; gw * gh * 3];
    for gy in 0..gh {
        for gx in 0..gw {
            let (mut mi, mut mo, mut n) = ([0f64; 3], [0f64; 3], 0f64);
            for y in (gy * B..((gy + 1) * B).min(ph)).step_by(2) {
                for x in (gx * B..((gx + 1) * B).min(pw)).step_by(2) {
                    mi[0] += inp(0, x, y) as f64;
                    mi[1] += (inp(1, x, y) + inp(2, x, y)) as f64 / 2.;
                    mi[2] += inp(3, x, y) as f64;
                    for c in 0..3 {
                        mo[c] += (out_at(c, 2 * x, 2 * y) * gain) as f64;
                    }
                    n += 1.;
                }
            }
            for c in 0..3 {
                let (i, o) = ((mi[c] / n) as f32, (mo[c] / n) as f32);
                let w = ((0.03 - i) / 0.02).clamp(0., 1.);
                if w > 0. && o > 1e-6 {
                    fac[(gy * gw + gx) * 3 + c] = 1. + w * (i / o - 1.);
                }
            }
        }
    }
    let shadow = |c: usize, sx: usize, sy: usize| -> f32 {
        // block-centre coordinates in packed units
        let fx = ((sx as f32 / 2.) / B as f32 - 0.5).clamp(0., (gw - 1) as f32);
        let fy = ((sy as f32 / 2.) / B as f32 - 0.5).clamp(0., (gh - 1) as f32);
        let (x0, y0) = (fx.floor() as usize, fy.floor() as usize);
        let (x1, y1) = ((x0 + 1).min(gw - 1), (y0 + 1).min(gh - 1));
        let (ax, ay) = (fx - x0 as f32, fy - y0 as f32);
        let f = |x: usize, y: usize| fac[(y * gw + x) * 3 + c];
        (f(x0, y0) * (1. - ax) + f(x1, y0) * ax) * (1. - ay) + (f(x0, y1) * (1. - ax) + f(x1, y1) * ax) * ay
    };

    // 3. Near clipped samples the plain demosaic: distance (packed px) to the nearest clipped cell, chamfer 3-4.
    let mut dist: Option<Vec<u16>> = None;
    {
        let mut d = vec![u16::MAX; pw * ph];
        let mut any = false;
        for y in 0..ph {
            for x in 0..pw {
                if (0..4).any(|c| inp(c, x, y) >= CLIP) {
                    d[y * pw + x] = 0;
                    any = true;
                }
            }
        }
        if any {
            let at = |d: &Vec<u16>, x: isize, y: isize| -> u16 { if x < 0 || y < 0 || x >= pw as isize || y >= ph as isize { u16::MAX } else { d[y as usize * pw + x as usize] } };
            for y in 0..ph as isize {
                for x in 0..pw as isize {
                    let m = [at(&d, x - 1, y).saturating_add(3), at(&d, x, y - 1).saturating_add(3), at(&d, x - 1, y - 1).saturating_add(4), at(&d, x + 1, y - 1).saturating_add(4)];
                    let i = y as usize * pw + x as usize;
                    d[i] = d[i].min(*m.iter().min().unwrap());
                }
            }
            for y in (0..ph as isize).rev() {
                for x in (0..pw as isize).rev() {
                    let m = [at(&d, x + 1, y).saturating_add(3), at(&d, x, y + 1).saturating_add(3), at(&d, x + 1, y + 1).saturating_add(4), at(&d, x - 1, y + 1).saturating_add(4)];
                    let i = y as usize * pw + x as usize;
                    d[i] = d[i].min(*m.iter().min().unwrap());
                }
            }
            dist = Some(d);
        }
    }
    let color = |x: usize, y: usize| -> usize {
        let c = cfa.color(y, x) as usize;
        if c == 3 { 1 } else { c.min(2) }
    };

    // 4. White balance (as the plain develop: multipliers, then clip), over the visible area at its full size,
    //    streamed through the colour matrix and orientation into the 16-bit output.
    let (w, h) = (p.w, p.h);
    let img = develop::to_image_with(info, w, h, |x, y| {
        let by = y.saturating_sub(oy).min(2 * ph - 1);
        {
            let bx = x.saturating_sub(ox).min(sw - 1);
            let mut px = [0f32; 3];
            for c in 0..3 {
                px[c] = (out_at(c, bx, by) * gain * shadow(c, bx, by) * mul[c]).clamp(0., 1.);
            }
            if let Some(d) = &dist {
                // 4 packed px = 8 sensor px of plain, then 8 more of feather (chamfer units: 3 per px)
                let dd = d[(by / 2).min(ph - 1) * pw + (bx / 2).min(pw - 1)] as f32 / 3.;
                let k = ((dd - 4.) / 4.).clamp(0., 1.);
                if k < 1. {
                    let v = |dx: isize, dy: isize| -> f32 {
                        let (xx, yy) = (develop::refl(x as isize + dx, w), develop::refl(y as isize + dy, h));
                        (p.at(xx, yy, 0, cfa.color(yy, xx) as usize) * mul[color(xx, yy)]).min(1.)
                    };
                    let plain = develop::mhc_px(&v, color(x, y), color(develop::refl(x as isize + 1, w), y));
                    for c in 0..3 {
                        px[c] = plain[c] + (px[c] - plain[c]) * k;
                    }
                }
            }
            px
        }
    });
    drop(ai);
    Ok(img)
}

/// The model's output is on an arbitrary learned scale (~1e3..2e5 on photos); scaled by this it sits well inside half
/// precision's range (max 65504) with its full 11-bit precision.
const SCALE: f32 = 1. / 32.;

/// f32 -> IEEE half (round to nearest).
fn f2h(v: f32) -> u16 {
    let x = v.to_bits();
    let sign = ((x >> 16) & 0x8000) as u16;
    let e = ((x >> 23) & 0xff) as i32 - 127 + 15;
    let m = x & 0x7f_ffff;
    if e <= 0 {
        if e < -10 {
            return sign;
        }
        let m = (m | 0x80_0000) >> (1 - e);
        return sign | ((m + 0x1000) >> 13) as u16;
    }
    if e >= 31 {
        return sign | 0x7c00;
    }
    let h = (sign as u32) | ((e as u32) << 10) | (m >> 13);
    (h + ((m >> 12) & 1)) as u16
}

/// Half -> f32, for every half value (256 KB, made once).
fn half_lut() -> &'static [f32] {
    static LUT: std::sync::OnceLock<Vec<f32>> = std::sync::OnceLock::new();
    LUT.get_or_init(|| {
        (0..65536u32)
            .map(|h| {
                let s = if h & 0x8000 != 0 { -1. } else { 1. };
                let e = ((h >> 10) & 0x1f) as i32;
                let m = (h & 0x3ff) as f32;
                s * match e {
                    0 => m * 2f32.powi(-24),
                    31 => f32::INFINITY,
                    _ => (1. + m / 1024.) * 2f32.powi(e - 15),
                }
            })
            .collect()
    })
}
