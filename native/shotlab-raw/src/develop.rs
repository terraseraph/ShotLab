//! Linear develop of RAWmakase's sensor data, matching ShotDrop's `dcraw_emu -4 -o 1 -w [-h]`:
//! black and white levels, as-shot white balance (multipliers normalised so the smallest is 1, then clipped, so
//! blown highlights go white), demosaic, camera RGB -> linear sRGB (`rgb_cam`), clip, orientation.
//!
//! Demosaic: half size bins each CFA cell (2x2 Bayer, 3x3 X-Trans), like LibRaw's half-size mode. Full size uses
//! Malvar-He-Cutler (gradient-corrected bilinear) for Bayer, and a same-colour neighbourhood average for other CFAs.
use rawmakase_raw::{RawInfo, Sensor, SensorData};

/// Highlight recovery on (default) or off (`-H 0`: blown channels clip straight to white-balanced values).
pub(crate) static RECOVER: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(true);

pub struct Image {
    pub width: u32,
    pub height: u32,
    /// Linear sRGB, 3 samples per pixel, 0..65535.
    pub data: Vec<u16>,
}

/// Normalised samples of the visible area: levels applied, 0..1 (not yet white balanced).
pub(crate) struct Plane<'a> {
    pub(crate) s: &'a Sensor,
    pub(crate) l: usize,
    pub(crate) t: usize,
    pub(crate) w: usize,
    pub(crate) h: usize,
    /// The level samples clip at, as LibRaw settles it (see `white_level`).
    white: f32,
}

/// The white point: RAWmakase's declared level (Adobe's, mostly), adjusted as LibRaw's `adjust_maximum_thr` = 0.75
/// does so ShotLab develops like ShotDrop: when the brightest sample actually present is above 75% of the declared
/// range but below it, it becomes the white point (Fujifilm X-Trans, Canon R10, Canon sRAW). That also keeps clipped
/// highlights neutral instead of pink. (LibRaw's own per-camera tables differ from Adobe's by up to ~0.09 EV on some
/// cameras, e.g. Nikon 15520 vs 16383; those are not copied.)
fn white_level(s: &Sensor, l: usize, t: usize, w: usize, h: usize) -> f32 {
    let SensorData::U16(d) = &s.data else { return 1. };
    let declared = s.white as f32;
    let (sw, ch) = (s.width as usize, s.channels as usize);
    let mut max = 0u16;
    for y in t..t + h {
        let row = &d[(y * sw + l) * ch..(y * sw + l + w) * ch];
        for (i, &v) in row.iter().enumerate() {
            // small RAWs carry an empty fourth channel
            if ch == 4 && i % 4 == 3 {
                continue;
            }
            max = max.max(v);
        }
    }
    let pattern_min = s.black_pattern.2.iter().copied().min().unwrap_or(0);
    let black = (s.black[..3].iter().copied().min().unwrap_or(0) + pattern_min) as f32;
    let m = max as f32;
    if m < declared && m - black > 0.75 * (declared - black) { m } else { declared }
}

impl Plane<'_> {
    pub(crate) fn new(s: &Sensor) -> Result<Plane<'_>, String> {
        let [l, t, w, h] = s.area.map(|v| v as usize);
        let (sw, sh, ch) = (s.width as usize, s.height as usize, s.channels as usize);
        let len = match &s.data {
            SensorData::U16(d) => d.len(),
            SensorData::F32(d) => d.len(),
        };
        if w == 0 || h == 0 || l + w > sw || t + h > sh || len < sw * sh * ch {
            return Err("sensor area out of bounds".into());
        }
        let white = white_level(s, l, t, w, h);
        Ok(Plane { s, l, t, w, h, white })
    }

    /// Sample `c` (channel) of visible pixel (x, y), levels applied.
    #[inline]
    pub(crate) fn at(&self, x: usize, y: usize, c: usize, cfa_ch: usize) -> f32 {
        let s = self.s;
        let (sx, sy) = (self.l + x, self.t + y);
        let ch = s.channels as usize;
        let i = (sy * s.width as usize + sx) * ch + c;
        match &s.data {
            SensorData::F32(d) => d[i].clamp(0., 1.),
            SensorData::U16(d) => {
                let (pr, pc, pv) = &s.black_pattern;
                let extra = if *pr > 0 && *pc > 0 && pv.len() == (*pr * *pc) as usize { pv[(sy % *pr as usize) * *pc as usize + sx % *pc as usize] } else { 0 };
                let black = (s.black[cfa_ch.min(3)] + extra) as f32;
                let range = (self.white - black).max(1.);
                ((d[i] as f32 - black) / range).clamp(0., 1.)
            }
        }
    }
}

