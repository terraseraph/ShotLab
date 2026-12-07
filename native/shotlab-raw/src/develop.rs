//! Linear develop of RAWmakase's sensor data, matching ShotDrop's `dcraw_emu -4 -o 1 -w [-h]`:
//! black and white levels, as-shot white balance (multipliers normalised so the smallest is 1, then clipped, so
//! blown highlights go white), demosaic, camera RGB -> linear sRGB (`rgb_cam`), clip, orientation.
//!
//! Demosaic: half size bins each CFA cell (2x2 Bayer, 3x3 X-Trans), like LibRaw's half-size mode. Full size uses
//! Malvar-He-Cutler (gradient-corrected bilinear) for Bayer, and a same-colour neighbourhood average for other CFAs.
use rawmakase_raw::{RawInfo, Sensor, SensorData};

/// Highlight recovery on (default) or off (`-H 0`: blown channels clip straight to white-balanced values).
pub(crate) static RECOVER: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(true);

/// Highlight headroom on: output is `v / HEADROOM_MAX` (two stops above white), clipped channels are rebuilt, not cut.
pub(crate) static HEADROOM: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// Output space: false (default) = linear sRGB, true = linear Rec.2020 (D65). Folded into the colour matrix, so it costs nothing per pixel.
pub(crate) static REC2020: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// Linear sRGB -> linear Rec.2020, both D65 (BT.2087).
const SRGB_TO_2020: [[f32; 3]; 3] = [[0.627_403_9, 0.329_283, 0.043_313_1], [0.069_097_3, 0.919_540_4, 0.011_362_3], [0.016_391_4, 0.088_013_3, 0.895_595_3]];
/// Two stops above white: the 16-bit output holds 0..4.0 when headroom is on.
pub(crate) const HEADROOM_MAX: f32 = 4.;
/// Where the clipped-channel rebuild looks for unclipped neighbours: (radius, step) tried near first, then wide and sparse
/// (an odd step visits every CFA colour). The deepest read is radius + 1 (the clean-sample check below).
const HR_LEVELS: [(isize, isize); 2] = [(4, 1), (15, 3)];
const HR_APRON: usize = 16;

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
        Self::with_white(s, None)
    }

    /// As `new`, with the white level already known (`plane_white`), which skips the scan of the whole sensor.
    pub(crate) fn with_white(s: &Sensor, white: Option<f32>) -> Result<Plane<'_>, String> {
        let [l, t, w, h] = s.area.map(|v| v as usize);
        let (sw, sh, ch) = (s.width as usize, s.height as usize, s.channels as usize);
        let len = match &s.data {
            SensorData::U16(d) => d.len(),
            SensorData::F32(d) => d.len(),
        };
        if w == 0 || h == 0 || l + w > sw || t + h > sh || len < sw * sh * ch {
            return Err("sensor area out of bounds".into());
        }
        let white = white.unwrap_or_else(|| white_level(s, l, t, w, h));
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

/// The sensor's white level (a scan of every sample): cache it per open file for `develop_region`.
pub fn plane_white(s: &Sensor) -> Result<f32, String> {
    Ok(Plane::new(s)?.white)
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
    let m = if info.monochrome || m.iter().flatten().all(|v| *v == 0.) { [[1., 0., 0.], [0., 1., 0.], [0., 0., 1.]] } else { m };
    if REC2020.load(std::sync::atomic::Ordering::Relaxed) { mul3(&SRGB_TO_2020, &m) } else { m }
}

/// 3x3 matrix product a * b.
pub(crate) fn mul3(a: &[[f32; 3]; 3], b: &[[f32; 3]; 3]) -> [[f32; 3]; 3] {
    let mut o = [[0.; 3]; 3];
    for i in 0..3 {
        for j in 0..3 {
            o[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
        }
    }
    o
}

/// The few camera facts develop needs, so the tests can build them without a whole `RawInfo`.
pub(crate) struct Params<'a> {
    cfa: Option<&'a rawmakase_raw::Cfa>,
    monochrome: bool,
    mul: [f32; 3],
    mx: [[f32; 3]; 3],
    flip: i32,
    /// Headroom on: no clip at 1 before the matrix, clipped channels rebuilt, output scaled by 1/HEADROOM_MAX.
    hr: bool,
}