/// White balance multipliers for R, G, B (second green uses G), normalised so the smallest is 1.
pub(crate) fn multipliers(info: &RawInfo) -> [f32; 3] {
    if info.balanced {
        return [1., 1., 1.];
    }
    let pick = |m: [f32; 4]| (m[0] > 0. && m[1] > 0. && m[2] > 0.).then_some([m[0], m[1], m[2]]);
    let m = pick(info.cam_mul).or_else(|| pick(info.pre_mul)).unwrap_or([1., 1., 1.]);
    let lo = m.iter().cloned().fold(f32::INFINITY, f32::min);
    [m[0] / lo, m[1] / lo, m[2] / lo]
}

fn matrix(info: &RawInfo) -> [[f32; 3]; 3] {
    let m = info.rgb_cam;
    if info.monochrome || m.iter().flatten().all(|v| *v == 0.) {
        [[1., 0., 0.], [0., 1., 0.], [0., 0., 1.]]
    } else {
        m
    }
}

pub fn develop(info: &RawInfo, s: &Sensor, half: bool) -> Result<Image, String> {
    let p = Plane::new(s)?;
    let mul = multipliers(info);
    let (w, h, rgb) = match (&info.cfa, s.channels) {
        (Some(cfa), 1) if !info.monochrome => {
            let color = |x: usize, y: usize| -> usize {
                let c = cfa.color(y, x) as usize;
                if c == 3 { 1 } else { c.min(2) }
            };
            // White-balanced, clipped mosaic.
            let mut m = vec![0f32; p.w * p.h];
            for y in 0..p.h {
                for x in 0..p.w {
                    let raw_c = cfa.color(y, x) as usize;
                    let c = color(x, y);
                    m[y * p.w + x] = (p.at(x, y, 0, raw_c) * mul[c]).min(1.);
                }
            }
            if half {
                let b = if cfa.is_xtrans() { 3 } else { 2 };
                bin(&m, p.w, p.h, b, &color)
            } else if cfa.rows == 2 && cfa.cols == 2 {
                // Full-size Bayer: demosaic each pixel straight into the output (no full-size float image).
                let (w, h) = (p.w, p.h);
                return Ok(to_image_with(info, w, h, |x, y| {
                    let v = |dx: isize, dy: isize| m[refl(y as isize + dy, h) * w + refl(x as isize + dx, w)];
                    mhc_px(&v, color(x, y), color(refl(x as isize + 1, w), y))
                }));
            } else {
                (p.w, p.h, neighbours(&m, p.w, p.h, &color))
            }
        }
        (_, ch) => {
            // Linear RGB (linear DNGs, small RAWs) or monochrome: no mosaic.
            let mut out = vec![0f32; p.w * p.h * 3];
            for y in 0..p.h {
                for x in 0..p.w {
                    for c in 0..3 {
                        let v = if ch >= 3 { p.at(x, y, c, c) * mul[c] } else { p.at(x, y, 0, 1) };
                        out[(y * p.w + x) * 3 + c] = v.min(1.);
                    }
                }
            }
            if half {
                let (w2, h2) = (p.w / 2, p.h / 2);
                let mut o = vec![0f32; w2 * h2 * 3];
                for y in 0..h2 {
                    for x in 0..w2 {
                        for c in 0..3 {
                            let a = |xx: usize, yy: usize| out[(yy * p.w + xx) * 3 + c];
                            o[(y * w2 + x) * 3 + c] = (a(2 * x, 2 * y) + a(2 * x + 1, 2 * y) + a(2 * x, 2 * y + 1) + a(2 * x + 1, 2 * y + 1)) / 4.;
                        }
                    }
                }
                (w2, h2, o)
            } else {
                (p.w, p.h, out)
            }
        }
    };
    Ok(to_image(info, w, h, &rgb))
}