impl<'a> Params<'a> {
    pub(crate) fn of(info: &'a RawInfo) -> Self {
        Params { cfa: info.cfa.as_ref(), monochrome: info.monochrome, mul: multipliers(info), mx: matrix(info), flip: info.flip, hr: HEADROOM.load(std::sync::atomic::Ordering::Relaxed) }
    }
}

pub fn develop(info: &RawInfo, s: &Sensor, half: bool) -> Result<Image, String> {
    develop_with(&Params::of(info), s, half)
}

fn develop_with(par: &Params, s: &Sensor, half: bool) -> Result<Image, String> {
    let p = Plane::new(s)?;
    let mul = par.mul;
    let hr = par.hr;
    // Where each white-balanced channel saturates (raw white is 1 after the levels, times its multiplier).
    let t = if hr && (s.channels >= 3 || par.cfa.is_some() && !par.monochrome) { mul } else { [1.; 3] };
    let (w, h, rgb) = match (&par.cfa, s.channels) {
        (Some(cfa), 1) if !par.monochrome => {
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
                    let v = p.at(x, y, 0, raw_c) * mul[c];
                    m[y * p.w + x] = if hr { v } else { v.min(1.) };
                }
            }
            if half {
                let b = if cfa.is_xtrans() { 3 } else { 2 };
                let (w2, h2, r) = bin(&m, p.w, p.h, b, &color);
                if hr { (w2, h2, rebuild_buf(&r, w2, h2, t, RECOVER.load(std::sync::atomic::Ordering::Relaxed))) } else { (w2, h2, r) }
            } else if cfa.rows == 2 && cfa.cols == 2 {
                // Full-size Bayer: demosaic each pixel straight into the output (no full-size float image).
                let (w, h) = (p.w, p.h);
                return Ok(to_image_params(par, w, h, |x, y| {
                    let v = |dx: isize, dy: isize| m[refl(y as isize + dy, h) * w + refl(x as isize + dx, w)];
                    let base = mhc_px_hi(&v, color(x, y), color(refl(x as isize + 1, w), y), if hr { t } else { [1.; 3] });
                    if hr { rebuild(base, t, RECOVER.load(std::sync::atomic::Ordering::Relaxed), &|lv| mosaic_means(&|xx, yy| m[yy * w + xx], &color, w, h, x, y, t, lv)) } else { base }
                }, !hr));
            } else {
                let mut r = neighbours(&m, p.w, p.h, &color);
                if hr {
                    for y in 0..p.h {
                        for x in 0..p.w {
                            let i = (y * p.w + x) * 3;
                            let o = rebuild([r[i], r[i + 1], r[i + 2]], t, RECOVER.load(std::sync::atomic::Ordering::Relaxed), &|lv| mosaic_means(&|xx, yy| m[yy * p.w + xx], &color, p.w, p.h, x, y, t, lv));
                            r[i..i + 3].copy_from_slice(&o);
                        }
                    }
                }
                (p.w, p.h, r)
            }
        }
        (_, ch) => {
            // Linear RGB (linear DNGs, small RAWs) or monochrome: no mosaic.
            let mut out = vec![0f32; p.w * p.h * 3];
            for y in 0..p.h {
                for x in 0..p.w {
                    for c in 0..3 {
                        let v = if ch >= 3 { p.at(x, y, c, c) * mul[c] } else { p.at(x, y, 0, 1) };
                        out[(y * p.w + x) * 3 + c] = if hr { v } else { v.min(1.) };
                    }
                }
            }
            if hr {
                out = rebuild_buf(&out, p.w, p.h, t, RECOVER.load(std::sync::atomic::Ordering::Relaxed));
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
    Ok(to_image_params(par, w, h, |x, y| {
        let i = (y * w + x) * 3;
        [rgb[i], rgb[i + 1], rgb[i + 2]]
    }, !hr))
}

/// White-balanced camera RGB -> linear sRGB, clipped, 16-bit, oriented, streaming: `px(x, y)` gives each pixel's white-balanced camera RGB, which goes straight through the
/// matrix into its oriented place in the 16-bit output. No full-size float copy and no second buffer for the
/// orientation, so a full-size develop needs ~6 bytes a pixel instead of ~20 (what keeps phones from running out).
pub(crate) fn to_image_with(info: &RawInfo, w: usize, h: usize, px: impl Fn(usize, usize) -> [f32; 3]) -> Image {
    to_image_params(&Params::of(info), w, h, px, true)
}

/// `recover_here`: run the old highlight recovery on each pixel (off when the headroom rebuild already did its own).
fn to_image_params(par: &Params, w: usize, h: usize, px: impl Fn(usize, usize) -> [f32; 3], recover_here: bool) -> Image {
    let mx = par.mx;
    let recover = recover_here && RECOVER.load(std::sync::atomic::Ordering::Relaxed);
    let hi = if par.hr { HEADROOM_MAX } else { 1. };
    let flip = par.flip;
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
                out[o + c] = (v.clamp(0., hi) * (65535. / hi) + 0.5) as u16;
            }
        }
    }
    Image { width: ow as u32, height: oh as u32, data: out }
}

/// Headroom rebuild of one white-balanced camera RGB pixel whose values are not clipped at 1 (`t[c]` is where channel
/// c saturates). A channel near its `t` has lost its true value; its clipped-ness `w` ramps 0 -> 1 over the top 20%.
/// The least-clipped channel is the reference: each clipped channel becomes reference * (local mean of that channel /
/// local mean of the reference), the means taken over nearby bright-but-unclipped samples (`means`, called only when
/// needed), blended in by `w` so there is no seam where clipping starts. With no usable neighbours, or when every
/// channel is clipped, it falls back to the old neutral pull (`recover_px` on values relative to `t`), so a fully blown
/// pixel ends at the camera's own white, not a colour.
/// ponytail: the neighbour means are unpaired (each colour is its own sites), so the ratio is approximate;
/// blobs wider than ~15 px of clipped pixels fall back to the neutral pull.
fn rebuild(px: [f32; 3], t: [f32; 3], recover: bool, means: &dyn Fn(usize) -> [Option<f32>; 3]) -> [f32; 3] {
    let w = [0, 1, 2].map(|c| smooth(0.8 * t[c], t[c], px[c]));
    if w == [0.; 3] {
        return px;
    }
    let k = (0..3).min_by(|&a, &b| w[a].total_cmp(&w[b])).unwrap();
    let mut out = px;
    let mut done = [false; 3];
    done[k] = true;
    if w[k] < 0.5 {
        let usable = |m: &[Option<f32>; 3]| m[k].is_some_and(|v| v > 1e-4) && (0..3).all(|c| c == k || w[c] == 0. || m[c].is_some());
        let mut m = means(0);
        if !usable(&m) {
            m = means(1);
        }
        if let Some(mk) = m[k].filter(|v| *v > 1e-4) {
            for c in 0..3 {
                if c == k || w[c] == 0. {
                    continue;
                }
                if let Some(mc) = m[c] {
                    let e = px[k] * mc / mk;
                    out[c] = px[c] + (e.max(px[c]) - px[c]) * w[c];
                    done[c] = true;
                }
            }
        }
    }
    if recover && (0..3).any(|c| !done[c] && w[c] > 0.) {
        let u = recover_px([px[0] / t[0], px[1] / t[1], px[2] / t[2]]);
        for c in 0..3 {
            if !done[c] {
                out[c] = u[c] * t[c];
            }
        }
    }
    out
}

/// A neighbour sample counts for the ratio when it is above the noise floor but not near clipping.
#[inline]
fn in_band(v: f32, t: f32) -> bool {
    v >= 0.05 * t && v < 0.92 * t
}