/// White-balanced camera RGB (w x h, 3 per pixel) -> linear sRGB, clipped, 16-bit, oriented. Shared by the plain
/// develop and AI Denoise, so both land on the same scale and size.
pub(crate) fn to_image(info: &RawInfo, w: usize, h: usize, rgb: &[f32]) -> Image {
    to_image_with(info, w, h, |x, y| {
        let i = (y * w + x) * 3;
        [rgb[i], rgb[i + 1], rgb[i + 2]]
    })
}

/// As `to_image`, streaming: `px(x, y)` gives each pixel's white-balanced camera RGB, which goes straight through the
/// matrix into its oriented place in the 16-bit output. No full-size float copy and no second buffer for the
/// orientation, so a full-size develop needs ~6 bytes a pixel instead of ~20 (what keeps phones from running out).
pub(crate) fn to_image_with(info: &RawInfo, w: usize, h: usize, px: impl Fn(usize, usize) -> [f32; 3]) -> Image {
    let mx = matrix(info);
    let recover = RECOVER.load(std::sync::atomic::Ordering::Relaxed);
    let flip = info.flip;
    let (ow, oh) = if matches!(flip, 5 | 6) { (h, w) } else { (w, h) };
    let mut out = vec![0u16; w * h * 3];
    for y in 0..h {
        for x in 0..w {
            let [r, g, b] = px(x, y);
            let [r, g, b] = if recover { recover_px([r, g, b]) } else { [r, g, b] };
            // where (x, y) lands after the orientation (inverse of `orient`)
            let (dx, dy) = match flip {
                3 => (w - 1 - x, h - 1 - y),
                6 => (h - 1 - y, x),
                5 => (y, w - 1 - x),
                _ => (x, y),
            };
            let o = (dy * ow + dx) * 3;
            for c in 0..3 {
                let v = mx[c][0] * r + mx[c][1] * g + mx[c][2] * b;
                out[o + c] = (v.clamp(0., 1.) * 65535. + 0.5) as u16;
            }
        }
    }
    Image { width: ow as u32, height: oh as u32, data: out }
}

#[inline]
fn smooth(a: f32, b: f32, v: f32) -> f32 {
    let t = ((v - a) / (b - a)).clamp(0., 1.);
    t * t * (3. - 2. * t)
}

/// Highlight recovery for one white-balanced camera RGB pixel (0..1, clipped). A channel at white has lost its true
/// value, so the matrix turns the pixel magenta/cyan/yellow. Pull the pixel toward neutral (its brightest channel):
/// by how clipped it is (`t`, from 0.995 of white, so pixels below that are untouched) times how much of the rest is
/// bright too (`s`, from the second-largest channel: one blown channel beside dark ones is real saturated colour and
/// stays; two or three blown is a highlight and goes neutral).
/// ponytail: no headroom above 1.0 in the 16-bit working image, so the highlight stays flat white rather than rolling off.
#[inline]
pub(crate) fn recover_px([r, g, b]: [f32; 3]) -> [f32; 3] {
    let m = r.max(g).max(b);
    if m < 0.995 {
        return [r, g, b];
    }
    let second = (r + g + b - m - r.min(g).min(b)).max(0.);
    let k = smooth(0.995, 1., m) * smooth(0.5, 1., second);
    [r + (m - r) * k, g + (m - g) * k, b + (m - b) * k]
}