fn finish_means(sum: [f32; 3], n: [u32; 3]) -> [Option<f32>; 3] {
    [0, 1, 2].map(|c| (n[c] >= 2).then(|| sum[c] / n[c] as f32))
}

/// Per-colour mean of the in-band mosaic samples around (x, y) at search `level` (see HR_LEVELS); `m` reads the
/// white-balanced mosaic. A sample is used only when it and its four neighbours are all below clipping, so every colour
/// is averaged over the same unclipped area (otherwise the dim channel keeps rising past the clip and the ratio is low).
fn mosaic_means(m: &dyn Fn(usize, usize) -> f32, color: &dyn Fn(usize, usize) -> usize, w: usize, h: usize, x: usize, y: usize, t: [f32; 3], level: usize) -> [Option<f32>; 3] {
    let (r, st) = HR_LEVELS[level];
    let (mut sum, mut n) = ([0f32; 3], [0u32; 3]);
    let mut dy = -r;
    while dy <= r {
        let mut dx = -r;
        while dx <= r {
            let (xx, yy) = (refl(x as isize + dx, w), refl(y as isize + dy, h));
            let c = color(xx, yy);
            let v = m(xx, yy);
            if in_band(v, t[c]) {
                let clean = [(1, 0), (-1, 0), (0, 1), (0, -1)].iter().all(|&(ax, ay)| {
                    let (x2, y2) = (refl(xx as isize + ax, w), refl(yy as isize + ay, h));
                    m(x2, y2) < 0.92 * t[color(x2, y2)]
                });
                if clean {
                    sum[c] += v;
                    n[c] += 1;
                }
            }
            dx += st;
        }
        dy += st;
    }
    finish_means(sum, n)
}

/// The same for a full RGB image: a pixel is used only when all three channels are in band, so the means are paired.
fn rgb_means(rd: &dyn Fn(usize, usize) -> [f32; 3], w: usize, h: usize, x: usize, y: usize, t: [f32; 3], level: usize) -> [Option<f32>; 3] {
    let (r, st) = HR_LEVELS[level];
    let (mut sum, mut n) = ([0f32; 3], [0u32; 3]);
    let mut dy = -r;
    while dy <= r {
        let mut dx = -r;
        while dx <= r {
            let v = rd(refl(x as isize + dx, w), refl(y as isize + dy, h));
            if (0..3).all(|c| in_band(v[c], t[c])) {
                for c in 0..3 {
                    sum[c] += v[c];
                    n[c] += 1;
                }
            }
            dx += st;
        }
        dy += st;
    }
    finish_means(sum, n)
}

/// `rebuild` over a whole RGB buffer (reads the unmodified input).
fn rebuild_buf(src: &[f32], w: usize, h: usize, t: [f32; 3], recover: bool) -> Vec<f32> {
    let rd = |x: usize, y: usize| {
        let i = (y * w + x) * 3;
        [src[i], src[i + 1], src[i + 2]]
    };
    let mut out = src.to_vec();
    for y in 0..h {
        for x in 0..w {
            let o = rebuild(rd(x, y), t, recover, &|lv| rgb_means(&rd, w, h, x, y, t, lv));
            out[(y * w + x) * 3..][..3].copy_from_slice(&o);
        }
    }
    out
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
    mhc_px_hi(v, c0, row_c, [1.; 3])
}

/// As `mhc_px`, each channel clipped to `hi[c]` (1 normally; the channel's saturation level with headroom).
pub(crate) fn mhc_px_hi(v: &dyn Fn(isize, isize) -> f32, c0: usize, row_c: usize, hi: [f32; 3]) -> [f32; 3] {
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
    [px[0].clamp(0., hi[0]), px[1].clamp(0., hi[1]), px[2].clamp(0., hi[2])]
}

/// Any CFA (X-Trans): each missing channel is the mean of that colour's samples in the 3x3 neighbourhood (5x5 when
/// the 3x3 has none). `m(x, y)` reads the mosaic at in-photo coordinates; reads reach 2 px from (x, y).
fn neighbours_px(m: &dyn Fn(usize, usize) -> f32, w: usize, h: usize, color: &dyn Fn(usize, usize) -> usize, x: usize, y: usize) -> [f32; 3] {
    let c0 = color(x, y);
    let mut out = [0f32; 3];
    out[c0] = m(x, y);
    for c in 0..3 {
        if c == c0 {
            continue;
        }
        for r in [1isize, 2] {
            let (mut sum, mut n) = (0f32, 0u32);
            for dy in -r..=r {
                for dx in -r..=r {
                    let (xx, yy) = (refl(x as isize + dx, w), refl(y as isize + dy, h));
                    if color(xx, yy) == c {
                        sum += m(xx, yy);
                        n += 1;
                    }
                }
            }
            if n > 0 {
                out[c] = sum / n as f32;
                break;
            }
        }
    }
    out
}

fn neighbours(m: &[f32], w: usize, h: usize, color: &dyn Fn(usize, usize) -> usize) -> Vec<f32> {
    let mut out = vec![0f32; w * h * 3];
    for y in 0..h {
        for x in 0..w {
            out[(y * w + x) * 3..][..3].copy_from_slice(&neighbours_px(&|xx, yy| m[yy * w + xx], w, h, color, x, y));
        }
    }
    out
}

/// Reflection apron around a region: MHC and the neighbours path read 2 px out, the headroom rebuild HR_APRON (16) px out.
const APRON: usize = HR_APRON;

/// A full-resolution crop of `develop(info, s, false)`: `x, y, w, h` are in the oriented output's pixels (what the
/// user sees), clamped to the image. `white` is `plane_white(s)`. Builds the white-balanced mosaic only for the rect plus an apron, then runs the
/// same demosaic, matrix, highlight recovery and clip, so the result is the same crop of the full develop, exactly.
pub fn develop_region(info: &RawInfo, s: &Sensor, white: f32, x: usize, y: usize, w: usize, h: usize) -> Result<Image, String> {
    region_with(&Params::of(info), s, white, x, y, w, h)
}