/// The RGGB grid's origin in the visible mosaic (other Bayer phases start a row or column in).
pub(crate) fn rggb_origin(cfa: &rawmakase_raw::Cfa) -> Option<(usize, usize)> {
    let green = |c: u8| c == 1 || c == 3;
    [(0, 0), (1, 0), (0, 1), (1, 1)]
        .into_iter()
        .find(|&(x, y)| cfa.color(y, x) == 0 && green(cfa.color(y, x + 1)) && green(cfa.color(y + 1, x)) && cfa.color(y + 1, x + 1) == 2)
}

/// AI Denoise input (see lib.rs `pack_tile`): returns the tile and the whole mosaic's packed size.
pub fn pack_tile(info: &RawInfo, s: &Sensor, px: isize, py: isize, size: usize) -> Result<(Vec<f32>, usize, usize), String> {
    let cfa = info.cfa.as_ref().ok_or("not a mosaic")?;
    if cfa.rows != 2 || cfa.cols != 2 || s.channels != 1 {
        return Err("AI Denoise needs a Bayer mosaic".into());
    }
    let p = Plane::new(s)?;
    let (ox, oy) = rggb_origin(cfa).ok_or("unusual Bayer layout")?;
    let (pw, ph) = ((p.w - ox) / 2, (p.h - oy) / 2);
    let refl = |i: isize, n: usize| -> usize {
        let n = n as isize;
        let mut i = i;
        if i < 0 {
            i = -i;
        }
        if i >= n {
            i = 2 * (n - 1) - i;
        }
        i.clamp(0, n - 1) as usize
    };
    let plane = size * size;
    let mut out = vec![0f32; 4 * plane];
    for j in 0..size {
        let y = oy + 2 * refl(py + j as isize, ph);
        for i in 0..size {
            let x = ox + 2 * refl(px + i as isize, pw);
            let k = j * size + i;
            out[k] = p.at(x, y, 0, cfa.color(y, x) as usize);
            out[plane + k] = p.at(x + 1, y, 0, cfa.color(y, x + 1) as usize);
            out[2 * plane + k] = p.at(x, y + 1, 0, cfa.color(y + 1, x) as usize);
            out[3 * plane + k] = p.at(x + 1, y + 1, 0, cfa.color(y + 1, x + 1) as usize);
        }
    }
    Ok((out, pw, ph))
}

/// Half size: each `b` x `b` CFA cell becomes one pixel, each channel the mean of its samples in the cell.
fn bin(m: &[f32], w: usize, h: usize, b: usize, color: &dyn Fn(usize, usize) -> usize) -> (usize, usize, Vec<f32>) {
    let (w2, h2) = (w / b, h / b);
    let mut out = vec![0f32; w2 * h2 * 3];
    for y in 0..h2 {
        for x in 0..w2 {
            let mut sum = [0f32; 3];
            let mut n = [0u32; 3];
            for dy in 0..b {
                for dx in 0..b {
                    let (xx, yy) = (x * b + dx, y * b + dy);
                    let c = color(xx, yy);
                    sum[c] += m[yy * w + xx];
                    n[c] += 1;
                }
            }
            for c in 0..3 {
                out[(y * w2 + x) * 3 + c] = if n[c] > 0 { sum[c] / n[c] as f32 } else { 0. };
            }
        }
    }
    (w2, h2, out)
}

/// Mirror across the edge, keeping the CFA phase (a step of 2).
#[inline]
pub(crate) fn refl(i: isize, n: usize) -> usize {
    let n = n as isize;
    let mut i = i;
    if i < 0 {
        i = -i;
    }
    if i >= n {
        i = 2 * (n - 1) - i;
    }
    i.clamp(0, n - 1) as usize
}