fn region_with(par: &Params, s: &Sensor, white: f32, x: usize, y: usize, w: usize, h: usize) -> Result<Image, String> {
    let p = Plane::with_white(s, Some(white))?;
    let (sw, sh) = (p.w, p.h);
    let flip = par.flip;
    let (fw, fh) = if matches!(flip, 5 | 6) { (sh, sw) } else { (sw, sh) };
    if x >= fw || y >= fh || w == 0 || h == 0 {
        return Err("region outside the image".into());
    }
    let (w, h) = (w.min(fw - x), h.min(fh - y));
    // oriented (dx, dy) -> sensor (x, y): inverse of the placement in `to_image_params`
    let inv = |dx: usize, dy: usize| match flip {
        3 => (sw - 1 - dx, sh - 1 - dy),
        6 => (dy, sh - 1 - dx),
        5 => (sw - 1 - dy, dx),
        _ => (dx, dy),
    };
    let (ax, ay) = inv(x, y);
    let (bx, by) = inv(x + w - 1, y + h - 1);
    let (x0, x1, y0, y1) = (ax.min(bx), ax.max(bx), ay.min(by), ay.max(by));
    let mul = par.mul;
    let hr = par.hr;
    let t = if hr && (s.channels >= 3 || par.cfa.is_some() && !par.monochrome) { mul } else { [1.; 3] };

    let px: Box<dyn Fn(usize, usize) -> [f32; 3] + '_> = match (&par.cfa, s.channels) {
        (Some(cfa), 1) if !par.monochrome => {
            let color = move |x: usize, y: usize| -> usize {
                let c = cfa.color(y, x) as usize;
                if c == 3 { 1 } else { c.min(2) }
            };
            // The mosaic window: rect plus apron, clamped to the photo. Reflected reads land inside it too, since a
            // mirrored point is never farther from the pixel than the read itself.
            let (wx, wy) = (x0.saturating_sub(APRON), y0.saturating_sub(APRON));
            let (ww, wh) = ((x1 + APRON).min(sw - 1) + 1 - wx, (y1 + APRON).min(sh - 1) + 1 - wy);
            let mut m = vec![0f32; ww * wh];
            for j in 0..wh {
                for i in 0..ww {
                    let (xx, yy) = (wx + i, wy + j);
                    let c = color(xx, yy);
                    let v = p.at(xx, yy, 0, cfa.color(yy, xx) as usize) * mul[c];
                    m[j * ww + i] = if hr { v } else { v.min(1.) };
                }
            }
            if cfa.rows == 2 && cfa.cols == 2 {
                Box::new(move |x, y| {
                    let v = |dx: isize, dy: isize| m[(refl(y as isize + dy, sh) - wy) * ww + refl(x as isize + dx, sw) - wx];
                    let base = mhc_px_hi(&v, color(x, y), color(refl(x as isize + 1, sw), y), if hr { t } else { [1.; 3] });
                    if hr { rebuild(base, t, RECOVER.load(std::sync::atomic::Ordering::Relaxed), &|lv| mosaic_means(&|xx, yy| m[(yy - wy) * ww + xx - wx], &color, sw, sh, x, y, t, lv)) } else { base }
                })
            } else {
                Box::new(move |x, y| {
                    let base = neighbours_px(&|xx, yy| m[(yy - wy) * ww + xx - wx], sw, sh, &color, x, y);
                    if hr { rebuild(base, t, RECOVER.load(std::sync::atomic::Ordering::Relaxed), &|lv| mosaic_means(&|xx, yy| m[(yy - wy) * ww + xx - wx], &color, sw, sh, x, y, t, lv)) } else { base }
                })
            }
        }
        (_, ch) => {
            let rd = move |x: usize, y: usize| {
                let mut o = [0f32; 3];
                for c in 0..3 {
                    let v = if ch >= 3 { p.at(x, y, c, c) * mul[c] } else { p.at(x, y, 0, 1) };
                    o[c] = if hr { v } else { v.min(1.) };
                }
                o
            };
            Box::new(move |x, y| {
                let base = rd(x, y);
                if hr { rebuild(base, t, RECOVER.load(std::sync::atomic::Ordering::Relaxed), &|lv| rgb_means(&rd, sw, sh, x, y, t, lv)) } else { base }
            })
        }
    };

    let mx = par.mx;
    let recover = !hr && RECOVER.load(std::sync::atomic::Ordering::Relaxed);
    let hi = if hr { HEADROOM_MAX } else { 1. };
    let mut data = vec![0u16; w * h * 3];
    for j in 0..h {
        for i in 0..w {
            let (sx, sy) = inv(x + i, y + j);
            let [r, g, b] = px(sx, sy);
            let [r, g, b] = if recover { recover_px([r, g, b]) } else { [r, g, b] };
            for c in 0..3 {
                let v = mx[c][0] * r + mx[c][1] * g + mx[c][2] * b;
                data[(j * w + i) * 3 + c] = (v.clamp(0., hi) * (65535. / hi) + 0.5) as u16;
            }
        }
    }
    Ok(Image { width: w as u32, height: h as u32, data })
}

#[cfg(test)]
mod tests {
    use super::*;
    use rawmakase_raw::Cfa;

    // A synthetic sensor with noise-like structure and some clipped (white) columns.
    fn sensor(w: usize, h: usize, ch: usize) -> Sensor {
        let mut seed = 12345u32;
        let d: Vec<u16> = (0..w * h * ch)
            .map(|i| {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                if (i / ch) % 97 < 6 { 1023 } else { ((seed >> 16) % 1024) as u16 }
            })
            .collect();
        Sensor { width: w as u32, height: h as u32, channels: ch as u32, data: SensorData::U16(d), area: [0, 0, w as u32, h as u32], black: [64; 4], white: 1023, ..Default::default() }
    }

    fn params(cfa: Option<&Cfa>, flip: i32) -> Params<'_> {
        Params { cfa, monochrome: false, mul: [2., 1., 1.5], mx: [[1.5, -0.3, -0.2], [-0.2, 1.4, -0.2], [0.0, -0.4, 1.4]], flip, hr: false }
    }

    /// Region == the same crop of the full develop, for rects at corners, edges and the middle.
    fn check(par: &Params, s: &Sensor) {
        let hr = Params { hr: true, ..*par };
        check_one(par, s);
        check_one(&hr, s);
    }

    fn check_one(par: &Params, s: &Sensor) {
        let full = develop_with(par, s, false).unwrap();
        let (fw, fh) = (full.width as usize, full.height as usize);
        let rects = [(0, 0, 9, 7), (fw - 9, 0, 9, 7), (0, fh - 7, 9, 7), (fw - 9, fh - 7, 9, 7), (13, 11, 12, 10), (0, 5, 1, 1), (fw - 1, fh - 1, 1, 1), (3, 0, fw - 3, 4), (0, 0, fw, fh), (fw - 5, fh - 5, 50, 50)];
        for (x, y, w, h) in rects {
            let r = region_with(par, s, plane_white(s).unwrap(), x, y, w, h).unwrap();
            let (w, h) = (w.min(fw - x), h.min(fh - y));
            assert_eq!((r.width as usize, r.height as usize), (w, h));
            for j in 0..h {
                let a = &r.data[j * w * 3..(j + 1) * w * 3];
                let b = &full.data[((y + j) * fw + x) * 3..][..w * 3];
                assert_eq!(a, b, "flip {} rect {:?} row {}", par.flip, (x, y, w, h), j);
            }
        }
    }

    #[test]
    fn region_matches_full_develop() {
        let bayer = Cfa { rows: 2, cols: 2, colors: vec![0, 1, 1, 2] };
        let shifted = Cfa { rows: 2, cols: 2, colors: vec![1, 2, 0, 1] };
        let xtrans = Cfa {
            rows: 6,
            cols: 6,
            colors: vec![1, 1, 0, 1, 1, 2, 1, 1, 2, 1, 1, 0, 0, 2, 1, 2, 0, 1, 1, 1, 2, 1, 1, 0, 1, 1, 2, 1, 1, 0, 2, 0, 1, 0, 2, 1],
        };
        for flip in [0, 3, 5, 6] {
            check(&params(Some(&bayer), flip), &sensor(60, 46, 1));
            check(&params(Some(&shifted), flip), &sensor(61, 47, 1));
            check(&params(Some(&xtrans), flip), &sensor(61, 47, 1));
            check(&params(None, flip), &sensor(60, 46, 3));
        }
    }

    // Params has no Clone (it borrows the CFA): copy it for the headroom variant.
    impl Clone for Params<'_> {
        fn clone(&self) -> Self {
            Params { cfa: self.cfa, monochrome: self.monochrome, mul: self.mul, mx: self.mx, flip: self.flip, hr: self.hr }
        }
    }
    impl Copy for Params<'_> {}

    fn bayer() -> Cfa {
        Cfa { rows: 2, cols: 2, colors: vec![0, 1, 1, 2] }
    }

    // Raw sample for a linear scene value `v` (1.0 = white), black 64, white 1023, clipped at white.
    fn raw(v: f32) -> u16 {
        (64. + v * 959.).round().min(1023.) as u16
    }

    // Space 1 folds sRGB -> Rec.2020 into the matrix: the output equals the sRGB output run through that matrix (within
    // rounding), and a region is still exactly the crop of the full develop.
    #[test]
    fn rec2020_is_srgb_times_matrix() {
        let cfa = bayer();
        let s = sensor(40, 30, 1);
        let srgb = params(Some(&cfa), 0);
        let wide = Params { mx: mul3(&SRGB_TO_2020, &srgb.mx), ..srgb };
        // dim values (no clipping at 1) so the matrix is applied unclamped
        let mut dim = s;
        if let SensorData::U16(d) = &mut dim.data {
            for v in d.iter_mut() {
                *v = 64 + (*v % 300);
            }
        }
        let a = develop_with(&srgb, &dim, false).unwrap();
        let b = develop_with(&wide, &dim, false).unwrap();
        for (p, q) in a.data.chunks(3).zip(b.data.chunks(3)) {
            if p.iter().any(|v| *v == 0 || *v == 65535) {
                continue; // sRGB output was clipped there, the wide one was not
            }
            let v = [p[0] as f32, p[1] as f32, p[2] as f32];
            for c in 0..3 {
                let want = SRGB_TO_2020[c][0] * v[0] + SRGB_TO_2020[c][1] * v[1] + SRGB_TO_2020[c][2] * v[2];
                assert!((want - q[c] as f32).abs() <= 2., "{want} {}", q[c]);
            }
        }
        check(&wide, &sensor(60, 46, 1));
    }

    #[test]
    fn headroom_scales_unclipped_by_a_quarter() {
        let cfa = bayer();
        // dim noise: nothing near white even after the multipliers
        let mut s = sensor(40, 30, 1);
        if let SensorData::U16(d) = &mut s.data {
            for v in d.iter_mut() {
                *v = 64 + (*v % 300);
            }
        }
        for flip in [0, 3, 5, 6] {
            let off = develop_with(&params(Some(&cfa), flip), &s, false).unwrap();
            let on = develop_with(&Params { hr: true, ..params(Some(&cfa), flip) }, &s, false).unwrap();
            assert_eq!(off.data.len(), on.data.len());
            for (a, b) in off.data.iter().zip(&on.data) {
                assert!((*a as f32 / 4. - *b as f32).abs() <= 1., "{a} {b}");
            }
        }
    }

    #[test]
    fn headroom_rebuilds_a_clipped_warm_gradient() {
        let cfa = bayer();
        let (w, h) = (128usize, 24usize);
        // warm ramp: R = 2.2 G = 4.4 B; R clips at 47% of the width, G reaches 0.96 (true R reaches 2.1)
        let mut d = vec![0u16; w * h];
        for y in 0..h {
            for x in 0..w {
                let g = 0.96 * x as f32 / (w - 1) as f32;
                let v = match cfa.color(y, x) {
                    0 => g * 2.2,
                    2 => g * 0.5,
                    _ => g,
                };
                d[y * w + x] = raw(v);
            }
        }
        let s = Sensor { width: w as u32, height: h as u32, channels: 1, data: SensorData::U16(d), area: [0, 0, w as u32, h as u32], black: [64; 4], white: 1023, ..Default::default() };
        let id = [[1., 0., 0.], [0., 1., 0.], [0., 0., 1.]];
        let par = Params { cfa: Some(&cfa), monochrome: false, mul: [1., 1., 1.], mx: id, flip: 0, hr: true };
        let img = develop_with(&par, &s, false).unwrap();
        let px = |x: usize| {
            let i = (12 * w + x) * 3;
            [0, 1, 2].map(|c| img.data[i + c] as f32 / 65535. * HEADROOM_MAX)
        };
        // well past the clip: R is above 1 and R/G is near the true 2.2 (not 1 = flat, not a hue shift)
        for x in [62, 64, 66] {
            let [r, g, b] = px(x);
            let truth = 2.2 * 0.96 * x as f32 / 127.;
            assert!((r - truth).abs() < 0.12 * truth && r > 1.0, "x {x} r {r} truth {truth}");
            let ratio = r / g;
            assert!((1.9..2.4).contains(&ratio), "x {x} ratio {ratio}");
            assert!((b / g - 0.5).abs() < 0.1, "x {x} b/g {}", b / g);
        }
        // no seam: the red channel keeps rising across the clip point (x about 60)
        let mut last = 0.;
        for x in 40..67 {
            let r = px(x)[0];
            assert!(r + 0.05 >= last, "seam at x {x}: {r} after {last}");
            last = r;
        }
    }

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