/// One pixel of Malvar-He-Cutler: `v(dx, dy)` reads the white-balanced mosaic around it, `c0` is its colour and
/// `row_c` the colour to its right (which colour runs along a green site's row).
pub(crate) fn mhc_px(v: &dyn Fn(isize, isize) -> f32, c0: usize, row_c: usize) -> [f32; 3] {
    let cc = v(0, 0);
    let mut px = [0f32; 3];
    px[c0] = cc;
    if c0 == 1 {
        let col_c = 2 - row_c;
        let horiz = (5. * cc + 4. * (v(-1, 0) + v(1, 0)) - (v(-1, -1) + v(1, -1) + v(-1, 1) + v(1, 1)) - (v(-2, 0) + v(2, 0)) + 0.5 * (v(0, -2) + v(0, 2))) / 8.;
        let vert = (5. * cc + 4. * (v(0, -1) + v(0, 1)) - (v(-1, -1) + v(1, -1) + v(-1, 1) + v(1, 1)) - (v(0, -2) + v(0, 2)) + 0.5 * (v(-2, 0) + v(2, 0))) / 8.;
        px[row_c] = horiz;
        px[col_c] = vert;
    } else {
        let other = 2 - c0;
        px[1] = (4. * cc + 2. * (v(-1, 0) + v(1, 0) + v(0, -1) + v(0, 1)) - (v(-2, 0) + v(2, 0) + v(0, -2) + v(0, 2))) / 8.;
        px[other] = (6. * cc + 2. * (v(-1, -1) + v(1, -1) + v(-1, 1) + v(1, 1)) - 1.5 * (v(-2, 0) + v(2, 0) + v(0, -2) + v(0, 2))) / 8.;
    }
    [px[0].clamp(0., 1.), px[1].clamp(0., 1.), px[2].clamp(0., 1.)]
}

/// Any CFA (X-Trans): each missing channel is the mean of that colour's samples in the 3x3 neighbourhood (5x5 when
/// the 3x3 has none).
fn neighbours(m: &[f32], w: usize, h: usize, color: &dyn Fn(usize, usize) -> usize) -> Vec<f32> {
    let mut out = vec![0f32; w * h * 3];
    for y in 0..h {
        for x in 0..w {
            let c0 = color(x, y);
            let o = (y * w + x) * 3;
            out[o + c0] = m[y * w + x];
            for c in 0..3 {
                if c == c0 {
                    continue;
                }
                let mut val = 0.;
                for r in [1isize, 2] {
                    let (mut sum, mut n) = (0f32, 0u32);
                    for dy in -r..=r {
                        for dx in -r..=r {
                            let (xx, yy) = (refl(x as isize + dx, w), refl(y as isize + dy, h));
                            if color(xx, yy) == c {
                                sum += m[yy * w + xx];
                                n += 1;
                            }
                        }
                    }
                    if n > 0 {
                        val = sum / n as f32;
                        break;
                    }
                }
                out[o + c] = val;
            }
        }
    }
    out
}


#[cfg(test)]
mod tests {
    use super::recover_px;

    #[test]
    fn recover_leaves_unclipped_and_neutralises_blown() {
        assert_eq!(recover_px([0.9, 0.5, 0.2]), [0.9, 0.5, 0.2]); // no channel at white: identical
        assert_eq!(recover_px([1., 0.3, 0.1]), [1., 0.3, 0.1]); // one blown, others dark: real colour kept
        let [r, g, b] = recover_px([1., 1., 0.7]); // two blown (yellow cast): neutral
        assert!(r == 1. && g == 1. && (b - 1.).abs() < 0.05, "{b}");
        let [r, g, b] = recover_px([1., 0.9, 0.85]); // one blown over bright rest: mostly neutral
        assert!(g > 0.97 && b > 0.95 && r == 1.);
    }
}
