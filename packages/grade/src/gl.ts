// WebGL2 port of src/shared/grade.ts: the same Prepared values go in as uniforms and a tone LUT texture, so the live
// preview matches the CPU export. Keep the two in step.
//
// Passes: grade (spot heal, radials, the per-pixel pipeline) -> D (RGBA8, image size)
//         [detail only] D -> small blur Bs (full size); D -> quarter size -> large blur Bl
//         final: detail (sharpen, clarity, local blur) + vignette -> canvas
import type { GeoView } from './geometry'
import { ADOBE_FROM_SRGB, PROPHOTO_FROM_SRGB, ADOBE_GAMMA, GRAY_GAMMA, HDR_MAX_BOOST } from './colourspaces'
import { LENS_CA, WIDE_KMIN, P3_FROM_SRGB, REC2020_TO_SRGB, LENS_DIST, LENS_VIG, DB_EV, DB_STACK, FILL_SAMPLES, FLARE_GHOSTS, HALATION, HALATION_HI, HI_NEUTRAL, LOCAL_STRIDE, MAX_LOCAL, MAX_SPOTS, SIGMA_LARGE, SIGMA_MED, SIGMA_SMALL, SPOT_STRIDE, TONE_LUT_SIZE, SEG, edgeMask, maskUsesSeg, gridOf, hasTexture, radialMask, strokeSvgs, type Grid, type Prepared, type Sampler, type Stroke } from './grade'

// Source image rows are top-first; flip once when reading it so every framebuffer after is upright GL-style.
const VERT_FLIP = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() { vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5); gl_Position = vec4(aPos, 0.0, 1.0); }`
const VERT = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`

const L4 = (MAX_LOCAL * LOCAL_STRIDE) / 4
/** vec4s per local in uLocals. */
const LV = LOCAL_STRIDE / 4
/** Texture unit of the stop-at-edges masks (the passes bind their inputs from unit 0 up: the final pass uses 0-5, the grade pass also 1-3). */
const EDGE_UNIT = 7

/** A row-major 3x3 as the 9 numbers GLSL's mat3() wants (column by column). */
const colMajor = (m: readonly number[]): number[] => [m[0]!, m[3]!, m[6]!, m[1]!, m[4]!, m[7]!, m[2]!, m[5]!, m[8]!]

const COMMON = `
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
uniform vec2 uSize;
// Manual lens corrections (Recipe.lens / Prepared.lens, each -1..1): distortion, vignetting, red/cyan, blue/yellow fringe.
uniform vec4 uLens;
// 0 at the photo's centre, 1 at the corners, true pixel units (lensR2 in grade.ts); n is a whole-photo position 0..1.
float lensR2(vec2 n) { vec2 d = (n - 0.5) * uSize; return dot(d, d) / (dot(uSize, uSize) * 0.25); }
uniform vec4 uLocals[${L4}];
uniform int uLocalCount;
// Stop-at-edges masks over the whole photo, one layer per local (edgeMask in grade.ts; GradeGL builds them).
uniform highp sampler2DArray uEdge;
// Weight of radial i at image-space pixel p (y down), as radialMask() in grade.ts.
float radial(int i, vec2 p) {
  vec4 a = uLocals[i * ${LV}], b = uLocals[i * ${LV} + 1];
  // oval: stretch in uLocals[i*${LV}+2].w, angle in uLocals[i*${LV}+3].w (radialMask in grade.ts)
  float R = a.z * max(uSize.x, uSize.y), e = max(uLocals[i * ${LV} + 2].w, 1.0), an = uLocals[i * ${LV} + 3].w;
  float ca = cos(an), sa = sin(an);
  vec2 dv = p - a.xy * uSize;
  float d = length(vec2((dv.x * ca + dv.y * sa) / (R * e), (-dv.x * sa + dv.y * ca) / R));
  float m = a.w > 0.0 ? 1.0 - smoothstep(1.0 - a.w, 1.0, d) : (d <= 1.0 ? 1.0 : 0.0);
  return b.x > 0.5 ? 1.0 - m : m;
}
// Final weight of local i (localWeight in grade.ts): the radial, times the match on the pixel's linear source colour src,
// times its stop-at-edges mask.
float localW(int i, vec2 p, vec3 src) {
  float k = radial(i, p);
  if (k <= 0.0) return 0.0;
  vec4 m = uLocals[i * ${LV} + 4];
  if (m.w > 0.0) {
    vec3 d = sqrt(clamp(src, 0.0, 1.0)) - m.rgb; // (a headroom image's values above 1 count as white)
    k *= exp(-dot(d, d) / (2.0 * m.w * m.w));
  }
  if (uLocals[i * ${LV} + 5].w > 0.5) k *= textureLod(uEdge, vec3(p / uSize, float(i)), 0.0).r;
  return k;
}`

const FRAG_GRADE = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uImg;
uniform highp sampler2D uTone;
uniform vec3 uGains;
// Highlight headroom (headroomShoulder in grade.ts): x = knee, y = the largest value the image can hold after the gains; y = 0 = none
uniform vec2 uShHi;
// Wide-gamut image (Working.space 1): colours outside sRGB come in as negative channels. 1 = squeeze them to the sRGB edge
// for the stages (so every look behaves as tuned), then put the lost chroma back (widen in grade.ts).
uniform int uWide;
// HDR export (gain map): 1 = the alpha channel carries how much the highlight shoulder dimmed each pixel (largest channel, 1..HDR_MAX_BOOST)
uniform int uHdr;
float hdrG = 1.0;
uniform vec4 uBands[8];
uniform int uBandCount;
uniform float uVib;
uniform float uSat;
uniform vec3 uWheels[3];
uniform float uBal;
// "Show what this affects" (preview only; SHOW_MODES in grade.ts): x = 0 off, 1 hue band (y = its centre), 2/3/4
// shadows/midtones/highlights (colour grade ranges), 5 whites, 6 blacks, 15 contrast, 16 exposure, 17 white balance,
// 18 vibrance, 19 saturation; 7-14 are the final pass's. The pixels it touches keep their colour, the rest goes dark grey.
uniform vec4 uShow;
float showW = 0.0;
// Tonal focus (applyPixel in grade.ts): x = range kept (2/3/4 as uShow), y darken 0..1, z desat 0..1
uniform vec3 uFocus;
uniform vec4 uSpots[${(MAX_SPOTS * SPOT_STRIDE) / 4}];
uniform int uSpotCount;
uniform sampler2D uDB; // dodge (r) and burn (g) masks
uniform int uDBOn;
// ShotLab tiles: this texture's place in the whole photo (x, y, w, h, normalised, y down). 0, 0, 1, 1 = the whole photo.
uniform vec4 uTile;
// An area's own grade (Prepared.rich): blended over the photo's grade (uBase, same size) by local uBlendI's weight.
uniform sampler2D uBase;
uniform int uBlendI;
${COMMON}

float toSrgb(float v) { return v <= 0.0031308 ? v * 12.92 : 1.055 * pow(v, 1.0 / 2.4) - 0.055; }
float sh(float v) {
  if (uShHi.y > 0.0) {
    if (v <= uShHi.x) return v;
    float s = 1.0 - uShHi.x, lw = max(1.0, (uShHi.y - uShHi.x) / s), t = (v - uShHi.x) / s;
    return min(1.0, uShHi.x + s * (t + t * t / (lw * lw)) / (1.0 + t));
  }
  return v < 0.8 ? v : 0.8 + 0.2 * (1.0 - exp(-(v - 0.8) / 0.2));
}
float T(float x, int ch) { return texelFetch(uTone, ivec2(int(floor(clamp(x, 0.0, 1.0) * ${TONE_LUT_SIZE - 1}.0 + 0.5)), ch), 0).r; }
float hueDist(float a, float b) { float d = mod(abs(a - b), 360.0); return d > 180.0 ? 360.0 - d : d; }

vec3 rgbToHsl(vec3 c) {
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b)), l = (mx + mn) * 0.5;
  if (mx - mn < 1e-6) return vec3(0.0, 0.0, l);
  float d = mx - mn, s = l > 0.5 ? d / (2.0 - mx - mn) : d / (mx + mn), h;
  if (mx == c.r) h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0);
  else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
  else h = (c.r - c.g) / d + 4.0;
  return vec3(h * 60.0, s, l);
}
float hue2(float p, float q, float t) {
  t = fract(t);
  return t < 1.0 / 6.0 ? p + (q - p) * 6.0 * t : t < 0.5 ? q : t < 2.0 / 3.0 ? p + (q - p) * (2.0 / 3.0 - t) * 6.0 : p;
}
vec3 hslToRgb(float h, float s, float l) {
  h = mod(mod(h, 360.0) + 360.0, 360.0) / 360.0;
  if (s <= 0.0) return vec3(l);
  float q = l < 0.5 ? l * (1.0 + s) : l + s - l * s, p = 2.0 * l - q;
  return vec3(hue2(p, q, h + 1.0 / 3.0), hue2(p, q, h), hue2(p, q, h - 1.0 / 3.0));
}

// The tone sliders' contrast / highlights / shadows on a luminance (localTone in grade.ts).
float localTone(float x, vec3 t) {
  x = clamp(x, 0.0, 1.0);
  float ws = pow(1.0 - x, 3.0) * x * 4.7, wl = pow(x, 3.0) * (1.0 - x) * 4.7;
  x += t.z * 0.35 * ws + t.y * 0.35 * wl;
  float c = t.x, mid = 0.46;
  if (c != 0.0) {
    float s = x < mid ? mid * pow(clamp(x / mid, 0.0, 1.0), 1.0 + abs(c)) : 1.0 - (1.0 - mid) * pow(clamp((1.0 - x) / (1.0 - mid), 0.0, 1.0), 1.0 + abs(c));
    x = c > 0.0 ? s : x + (x - s) * 0.8;
  }
  return clamp(x, 0.0, 1.0);
}

vec3 grade(vec3 c, vec3 gm, float satMul) {
  // headroom: colour rebuilt above white goes neutral (HI_NEUTRAL in grade.ts)
  if (uShHi.y > 0.0) c = mix(c, vec3(lum(c)), smoothstep(${HI_NEUTRAL[0].toFixed(2)}, ${HI_NEUTRAL[1].toFixed(2)}, max(c.r, max(c.g, c.b))));
  c *= uGains * gm;
  if (uHdr == 1 && uShHi.y > 0.0) {
    float vm = max(c.r, max(c.g, c.b));
    hdrG = vm > 1e-4 ? clamp(vm / max(sh(vm), 1e-4), 1.0, ${HDR_MAX_BOOST.toFixed(1)}) : 1.0;
  }
  c = vec3(T(toSrgb(sh(max(c.r, 0.0))), 0), T(toSrgb(sh(max(c.g, 0.0))), 1), T(toSrgb(sh(max(c.b, 0.0))), 2));
  if (uShow.x >= 17.0) {
    // white balance shows on the near-neutral tones; vibrance on the muted colours (less on skin, as it does); saturation on all colour
    vec3 q = rgbToHsl(c);
    float skin = max(0.0, 1.0 - hueDist(q.x, 25.0) / 35.0);
    showW = uShow.x == 17.0 ? (1.0 - min(1.0, q.y * 2.5)) * smoothstep(0.03, 0.25, q.z)
      : uShow.x == 18.0 ? min(1.0, q.y * 4.0) * (1.0 - q.y) * (1.0 - 0.6 * skin)
      : min(1.0, q.y * 2.0);
  }
  if (uBandCount > 0 || uVib != 0.0 || uSat != 1.0 || satMul != 1.0) {
    vec3 hsl = rgbToHsl(c);
    float h = hsl.x, s = hsl.y, l = hsl.z, dh = 0.0, ds = 0.0, dl = 0.0;
    if (uShow.x == 1.0) {
      float w0 = max(0.0, 1.0 - hueDist(h, uShow.y) / 45.0);
      showW = w0 * w0 * (3.0 - 2.0 * w0) * min(1.0, s * 2.0);
    }
    for (int i = 0; i < 8; i++) {
      if (i >= uBandCount) break;
      float w = max(0.0, 1.0 - hueDist(h, uBands[i].x) / 45.0);
      float ww = w * w * (3.0 - 2.0 * w);
      dh += uBands[i].y * ww; ds += uBands[i].z * ww; dl += uBands[i].w * ww;
    }
    h += dh * 0.5;
    s *= 1.0 + ds / 100.0;
    l = clamp(l + (dl / 100.0) * 0.25 * min(1.0, s * 2.0) * (1.0 - abs(2.0 * l - 1.0)), 0.0, 1.0);
    float skin = max(0.0, 1.0 - hueDist(h, 25.0) / 35.0);
    s *= 1.0 + uVib * (1.0 - clamp(s, 0.0, 1.0)) * (1.0 - 0.6 * skin);
    s = clamp(s * uSat * satMul, 0.0, 1.0);
    c = hslToRgb(h, s, l);
  }
  float y = lum(c) - uBal;
  float ms = 1.0 - smoothstep(0.0, 0.5, y), mh = smoothstep(0.5, 1.0, y), mm = 1.0 - ms - mh;
  if (uShow.x == 2.0) showW = ms;
  else if (uShow.x == 3.0) showW = mm;
  else if (uShow.x == 4.0) showW = mh;
  else if (uShow.x == 5.0) showW = smoothstep(0.6, 0.95, y + uBal);
  else if (uShow.x == 6.0) showW = 1.0 - smoothstep(0.05, 0.4, y + uBal);
  else if (uShow.x == 15.0) showW = smoothstep(0.08, 0.4, abs(y + uBal - 0.46)); // away from contrast's mid grey
  else if (uShow.x == 16.0) showW = smoothstep(0.0, 0.08, y + uBal) * (1.0 - smoothstep(0.93, 1.0, max(c.r, max(c.g, c.b)))); // not black or clipped
  vec3 g = clamp(c + uWheels[0] * ms + uWheels[1] * mm + uWheels[2] * mh, 0.0, 1.0);
  if (uFocus.x > 0.0) {
    float fw = uFocus.x == 2.0 ? ms : uFocus.x == 3.0 ? mm : mh;
    vec3 t = mix(g, vec3(lum(g)), uFocus.z) * (1.0 - 0.78 * uFocus.y);
    g = mix(t, g, fw);
  }
  return g;
}

void main() {
  vec2 n = uTile.xy + vUv * uTile.zw; // whole-photo position (ShotLab tiles; = vUv otherwise)
  vec2 p = n * uSize; // image pixels, y down
  vec3 c;
  if (uLens.z != 0.0 || uLens.w != 0.0) {
    // lateral CA fix (lensChannelPos in grade.ts): red and blue read the source scaled about the centre, green stays put
    vec2 cn = n - 0.5;
    c = vec3(texture(uImg, (0.5 + cn * (1.0 + uLens.z * ${LENS_CA}) - uTile.xy) / uTile.zw).r, texture(uImg, vUv).g, texture(uImg, (0.5 + cn * (1.0 - uLens.w * ${LENS_CA}) - uTile.xy) / uTile.zw).b);
  } else c = texture(uImg, vUv).rgb;
  vec3 src = c; // before spot fixes: the match reads this, as the final pass does
  // spot fixes (spotPixel in grade.ts): first spot that covers this pixel
  float longE = max(uSize.x, uSize.y);
  for (int i = 0; i < ${MAX_SPOTS}; i++) {
    if (i >= uSpotCount) break;
    vec4 a = uSpots[i * 3], b = uSpots[i * 3 + 1], g = uSpots[i * 3 + 2];
    vec2 cen = a.xy * uSize;
    float R = a.z * longE;
    // oval: distance in the spot's own axes, the long one stretched by b.z (angle b.w)
    float e = max(b.z, 1.0), ca = cos(b.w), sa = sin(b.w);
    vec2 dl = p - cen;
    float d = length(vec2((dl.x * ca + dl.y * sa) / (R * e), (-dl.x * sa + dl.y * ca) / R));
    if (d >= 1.0) continue;
    vec3 src;
    if (a.w > 0.5) {
      // fill: Shepard interpolation from a ring just outside the spot
      vec3 acc = vec3(0.0);
      float ws = 0.0;
      for (int k = 0; k < ${FILL_SAMPLES}; k++) {
        float ang = float(k) / ${FILL_SAMPLES}.0 * 6.28318530718;
        vec2 lu = vec2(cos(ang) * R * e, sin(ang) * R) * 1.15;
        vec2 rp = cen + vec2(lu.x * ca - lu.y * sa, lu.x * sa + lu.y * ca);
        vec2 dv = p - rp;
        float wt = 1.0 / (dot(dv, dv) + 1e-3 * R * R);
        acc += texture(uImg, (rp / uSize - uTile.xy) / uTile.zw).rgb * wt;
        ws += wt;
      }
      src = acc / ws;
    } else {
      src = texture(uImg, vUv + (b.xy - a.xy) / uTile.zw).rgb * g.rgb;
    }
    c = mix(c, src, 1.0 - smoothstep(a.w > 0.5 ? 0.75 : 0.6, 1.0, d));
    break;
  }
  // lens vignetting correction (lensGain in grade.ts): a gain in linear light, from the whole photo's position
  if (uLens.y != 0.0) {
    float r2 = lensR2(n), lt2 = r2 + 0.5 * r2 * r2;
    c *= uLens.y >= 0.0 ? 1.0 + ${LENS_VIG} * uLens.y * lt2 : 1.0 / (1.0 + ${LENS_VIG} * -uLens.y * lt2);
  }
  // radials (localMods in grade.ts): exposure, temperature, saturation, colour wash, tone
  vec3 gm = vec3(1.0);
  vec3 wash = vec3(0.0);
  vec3 lt = vec3(0.0);
  float satMul = 1.0;
  for (int i = 0; i < ${MAX_LOCAL}; i++) {
    if (i >= uLocalCount) break;
    float k = localW(i, p, src);
    if (k <= 0.0) continue;
    vec4 b = uLocals[i * ${LV} + 1], e = uLocals[i * ${LV} + 2], cw = uLocals[i * ${LV} + 3];
    float ex = exp2(b.y * k), t = (b.z / 100.0) * k, tn = (e.z / 100.0) * k;
    vec3 w = vec3(exp2(0.9 * t), exp2(-0.5 * tn), exp2(-0.9 * t));
    gm *= ex * w / lum(w);
    satMul *= 1.0 + (b.w / 100.0) * k;
    wash += cw.rgb * k;
    lt += uLocals[i * ${LV} + 5].xyz * k;
  }
  // dodge & burn
  if (uDBOn == 1) {
    vec2 db = texture(uDB, n).rg;
    gm *= exp2(${(DB_EV * DB_STACK).toFixed(2)} * (db.r - db.g));
  }
  float kw = 1.0;
  if (uWide == 1) {
    float mn = min(c.r, min(c.g, c.b));
    if (mn < 0.0) {
      // toward the same luminance until the lowest channel is 0 (kw = what is left of the chroma; floor keeps 1 / kw sane)
      float n = max(lum(c), 0.0);
      kw = max(n / (n - mn), ${WIDE_KMIN.toFixed(2)});
      c = max(n + (c - n) * kw, 0.0);
    }
  }
  vec3 o = grade(c, gm, satMul);
  if (lt != vec3(0.0)) {
    // local tone on the luminance, added to every channel so the colour stays put (applyPixel)
    float l = lum(o);
    o += localTone(l, lt) - l;
  }
  o = clamp(o + wash, 0.0, 1.0);
  if (kw < 1.0) { float y = lum(o); o = y + (o - y) / kw; } // wide gamut: the chroma squeezed out above comes back (may leave 0..1)
  if ((uShow.x > 0.0 && uShow.x < 7.0) || uShow.x >= 15.0) o = mix(vec3(lum(o) * 0.22), o, clamp(showW, 0.0, 1.0));
  if (uBlendI >= 0) o = mix(texelFetch(uBase, ivec2(gl_FragCoord.xy), 0).rgb, o, clamp(localW(uBlendI, p, src), 0.0, 1.0));
  outColor = vec4(o, uHdr == 1 ? hdrG : 1.0);
}`

const FRAG_BLUR = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSrc;
uniform vec2 uStep;
uniform float uSigma;
void main() {
  vec3 acc = vec3(0.0);
  float wsum = 0.0;
  float reach = ceil(uSigma * 3.0);
  for (int i = -16; i <= 16; i++) {
    float f = float(i);
    if (abs(f) > reach) continue;
    float w = exp(-f * f / (2.0 * uSigma * uSigma));
    acc += texture(uSrc, vUv + uStep * f).rgb * w;
    wsum += w;
  }
  outColor = vec4(acc / wsum, 1.0);
}`

const FRAG_COPY = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSrc;
uniform float uHi; // > 0: keep only what's brighter than this (halation's source), fading in up to white
void main() {
  vec4 c = texture(uSrc, vUv);
  outColor = uHi > 0.0 ? vec4(c.rgb * smoothstep(uHi, 1.0, max(c.r, max(c.g, c.b))), 1.0) : c;
}`

// ShotLab video: a decoded frame (8-bit sRGB, as the browser converts it) to linear for the working texture.
const FRAG_FRAME = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSrc;
void main() {
  vec3 c = texture(uSrc, vUv).rgb;
  outColor = vec4(mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)), 1.0);
}`

/** Taps each side of the noise filter (per pass). */
const NR_TAPS = 8

// ShotLab: noise reduction, one direction of a separable joint-bilateral filter on the linear source, before grading.
// Works in sqrt space (roughly even noise across tones). uMode 0 = luminance (small radius, smooths brightness, stops
// at edges); 1 = colour (wide radius, smooths only chroma, edges by brightness so colour doesn't bleed).
const FRAG_NR = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSrc;
uniform vec2 uStep;     // one tap, in texture units, along this pass's direction
uniform float uSigma;   // spatial sigma, in taps
uniform float uRange;   // edge-stopping sigma on brightness (sqrt units)
uniform float uAmount;  // 0..1 mix toward the filtered value
uniform int uMode;
const int N = ${NR_TAPS};
const vec3 W = vec3(0.2126, 0.7152, 0.0722);
void main() {
  vec3 c0 = sqrt(max(texture(uSrc, vUv).rgb, 0.0));
  float y0 = dot(c0, W);
  float acc = 0.0, ws = 0.0;
  vec3 accC = vec3(0.0);
  for (int k = -N; k <= N; k++) {
    vec3 c = sqrt(max(texture(uSrc, vUv + uStep * float(k)).rgb, 0.0));
    float y = dot(c, W);
    float dy = (y - y0) / uRange;
    float w = exp(-0.5 * float(k * k) / (uSigma * uSigma) - 0.5 * dy * dy);
    if (uMode == 0) acc += y * w; else accC += (c - y) * w;
    ws += w;
  }
  vec3 o;
  if (uMode == 0) {
    float y = mix(y0, acc / ws, uAmount);
    o = c0 + (y - y0);
  } else {
    o = y0 + mix(c0 - y0, accC / ws, uAmount);
  }
  o = max(o, 0.0);
  outColor = vec4(o * o, 1.0);
}`


/**
 * ShotLab: the noise filter's reach for an image whose long edge is `long` pixels: spatial sigma (px) of the luminance
 * and colour passes. Relative to the photo's size, so the preview and a full-size export look alike.
 */
export function nrSigmas(luma: number, color: number, long: number): { luma: number; color: number } {
  return { luma: Math.max(0.7, 0.00025 * long) * (0.6 + 0.6 * luma), color: Math.max(1.5, 0.0025 * long * (0.4 + 0.6 * color)) }
}

/**
 * ShotLab: Fast Denoise settings for Amount `a` (0..1) on a photo whose long edge is `long` pixels. `stride` = pixels between
 * the samples of the non-local-means window (1 up to 2048 px, then proportional, so a full-size export looks like the preview);
 * `sigma` = the noise level it assumes (sqrt units); `chroma` / `range` = the colour pass's spatial sigma (px) and edge-stop.
 */
export function fastNr(a: number, long: number): { stride: number; sigma: number; chroma: number; range: number } {
  return { stride: Math.max(1, long / 2048), sigma: 0.004 + 0.04 * a, chroma: Math.max(2, 0.004 * long * (0.5 + a)), range: 0.05 + 0.15 * a }
}

/** Source pixels Fast Denoise reads beyond a pixel (0 when off): the window and patch (3 strides + bilinear slack) plus the colour pass. */
export function fastReach(a: number, long: number): number {
  if (a <= 0) return 0
  const f = fastNr(a, long)
  return Math.ceil(3 * f.stride) + 2 + Math.ceil(3 * f.chroma)
}

/** Source pixels the noise filter reads beyond a pixel (for tile aprons). `fast` = Fast Denoise's amount (0..1). */
export function nrReach(denoise: [number, number], long: number, fast = 0): number {
  const s = nrSigmas(denoise[0], denoise[1], long)
  return Math.ceil(3 * ((denoise[0] > 0 ? s.luma : 0) + (denoise[1] > 0 ? s.color : 0))) + 2 + fastReach(fast, long)
}

// ShotLab: Fast Denoise. Stage 1 (FRAG_NLM_PREP) puts the source in sqrt space with its luminance in alpha; stage 2 (FRAG_NLM) is
// a non-local-means filter: each pixel becomes the average of the 5x5 pixels (spaced uStride apart) around it, weighted by how
// alike their 3x3 luminance patches are, so grain averages out and edges and texture, which only match themselves, stay.
// Stage 3 is the wide colour pass of FRAG_NR (chroma blotches), edges by brightness.
const FRAG_NLM_PREP = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSrc;
void main() {
  vec3 c = sqrt(max(texture(uSrc, vUv).rgb, 0.0));
  outColor = vec4(c, dot(c, vec3(0.2126, 0.7152, 0.0722)));
}`

const FRAG_NLM = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSrc;
uniform vec2 uPx;      // one source pixel, in texture units
uniform float uStride; // pixels between the samples of a patch / search window (grows with the photo, like NR)
uniform float uOff;    // patch distance two equal-noise patches already have (2 sigma^2): not counted
uniform float uInv;    // 1 / softness of the weights
void main() {
  vec2 st = uPx * uStride;
  float p0[9];
  for (int i = 0; i < 9; i++) p0[i] = texture(uSrc, vUv + st * vec2(float(i % 3 - 1), float(i / 3 - 1))).a;
  vec4 c0 = texture(uSrc, vUv);
  vec3 acc = c0.rgb;
  float ws = 1.0;
  for (int j = -2; j <= 2; j++) {
    for (int k = -2; k <= 2; k++) {
      if (j == 0 && k == 0) continue;
      vec2 o = st * vec2(float(k), float(j));
      float d = 0.0;
      for (int i = 0; i < 9; i++) {
        float e = texture(uSrc, vUv + o + st * vec2(float(i % 3 - 1), float(i / 3 - 1))).a - p0[i];
        d += e * e;
      }
      float w = exp(-max(d * (1.0 / 9.0) - uOff, 0.0) * uInv);
      acc += w * texture(uSrc, vUv + o).rgb;
      ws += w;
    }
  }
  vec3 o3 = acc / ws;
  outColor = vec4(o3 * o3, 1.0);
}`

const FRAG_FINAL = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uD;
uniform sampler2D uBs;
uniform sampler2D uBl;
uniform sampler2D uHl; // the large blur of the highlights only (halation)
uniform sampler2D uBm; // the medium blur (texture)
uniform float uTexture;
uniform float uSMask; // sharpen masking 0..1
uniform float uGradPx; // how far apart (pixels) the edge test samples, scaled with the photo so export matches preview
uniform int uWide; // 1 = wide-gamut image: the output is gamut-fitted instead of clipped per channel
uniform int uSpace; // output colour space: 0 sRGB, 1 Display P3 (the canvas, or an export), 2 Adobe RGB, 3 ProPhoto RGB, 4 Gray Gamma 2.2
uniform int uHdr; // 1 = pass the grade's gain (D's alpha) through in alpha
uniform int uClip; // the preview's clipping warning: blown highlights zebra-striped, crushed shadows blue stripes
uniform float uDehaze;
uniform float uLTex[${MAX_LOCAL}];
uniform float uLHaze[${MAX_LOCAL}];
uniform int uDetail;
uniform float uSharpen;
uniform float uClarity;
uniform float uLSharp[${MAX_LOCAL}]; // each area's extra sharpening
uniform float uGlow;
uniform float uHal;
uniform float uFringe;
uniform vec3 uFlare; // amount, light x, y in the final frame
uniform float uFlareS; // size multiplier
uniform vec3 uVig;
uniform vec3 uGrain; // film grain: amount, size, roughness (0..1)
// 7 vignette, 8 sharpen, 9 clarity, 10 glow, 12 halation, 13 fringe, 14 flare (see FRAG_GRADE); 11 paints local y's
// weight red over the photo.
uniform vec4 uShow;
// The working image (linear, before grading; the grade pass's tile): local match colour reads it.
uniform sampler2D uSrc;
// ShotLab geometry: output position (0..1, y down) -> source position. Off = the photo as it is.
uniform int uGeoOn;
uniform mat3 uGeo;
// ShotLab tiles: the grade pass's tile in the whole photo (as in FRAG_GRADE), this canvas's place in the whole output,
// and whether uBl is the whole photo's large blur (shared by every tile) rather than this tile's.
uniform vec4 uTile;
uniform vec4 uOutTile;
uniform int uBlWhole;
// ShotLab: canvas position -> final (cropped) output position, for the vignette when the canvas isn't the final frame.
uniform int uVigOn;
uniform mat3 uVigMap;
// The whole output's size in pixels (the flare's aspect).
uniform vec2 uOutPx;
${COMMON}
// Projective map: divide by z (it is exactly 1 for a plain turn / straighten / crop, so those are unchanged).
vec2 pj(mat3 m, vec2 p) { vec3 q = m * vec3(p, 1.0); return q.xy / q.z; }
// Lens distortion (lensMap in geometry.ts): the last step of the chain, a radial move of the source position.
vec2 lensPos(vec2 p) { return uLens.x == 0.0 ? p : 0.5 + (p - 0.5) * (1.0 - uLens.x * ${LENS_DIST} * lensR2(p)); }
vec2 srcPos(vec2 o) { return uGeoOn == 1 ? lensPos(pj(uGeo, o)) : o; }
vec2 dUv(vec2 img) { vec2 tl = (img - uTile.xy) / uTile.zw; return vec2(tl.x, 1.0 - tl.y); }
// Film grain (grainNoise in grade.ts): an integer PCG hash of whole-output cell coordinates, smooth value noise, two octaves.
uint pcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
float cellNoise(ivec2 i) { return float(pcg(uint(i.x) + pcg(uint(i.y))) >> 8u) / 16777216.0 * 2.0 - 1.0; }
float valueNoise(vec2 p) {
  vec2 f = floor(p), t = smoothstep(0.0, 1.0, p - f);
  ivec2 i = ivec2(f);
  return mix(mix(cellNoise(i), cellNoise(i + ivec2(1, 0)), t.x), mix(cellNoise(i + ivec2(0, 1)), cellNoise(i + ivec2(1, 1)), t.x), t.y);
}
// u: output position in long-edge units (output pixels / the output's long edge), so every size and tile agrees.
float grainNoise(vec2 u, float size, float rough) {
  float k = 1.0 / (0.0012 + 0.0028 * size), w = 0.6 * rough;
  return (valueNoise(u * k) * (1.0 - w) + valueNoise(u * k * 2.0 + vec2(17.3, 5.1)) * w) * 1.7;
}
// Lens flare light at final-frame position v (flareLight in grade.ts).
float ghost(vec2 v, vec2 lp, float aspect, float t, float rad, float sz) {
  return 0.14 * (1.0 - smoothstep(rad * 0.7, rad, length((v - (lp + (0.5 - lp) * t)) * vec2(aspect, 1.0)) / sz));
}
vec3 flareLight(vec2 v, float aspect, vec2 lp, float sz) {
  vec2 d = (v - lp) * vec2(aspect, 1.0) / sz;
  float d2 = dot(d, d);
  float core = exp(-d2 / (2.0 * 0.05 * 0.05)) + 0.35 * exp(-sqrt(d2) / 0.25);
  float streak = 0.3 * exp(-d.y * d.y / (2.0 * 0.006 * 0.006)) * exp(-abs(d.x) / 0.5);
  vec3 f = (core + streak) * vec3(1.0, 0.82, 0.6);
${FLARE_GHOSTS.map(([t, r, c]) => `  f += vec3(${c.map((v) => v.toFixed(3)).join(', ')}) * ghost(v, lp, aspect, ${t.toFixed(3)}, ${r.toFixed(3)}, sz);`).join('\n')}
  return f;
}
vec3 srgbDec(vec3 v) { return sign(v) * mix(abs(v) / 12.92, pow((abs(v) + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), abs(v))); }
vec3 srgbEnc(vec3 v) { return sign(v) * mix(abs(v) * 12.92, 1.055 * pow(abs(v), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), abs(v))); }
// Brings a display colour (sRGB encoded, may be outside 0..1) into 0..1 by moving it toward its own grey (gamutFit in grade.ts);
// colours already inside are untouched. On the P3 canvas the same, after converting to P3 primaries.
vec3 outGamut(vec3 c) {
  if (uSpace > 0) {
    // linear sRGB (signed: wide colours may be negative) -> the space's primaries -> its transfer curve
    vec3 l = srgbDec(c);
    if (uSpace == 1) c = srgbEnc(mat3(${colMajor(P3_FROM_SRGB).map((v) => v.toFixed(7)).join(', ')}) * l);
    else if (uSpace == 2) { l = mat3(${colMajor(ADOBE_FROM_SRGB).map((v) => v.toFixed(7)).join(', ')}) * l; c = sign(l) * pow(abs(l), vec3(${(1 / ADOBE_GAMMA).toFixed(8)})); }
    else if (uSpace == 3) {
      l = mat3(${colMajor(PROPHOTO_FROM_SRGB).map((v) => v.toFixed(7)).join(', ')}) * l;
      c = sign(l) * mix(pow(abs(l), vec3(${(1 / 1.8).toFixed(8)})), abs(l) * 16.0, step(abs(l), vec3(${(1 / 512).toFixed(9)})));
    } else c = vec3(pow(clamp(lum(l), 0.0, 1.0), ${(1 / GRAY_GAMMA).toFixed(8)})); // luminance first, then the grey curve
  }
  if (uWide == 0) return clamp(c, 0.0, 1.0);
  float y = clamp(lum(c), 0.0, 1.0), t = 1.0;
  vec3 hi = max(c - y, 1e-9), lo = max(y - c, 1e-9);
  if (max(c.r, max(c.g, c.b)) > 1.0) t = min(t, min(c.r > 1.0 ? (1.0 - y) / hi.r : 1.0, min(c.g > 1.0 ? (1.0 - y) / hi.g : 1.0, c.b > 1.0 ? (1.0 - y) / hi.b : 1.0)));
  if (min(c.r, min(c.g, c.b)) < 0.0) t = min(t, min(c.r < 0.0 ? y / lo.r : 1.0, min(c.g < 0.0 ? y / lo.g : 1.0, c.b < 0.0 ? y / lo.b : 1.0)));
  return clamp(y + (c - y) * t, 0.0, 1.0);
}
void main() {
  vec2 o = uOutTile.xy + vec2(vUv.x, 1.0 - vUv.y) * uOutTile.zw; // output coordinates, y down
  vec2 img = srcPos(o); // source image coordinates, y down
  if (img.x < 0.0 || img.y < 0.0 || img.x > 1.0 || img.y > 1.0) { outColor = vec4(0.05, 0.05, 0.05, 1.0); return; }
  vec2 uv = dUv(img);
  vec3 c = texture(uD, uv).rgb;
  vec3 src = texture(uSrc, (img - uTile.xy) / uTile.zw).rgb;
  float showW = 0.0;
  // ShotLab: the final (cropped) frame's position, and its map back to the canvas, for the post-crop effects
  vec2 vo = uVigOn == 1 ? pj(uVigMap, o) : o;
  mat3 toCanvas = uVigOn == 1 ? inverse(uVigMap) : mat3(1.0);
  // Fringe: red sampled nearer the frame's centre, blue farther out, by a share of the distance growing with its square.
  // Taken from the graded image and added after the detail steps, so sharpening doesn't double it.
  float fr = dot(vo - 0.5, vo - 0.5) * 2.0; // 0 at the centre, 1 in the corners
  vec2 fd = vec2(0.0);
  if (uFringe > 0.0) {
    vec2 dv = (vo - 0.5) * uFringe * 0.008 * fr;
    fd = vec2(texture(uD, dUv(srcPos(pj(toCanvas, vo - dv)))).r - c.r, texture(uD, dUv(srcPos(pj(toCanvas, vo + dv)))).b - c.b);
  }
  if (uShow.x == 13.0) showW = fr;
  if (uDetail == 1) {
    vec2 wuv = uBlWhole == 1 ? vec2(img.x, 1.0 - img.y) : uv;
    vec3 bs = texture(uBs, uv).rgb, bl = texture(uBl, wuv).rgb;
    float hal = clamp(lum(texture(uHl, wuv).rgb) * 3.0, 0.0, 1.0);
    float y0 = lum(c), mid0 = 1.0 - (2.0 * y0 - 1.0) * (2.0 * y0 - 1.0);
    if (uShow.x == 8.0) showW = clamp(length(c - bs) * 14.0, 0.0, 1.0);
    else if (uShow.x == 9.0) showW = clamp(length(c - bl) * 5.0 * mid0, 0.0, 1.0);
    else if (uShow.x == 10.0) showW = smoothstep(0.45, 0.95, lum(bl));
    else if (uShow.x == 12.0) showW = hal;
    float cl = uClarity, blur = 0.0, shp = uSharpen, tx = uTexture, dh = uDehaze;
    for (int i = 0; i < ${MAX_LOCAL}; i++) {
      if (i >= uLocalCount) break;
      float k = localW(i, img * uSize, src);
      vec4 e = uLocals[i * ${LV} + 2];
      cl += (e.x / 100.0) * k;
      blur += (e.y / 100.0) * k;
      shp += uLSharp[i] * k;
      tx += uLTex[i] * k;
      dh += uLHaze[i] * k;
    }
    float y = lum(c), mid = 1.0 - (2.0 * y - 1.0) * (2.0 * y - 1.0);
    // sharpen masking: only where there's an edge (the luminance gradient over a size-scaled step)
    float smk = 1.0;
    if (uSMask > 0.0 || uShow.x == 20.0) {
      vec2 st = uGradPx / vec2(textureSize(uD, 0));
      float gx = lum(texture(uD, uv + vec2(st.x, 0.0)).rgb) - lum(texture(uD, uv - vec2(st.x, 0.0)).rgb);
      float gy = lum(texture(uD, uv + vec2(0.0, st.y)).rgb) - lum(texture(uD, uv - vec2(0.0, st.y)).rgb);
      float t0 = uSMask * 0.14;
      smk = uSMask > 0.0 ? smoothstep(t0 * 0.4, t0 + 0.02, length(vec2(gx, gy))) : 1.0;
      if (uShow.x == 20.0) showW = smk;
    }
    c += shp * smk * 1.5 * (c - bs) + cl * 0.8 * mid * (c - bl);
    // texture: the band between the finest grain (bs) and a medium blur, so it lifts skin and muscle detail, not noise
    if (tx != 0.0) c += tx * 1.6 * (bs - texture(uBm, uv).rgb);
    // dehaze: the local veil (the darkest channel of the large blur) taken out, then a little colour back; negative adds it
    if (dh > 0.0) {
      float a = clamp(dh * 0.9 * min(bl.r, min(bl.g, bl.b)), 0.0, 0.85);
      c = max((c - a) / (1.0 - a), 0.0);
      c = mix(vec3(lum(c)), c, 1.0 + 0.3 * dh);
    } else if (dh < 0.0) {
      c = mix(c, vec3(lum(bl)) * 0.55 + 0.35, -dh * 0.45);
    }
    c = mix(c, bl, min(1.0, blur));
    if (uGlow > 0.0) {
      float k = uGlow * smoothstep(0.45, 0.95, lum(bl)) * 0.9;
      c = 1.0 - (1.0 - c) * (1.0 - clamp(bl, 0.0, 1.0) * k);
    }
    if (uHal > 0.0) {
      // Halation: the highlights' halo screened back in red-orange (finishPixel)
      float k = uHal * hal;
      c = 1.0 - (1.0 - c) * (1.0 - vec3(${HALATION.map((v) => v.toFixed(3)).join(', ')}) * k);
    }
  }
  c.rb += fd;
  if (uFlare.x > 0.0 || uShow.x == 14.0) {
    // in final-frame units, so preview, export and every tile agree; the aspect from the frame's size on the canvas
    vec2 ax = (toCanvas * vec3(1.0, 0.0, 0.0)).xy * uOutPx, ay = (toCanvas * vec3(0.0, 1.0, 0.0)).xy * uOutPx;
    vec3 f = flareLight(vo, length(ax) / length(ay), uFlare.yz, uFlareS);
    if (uShow.x == 14.0) showW = clamp(lum(f), 0.0, 1.0);
    c = 1.0 - (1.0 - c) * (1.0 - clamp(f * uFlare.x, 0.0, 1.0));
  }
  if (uVig.x != 0.0 || uShow.x == 7.0) {
    vec2 d = (vo - 0.5) * 2.0; // ShotLab: post-crop vignette (follows the final frame, whatever the canvas shows)
    float rr = sqrt(dot(d, d) / 2.0);
    float e = smoothstep(uVig.y, min(1.4, uVig.y + max(0.05, uVig.z)), rr);
    if (uShow.x == 7.0) showW = e;
    if (uVig.x != 0.0) c = uVig.x < 0.0 ? c * (1.0 + uVig.x * e) : c + (1.0 - c) * uVig.x * e;
  }
  if (uGrain.x > 0.0) {
    // Film grain last (after tone, colour and the other effects), from the whole output's position, mostly in the midtones.
    float y = lum(c);
    c += grainNoise(o * uOutPx / max(uOutPx.x, uOutPx.y), uGrain.y, uGrain.z) * uGrain.x * 0.12 * (0.33 + 0.67 * (1.0 - (2.0 * y - 1.0) * (2.0 * y - 1.0)));
  }
  c = outGamut(c);
  if (uShow.x >= 7.0 && uShow.x < 15.0 && uShow.x != 11.0) c = mix(vec3(lum(c) * 0.22), c, showW);
  // sharpen masking's view: where sharpening goes, white on black (as Lightroom's)
  if (uShow.x == 20.0) c = vec3(showW);
  if (uClip == 1) {
    // zebra stripes (as a camera's): blown highlights black and white, crushed shadows blue; red stays for masks
    float hi = max(c.r, max(c.g, c.b)), zebra = step(0.5, fract((gl_FragCoord.x + gl_FragCoord.y) / 10.0));
    if (hi >= 0.996) c = mix(vec3(0.08), vec3(1.0), zebra);
    else if (hi <= 0.006) c = mix(vec3(0.02, 0.04, 0.12), vec3(0.22, 0.45, 0.9), zebra);
  }
  if (uShow.x == 11.0) {
    // one local's final weight in red, the rest untouched (while it's moved or resized)
    int li = int(uShow.y + 0.5);
    float k = li >= 0 && li < uLocalCount ? localW(li, img * uSize, src) : 0.0;
    // uShow.z picks the overlay: 0 red, 1 green, 2 blue, 3 black and white (the mask alone, the photo hidden)
    int mc = int(uShow.z + 0.5);
    if (mc == 3) c = vec3(k);
    else c = mix(c, mc == 1 ? vec3(0.10, 0.74, 0.30) : mc == 2 ? vec3(0.16, 0.36, 0.92) : vec3(0.80, 0.09, 0.15), 0.62 * k);
  }
  outColor = vec4(c, uHdr == 1 ? texture(uD, uv).a : 1.0);
}`

/** Half-float bits for a 0..1+ value (no NaN/inf handling needed for image data). */
const f32 = new Float32Array(1)
const u32 = new Uint32Array(f32.buffer)
function toHalf(v: number): number {
  f32[0] = v
  const x = u32[0], sign = (x >>> 16) & 0x8000
  const e = ((x >>> 23) & 0xff) - 127 + 15
  const m = x & 0x7fffff
  if (e <= 0) return sign | (e < -10 ? 0 : (m | 0x800000) >> (1 - e + 13))
  if (e >= 31) return sign | 0x7c00
  return sign | (e << 10) | (m >> 13)
}

/** `half` holds linear values already multiplied by `headroom` (1 = nothing above white; a RAW's is 4). */
export interface Working {
  width: number
  height: number
  raw: boolean
  /** Always linear sRGB, signed: a wide-gamut (space 1) image is converted on parse, keeping the negatives that mean 'outside sRGB'. */
  half: Uint16Array
  headroom: number
  /** What the file held (0 = sRGB, 1 = Rec.2020): 1 tells the grade the half floats may be negative (outside sRGB). */
  space?: number
}

/**
 * Parses a working image into half floats for the GPU. 'SDW1': u32 w, h, raw, then u16 linear RGB (headroom 1).
 * 'SDW2': u32 w, h, raw, f32 headroom, u32 space (0 = linear sRGB, 1 = linear Rec.2020), then the u16 data; the half floats
 * are value x headroom (a power of two, so the scale is exact). Space 1 is converted to linear sRGB here (unclipped).
 */
export function parseWorking(buf: ArrayBuffer): Working {
  const dv = new DataView(buf)
  const tag = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3))
  if (tag !== 'SDW1' && tag !== 'SDW2') throw new Error('Bad working image')
  const width = dv.getUint32(4, true), height = dv.getUint32(8, true), raw = dv.getUint32(12, true) === 1
  const v2 = tag === 'SDW2'
  const headroom = v2 ? dv.getFloat32(16, true) : 1, space = v2 ? dv.getUint32(20, true) : 0
  const src = new Uint16Array(buf, v2 ? 24 : 16, width * height * 3)
  const lut = new Uint16Array(65536)
  for (let i = 0; i < 65536; i++) lut[i] = toHalf((i / 65535) * headroom)
  const half = new Uint16Array(src.length)
  if (space === 1) {
    // Rec.2020 -> linear sRGB, not clipped (negative = outside sRGB), once here so the GPU stages stay in sRGB terms
    const f = new Float32Array(65536), M = REC2020_TO_SRGB, k = headroom / 65535
    for (let i = 0; i < 65536; i++) f[i] = i * k
    for (let i = 0; i < src.length; i += 3) {
      const r = f[src[i]!]!, g = f[src[i + 1]!]!, b = f[src[i + 2]!]!
      half[i] = toHalf(M[0]! * r + M[1]! * g + M[2]! * b)
      half[i + 1] = toHalf(M[3]! * r + M[4]! * g + M[5]! * b)
      half[i + 2] = toHalf(M[6]! * r + M[7]! * g + M[8]! * b)
    }
  } else for (let i = 0; i < src.length; i++) half[i] = lut[src[i]]
  return { width, height, raw, half, headroom, space }
}

/** A smaller copy (nearest sample), for the looks gallery's thumbnails. */
export function shrinkWorking(w: Working, edge: number): Working {
  const k = Math.max(1, Math.max(w.width, w.height) / edge)
  const width = Math.max(1, Math.round(w.width / k)), height = Math.max(1, Math.round(w.height / k))
  const half = new Uint16Array(width * height * 3)
  for (let y = 0; y < height; y++) {
    const sy = Math.min(w.height - 1, Math.floor((y + 0.5) * k))
    for (let x = 0; x < width; x++) {
      const sx = Math.min(w.width - 1, Math.floor((x + 0.5) * k)), si = (sy * w.width + sx) * 3, di = (y * width + x) * 3
      half[di] = w.half[si]
      half[di + 1] = w.half[si + 1]
      half[di + 2] = w.half[si + 2]
    }
  }
  return { width, height, raw: w.raw, half, headroom: w.headroom, space: w.space }
}

interface Target { tex: WebGLTexture; fb: WebGLFramebuffer; w: number; h: number }

export class GradeGL {
  private gl: WebGL2RenderingContext
  private progs: Record<'grade' | 'blur' | 'copy' | 'final' | 'nr' | 'nlmPrep' | 'nlm', WebGLProgram>
  /** setFrame state: the RGBA8 upload texture, the framebuffer that makes `img` a half-float target, the sizes they are allocated for. */
  private frameP: WebGLProgram | null = null
  private compile: (vert: string, frag: string) => WebGLProgram
  private frame: { tex: WebGLTexture; fb: WebGLFramebuffer; sw: number; sh: number; w: number; h: number } | null = null
  /** ShotLab noise reduction: float targets (needs EXT_color_buffer_float), made on first use. */
  private nrT: { a: Target; b: Target } | null = null
  private floatOK = false
  private u = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>()
  private img: WebGLTexture
  private tone: WebGLTexture
  private db: WebGLTexture
  private dbOn = false
  private targets: (Record<'d' | 'bsTmp' | 'bs' | 'q' | 'blTmp' | 'bl' | 'hl', Target> & { d2?: Target; mq?: Target; mTmp?: Target; bm?: Target }) | null = null
  private size = { w: 0, h: 0 }
  /** Headroom of the uploaded image (Working.headroom): above 1 the grade uses the headroom shoulder. */
  private headroom = 1
  /** The uploaded image is wide gamut (Working.space 1): the grade squeezes / widens chroma and the passes keep float targets. */
  private wide = false
  /** Output Display P3 (set by enableP3 for the editor canvas, or directly for a P3 export); false = sRGB. */
  p3 = false
  /** Output colour space of an export (OUT_SPACE_ID: 0 sRGB, 1 P3, 2 Adobe RGB, 3 ProPhoto, 4 gray); the P3 canvas overrides it. */
  outSpace = 0
  /** Gain-map export: the grade also records how much its highlight shoulder dimmed each pixel (read with readHdr; needs `deep`). */
  hdr = false
  private qDiv = 4
  // ShotLab tiles (see setTile / captureWholeBlur): null / whole-photo defaults draw exactly as before.
  private whole: { w: number; h: number } | null = null
  private tileSrc: [number, number, number, number] = [0, 0, 1, 1]
  private tileOut: [number, number, number, number] = [0, 0, 1, 1]
  private blWhole: Target | null = null
  private hlWhole: Target | null = null
  /** ShotLab 16-bit export: when set before setImage, the passes render to half-float targets and the final pass to an
   *  RGBA16F target read by readPixels16 (needs EXT_color_buffer_float; without it readPixels16 widens the 8-bit canvas). */
  deep = false
  private outT: Target | null = null
  /** "Show what this affects" mode for the preview (see uShow and SHOW_MODES): [mode, hue], or [11, i] to paint the
   *  weight of local i (its index among the visible locals: recipe.local without the `off` ones). */
  show: [number, number] = [0, 0]
  /** The area mask overlay's colour in show mode 11: 0 red, 1 green, 2 blue, 3 black and white (the mask alone). */
  maskColour = 0
  /** The preview's clipping warning (blown highlights red, crushed shadows blue); never set for an export. */
  clip = false
  // Stop at edges: masks cut from the last whole-photo image (setImage outside tiles), one texture layer per local,
  // re-cut only when a local's geometry or match changes (edgeKeys per layer, edgeCache by key).
  private edgeTex: WebGLTexture
  private edgeSrc: Working | null = null
  private grid: Grid | null = null
  private gridId = 0
  private edgeKeys: string[] = []
  private edgeCache = new Map<string, Uint8Array>()

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false })
    if (!gl) throw new Error('WebGL2 is not available')
    this.gl = gl
    const sh = (type: number, src: string): WebGLShader => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader error')
      return s
    }
    const prog = (vert: string, frag: string): WebGLProgram => {
      const p = gl.createProgram()!
      gl.attachShader(p, sh(gl.VERTEX_SHADER, vert))
      gl.attachShader(p, sh(gl.FRAGMENT_SHADER, frag))
      gl.bindAttribLocation(p, 0, 'aPos')
      gl.linkProgram(p)
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link error')
      return p
    }
    this.compile = prog
    this.progs = { grade: prog(VERT_FLIP, FRAG_GRADE), blur: prog(VERT, FRAG_BLUR), copy: prog(VERT, FRAG_COPY), final: prog(VERT, FRAG_FINAL), nr: prog(VERT, FRAG_NR), nlmPrep: prog(VERT, FRAG_NLM_PREP), nlm: prog(VERT, FRAG_NLM) }
    this.floatOK = !!gl.getExtension('EXT_color_buffer_float')
    const vb = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, vb)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    this.img = gl.createTexture()!
    this.tone = gl.createTexture()!
    this.db = gl.createTexture()!
    // A 1x1 black mask until strokes exist, so the sampler is always complete.
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, this.db)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]))
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    this.edgeTex = gl.createTexture()!
    this.edgeLayers(1, 1)
  }

  /** (Re)allocates the edge masks at w x h, every layer open (255) until a local cuts its own. */
  private edgeLayers(w: number, h: number): void {
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE0 + EDGE_UNIT)
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.edgeTex)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.R8, w, h, MAX_LOCAL, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(w * h * MAX_LOCAL).fill(255))
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    this.edgeKeys = []
  }

  /** Cuts (or takes from the cache) and uploads the stop-at-edges mask of every local that has it on. */
  private updateEdges(p: Prepared): void {
    const gl = this.gl, L = p.locals
    for (let i = 0; i < p.localCount; i++) {
      const o = i * LOCAL_STRIDE
      if (L[o + 23] < 0.5 || !this.edgeSrc) continue
      // all the mask depends on: position, radius, feather, invert, stretch, angle, match
      const am = p.areas?.[i]
      const key = `${this.gridId}:${[0, 1, 2, 3, 4, 11, 15, 16, 17, 18, 19].map((j) => L[o + j]).join(',')}${am ? JSON.stringify(am) : ''}${maskUsesSeg(am) ? `:seg${SEG.ver}` : ''}`
      if (this.edgeKeys[i] === key) continue
      if (!this.grid) {
        // 512 cells on the long side: fine enough for a selected area's edge, still quick to flood
        this.grid = gridOf(workingSampler(this.edgeSrc), this.edgeSrc.width, this.edgeSrc.height, 512)
        this.edgeLayers(this.grid.w, this.grid.h)
      }
      let m = this.edgeCache.get(key)
      if (!m) {
        if (this.edgeCache.size >= 64) this.edgeCache.clear()
        this.edgeCache.set(key, (m = edgeMask(p, i, this.grid)))
      }
      gl.activeTexture(gl.TEXTURE0 + EDGE_UNIT)
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.edgeTex)
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, this.grid.w, this.grid.h, 1, gl.RED, gl.UNSIGNED_BYTE, m)
      this.edgeKeys[i] = key
    }
  }

  /** How strongly visible local `i` covers the point (u, v) of the photo (0..1, y down): its shape times its mask as last
   *  cut (match colour left out). For picking an area by tapping it. */
  areaWeight(p: Prepared, i: number, u: number, v: number): number {
    if (i < 0 || i >= p.localCount) return 0
    const { w, h } = this.size
    let k = radialMask(p, i, u * w, v * h, w, h)
    if (k > 0 && p.locals[i * LOCAL_STRIDE + 23] > 0.5) {
      const m = this.edgeCache.get(this.edgeKeys[i] ?? ''), g = this.grid
      k = m && g ? k * (m[Math.min(g.h - 1, Math.max(0, Math.floor(v * g.h))) * g.w + Math.min(g.w - 1, Math.max(0, Math.floor(u * g.w)))] / 255) : 0
    }
    return k
  }

  /** Dodge (R) and burn (G) masks, any size (they're soft), or null for none. */
  setMask(mask: { data: Uint8Array; w: number; h: number } | null): void {
    const gl = this.gl
    this.dbOn = !!mask
    if (!mask) return
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, this.db)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, mask.w, mask.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, mask.data)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  }

  private loc(p: WebGLProgram, name: string): WebGLUniformLocation | null {
    let m = this.u.get(p)
    if (!m) this.u.set(p, (m = new Map()))
    if (!m.has(name)) m.set(name, this.gl.getUniformLocation(p, name))
    return m.get(name)!
  }

  /** Display P3 canvas, where the screen can show it and the browser lets WebGL pick the colour space. Returns whether it is on. */
  enableP3(): boolean {
    const gl = this.gl as WebGL2RenderingContext & { drawingBufferColorSpace?: string }
    if (!('drawingBufferColorSpace' in gl) || typeof matchMedia === 'undefined' || !matchMedia('(color-gamut: p3)').matches) return false
    gl.drawingBufferColorSpace = 'display-p3'
    return (this.p3 = true)
  }

  private target(w: number, h: number, float = false): Target {
    const gl = this.gl
    const tex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, tex)
    if (float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null)
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    const fb = gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
    return { tex, fb, w, h }
  }

  private freeTargets(): void {
    if (this.nrT) {
      for (const t of [this.nrT.a, this.nrT.b]) {
        this.gl.deleteTexture(t.tex)
        this.gl.deleteFramebuffer(t.fb)
      }
      this.nrT = null
    }
    if (!this.targets) return
    for (const t of Object.values(this.targets)) {
      if (t === this.blWhole || t === this.hlWhole) continue // kept for the tiles (captureWholeBlur)
      this.gl.deleteTexture(t.tex)
      this.gl.deleteFramebuffer(t.fb)
    }
    this.targets = null
  }

  setImage(w: Working): void {
    const gl = this.gl
    this.size = { w: w.width, h: w.height }
    this.headroom = w.headroom ?? 1
    this.wide = w.space === 1
    if (!this.whole) {
      // a whole photo (not a tile): the source of the stop-at-edges masks, cut lazily on the first draw that needs one
      this.edgeSrc = w
      this.grid = null
      this.gridId++
      this.edgeKeys = []
      this.edgeCache.clear()
    }
    this.canvas.width = w.width
    this.canvas.height = w.height
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.img)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB16F, w.width, w.height, 0, gl.RGB, gl.HALF_FLOAT, w.half)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    if (this.frame) (gl.deleteTexture(this.frame.tex), gl.deleteFramebuffer(this.frame.fb)) // img is a plain RGB16F texture again
    this.frame = null
    this.allocTargets(w.width, w.height)
  }

  /** (Re)creates the working render targets for a w x h image. */
  private allocTargets(width: number, height: number): void {
    this.freeTargets()
    const w = { width, height }
    // ShotLab: the large blur runs on a reduced copy whose size keeps its sigma under the blur shader's cap (5.3px),
    // so clarity and glow look the same on a full-size export as on the 2048px preview (where this stays /4).
    this.qDiv = Math.max(4, Math.ceil((SIGMA_LARGE * Math.max(w.width, w.height)) / 5.3))
    const qw = Math.max(1, Math.round(w.width / this.qDiv)), qh = Math.max(1, Math.round(w.height / this.qDiv))
    const f = (this.deep || this.wide) && this.floatOK
    this.targets = {
      d: this.target(w.width, w.height, f),
      bsTmp: this.target(w.width, w.height, f),
      bs: this.target(w.width, w.height, f),
      q: this.target(qw, qh, f),
      blTmp: this.target(qw, qh, f),
      bl: this.target(qw, qh, f),
      hl: this.target(qw, qh, f)
    }
  }

  /**
   * ShotLab video: the next image is a decoded frame, uploaded straight to the GPU (no CPU readback, no per-frame
   * reallocation: the textures and render targets are kept while the size stays the same) and converted from 8-bit
   * sRGB to linear in a pass, so it grades exactly like setImage of the same picture. `o` is the working size (a frame of
   * another size is scaled down with mipmaps); `edges` (optional, same object each call) feeds the stop-at-edges masks, which
   * are then cut once instead of per frame. Needs float render targets (throws without; use the CPU path then).
   */
  setFrame(src: TexImageSource | VideoFrame, o: { width: number; height: number; edges?: Working }): void {
    if (!this.floatOK) throw new Error('setFrame needs EXT_color_buffer_float')
    const gl = this.gl, { width: w, height: h } = o
    const s = src as { displayWidth?: number; displayHeight?: number; videoWidth?: number; videoHeight?: number; width?: number; height?: number }
    const sw = s.displayWidth ?? s.videoWidth ?? s.width ?? w, sh = s.displayHeight ?? s.videoHeight ?? s.height ?? h
    const f0 = this.frame
    if (!f0 || f0.w !== w || f0.h !== h) {
      // working-size half-float `img` (a render target here), plus the reallocated targets for the grade
      this.size = { w, h }
      this.headroom = 1
      this.wide = false
      this.canvas.width = w
      this.canvas.height = h
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, this.img)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      const fb = f0?.fb ?? gl.createFramebuffer()!
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.img, 0)
      this.allocTargets(w, h)
      this.frame = { tex: f0?.tex ?? gl.createTexture()!, fb, sw: 0, sh: 0, w, h }
    }
    const f = this.frame!
    if ((o.edges ?? null) !== this.edgeSrc && !this.whole) {
      this.edgeSrc = o.edges ?? null
      this.grid = null
      this.gridId++
      this.edgeKeys = []
      this.edgeCache.clear()
    }
    const down = sw > w || sh > h
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, f.tex)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    if (f.sw !== sw || f.sh !== sh) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src as TexImageSource)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, down ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      f.sw = sw
      f.sh = sh
    } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, src as TexImageSource)
    if (down) gl.generateMipmap(gl.TEXTURE_2D)
    const p = (this.frameP ??= this.compile(VERT, FRAG_FRAME))
    gl.useProgram(p)
    gl.bindFramebuffer(gl.FRAMEBUFFER, f.fb)
    gl.viewport(0, 0, w, h)
    gl.uniform1i(this.loc(p, 'uSrc'), 0)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  private pass(prog: WebGLProgram, to: Target | null, inputs: WebGLTexture[], names: string[]): void {
    const gl = this.gl
    gl.useProgram(prog)
    gl.bindFramebuffer(gl.FRAMEBUFFER, to ? to.fb : null)
    gl.viewport(0, 0, to ? to.w : this.canvas.width, to ? to.h : this.canvas.height)
    inputs.forEach((t, i) => {
      gl.activeTexture(gl.TEXTURE0 + i)
      gl.bindTexture(gl.TEXTURE_2D, t)
      gl.uniform1i(this.loc(prog, names[i]), i)
    })
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  private blur(src: Target, tmp: Target, out: Target, sigma: number): void {
    const gl = this.gl, p = this.progs.blur
    gl.useProgram(p)
    gl.uniform1f(this.loc(p, 'uSigma'), Math.min(5.3, Math.max(0.5, sigma)))
    gl.uniform2f(this.loc(p, 'uStep'), 1 / src.w, 0)
    this.pass(p, tmp, [src.tex], ['uSrc'])
    gl.uniform2f(this.loc(p, 'uStep'), 0, 1 / tmp.h)
    this.pass(p, out, [tmp.tex], ['uSrc'])
  }

  private shared(prog: WebGLProgram, p: Prepared): void {
    const gl = this.gl
    const s = this.whole ?? this.size // radials and spots live in whole-photo pixels
    gl.uniform2f(this.loc(prog, 'uSize'), s.w, s.h)
    gl.uniform4f(this.loc(prog, 'uLens'), p.lens[0], p.lens[1], p.lens[2], p.lens[3])
    gl.uniform4fv(this.loc(prog, 'uLocals'), p.locals)
    gl.uniform1i(this.loc(prog, 'uLocalCount'), p.localCount)
    gl.activeTexture(gl.TEXTURE0 + EDGE_UNIT)
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.edgeTex)
    gl.uniform1i(this.loc(prog, 'uEdge'), EDGE_UNIT)
  }

  /**
   * ShotLab tiles: the image set next (setImage) is the `src` part of a `whole` photo, and the canvas is the `out` part
   * of the whole output (both x, y, w, h normalised, y down). null goes back to drawing the whole photo.
   */
  setTile(t: { whole: { w: number; h: number }; src: [number, number, number, number]; out: [number, number, number, number] } | null): void {
    this.whole = t ? t.whole : null
    this.tileSrc = t ? t.src : [0, 0, 1, 1]
    this.tileOut = t ? t.out : [0, 0, 1, 1]
  }

  /**
   * ShotLab tiles: grade `small` (the whole photo, reduced to preview size) and keep its large blur, which every tile's
   * clarity and glow then sample, so they match across tiles (a per-tile blur would show seams).
   */
  captureWholeBlur(small: Working, p: Prepared): void {
    this.releaseWholeBlur()
    this.setTile(null)
    this.setImage(small)
    this.gradeAll(p)
    const t = this.targets!
    this.largeBlurs(p, Math.max(small.width, small.height))
    this.blWhole = t.bl
    this.hlWhole = t.hl
  }

  releaseWholeBlur(): void {
    for (const b of [this.blWhole, this.hlWhole]) {
      if (b && !Object.values(this.targets ?? {}).includes(b)) {
        this.gl.deleteTexture(b.tex)
        this.gl.deleteFramebuffer(b.fb)
      }
    }
    this.blWhole = this.hlWhole = null
  }

  /** The large blur of D (clarity, glow, local blur) and, with halation, of its highlights only, on the reduced copy. */
  private largeBlurs(p: Prepared, long: number): void {
    const gl = this.gl, t = this.targets!, c = this.progs.copy, sigma = (SIGMA_LARGE * long) / this.qDiv
    const run = (hi: number, out: Target): void => {
      gl.useProgram(c)
      gl.uniform1f(this.loc(c, 'uHi'), hi)
      this.pass(c, t.q, [t.d.tex], ['uSrc'])
      this.blur(t.q, t.blTmp, out, sigma)
    }
    run(0, t.bl)
    if (p.halation > 0) run(HALATION_HI, t.hl)
  }

  /** Texture's medium blur of the graded image, on a copy reduced so its sigma stays under the blur shader's cap (as the
   *  large blur), so a full-size export matches the preview. */
  private mediumBlur(long: number): void {
    const gl = this.gl, t = this.targets!, c = this.progs.copy, sigma = SIGMA_MED * long
    const div = Math.max(1, Math.ceil(sigma / 4)), w = Math.max(1, Math.round(t.d.w / div)), h = Math.max(1, Math.round(t.d.h / div))
    if (!t.mq || t.mq.w !== w || t.mq.h !== h) {
      for (const x of [t.mq, t.mTmp, t.bm]) if (x) (gl.deleteTexture(x.tex), gl.deleteFramebuffer(x.fb))
      const f = (this.deep || this.wide) && this.floatOK
      t.mq = this.target(w, h, f)
      t.mTmp = this.target(w, h, f)
      t.bm = this.target(w, h, f)
    }
    gl.useProgram(c)
    gl.uniform1f(this.loc(c, 'uHi'), 0)
    this.pass(c, t.mq, [t.d.tex], ['uSrc'])
    this.blur(t.mq, t.mTmp!, t.bm!, Math.max(0.6, sigma / div))
  }

  /** The canvas as RGBA, top row first (for stitching tiles). */
  readPixels(): Uint8Array {
    const gl = this.gl, w = this.canvas.width, h = this.canvas.height
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    const px = new Uint8Array(w * h * 4)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px)
    const row = w * 4, out = new Uint8Array(px.length)
    for (let y = 0; y < h; y++) out.set(px.subarray((h - 1 - y) * row, (h - y) * row), y * row)
    return out
  }

  /** Draws the graded photo. ShotLab: `view` (geometry.ts) turns, mirrors, straightens and crops it at output;
   *  the canvas takes the output's size, or `out` when drawing one tile of it. */
  draw(p: Prepared, view: GeoView | null = null, out?: { w: number; h: number }, vig: Float32Array | null = null): void {
    if (!this.size.w || !this.targets) return
    const ow = out ? out.w : view ? view.w : this.size.w, oh = out ? out.h : view ? view.h : this.size.h
    if (this.canvas.width !== ow || this.canvas.height !== oh) {
      this.canvas.width = ow
      this.canvas.height = oh
    }
    const gl = this.gl, t = this.targets, ws = this.whole ?? this.size, long = Math.max(ws.w, ws.h)
    // 0. noise reduction (ShotLab), then 1. grade
    const src = this.denoised(p, long)
    this.gradeAll(p, src)
    // 2. blurred copies for detail (tiles share the whole photo's large blur)
    const bl = this.blWhole ?? t.bl, hl = this.hlWhole ?? t.hl
    if (p.detail) {
      this.blur(t.d, t.bsTmp, t.bs, Math.max(0.8, SIGMA_SMALL * long))
      if (!this.blWhole) this.largeBlurs(p, long)
      if (hasTexture(p)) this.mediumBlur(long)
    }
    // 3. final
    const f = this.progs.final
    gl.useProgram(f)
    gl.uniform1i(this.loc(f, 'uDetail'), p.detail ? 1 : 0)
    gl.uniform1f(this.loc(f, 'uSharpen'), p.sharpen)
    gl.uniform1fv(this.loc(f, 'uLSharp'), p.lsharp)
    gl.uniform1f(this.loc(f, 'uTexture'), p.texture)
    gl.uniform1f(this.loc(f, 'uSMask'), p.smask)
    gl.uniform1f(this.loc(f, 'uGradPx'), Math.max(1, 2 * SIGMA_SMALL * long))
    gl.uniform1i(this.loc(f, 'uClip'), this.clip ? 1 : 0)
    gl.uniform1i(this.loc(f, 'uWide'), this.wide && this.floatOK ? 1 : 0)
    gl.uniform1i(this.loc(f, 'uSpace'), this.p3 ? 1 : this.outSpace)
    gl.uniform1i(this.loc(f, 'uHdr'), this.hdr && this.deep && this.floatOK ? 1 : 0)
    gl.uniform1f(this.loc(f, 'uDehaze'), p.dehaze)
    gl.uniform1fv(this.loc(f, 'uLTex'), p.ltex)
    gl.uniform1fv(this.loc(f, 'uLHaze'), p.lhaze)
    gl.uniform1f(this.loc(f, 'uClarity'), p.clarity)
    gl.uniform1f(this.loc(f, 'uGlow'), p.glow)
    gl.uniform1f(this.loc(f, 'uHal'), p.halation)
    gl.uniform1f(this.loc(f, 'uFringe'), p.fringe)
    gl.uniform3f(this.loc(f, 'uFlare'), p.flare[0], p.flare[1], p.flare[2])
    gl.uniform1f(this.loc(f, 'uFlareS'), p.flareSize)
    gl.uniform2f(this.loc(f, 'uOutPx'), ow / this.tileOut[2], oh / this.tileOut[3])
    gl.uniform4f(this.loc(f, 'uShow'), this.show[0], this.show[1], this.maskColour, 0)
    gl.uniform3f(this.loc(f, 'uGrain'), p.grain[0], p.grain[1], p.grain[2])
    gl.uniform3f(this.loc(f, 'uVig'), p.vignette[0], p.vignette[1], p.vignette[2])
    gl.uniform1i(this.loc(f, 'uGeoOn'), view ? 1 : 0)
    if (view) gl.uniformMatrix3fv(this.loc(f, 'uGeo'), false, view.m)
    gl.uniform4fv(this.loc(f, 'uTile'), this.tileSrc)
    gl.uniform4fv(this.loc(f, 'uOutTile'), this.tileOut)
    gl.uniform1i(this.loc(f, 'uBlWhole'), this.blWhole ? 1 : 0)
    gl.uniform1i(this.loc(f, 'uVigOn'), vig ? 1 : 0)
    if (vig) gl.uniformMatrix3fv(this.loc(f, 'uVigMap'), false, vig)
    this.shared(f, p)
    let to: Target | null = null
    if (this.deep && this.floatOK) {
      if (this.outT && (this.outT.w !== ow || this.outT.h !== oh)) this.freeOut()
      to = this.outT ??= this.target(ow, oh, true)
    }
    this.pass(f, to, [t.d.tex, t.bs.tex, bl.tex, src, hl.tex, (t.bm ?? t.bs).tex], ['uD', 'uBs', 'uBl', 'uSrc', 'uHl', 'uBm'])

  }

  private freeOut(): void {
    if (!this.outT) return
    this.gl.deleteTexture(this.outT.tex)
    this.gl.deleteFramebuffer(this.outT.fb)
    this.outT = null
  }

  /** ShotLab: the drawn picture as 16-bit sRGB RGB (top row first), read in bands so the float copy stays small. */
  readPixels16(): Uint16Array<ArrayBuffer> {
    const w = this.canvas.width, h = this.canvas.height, out = new Uint16Array(w * h * 3)
    if (!this.outT) {
      const px = this.readPixels()
      for (let i = 0, o = 0; i < px.length; i += 4, o += 3) out[o] = px[i]! * 257, out[o + 1] = px[i + 1]! * 257, out[o + 2] = px[i + 2]! * 257
      return out
    }
    const gl = this.gl, band = Math.max(1, Math.min(h, Math.floor(4e6 / w)))
    const buf = new Float32Array(w * band * 4)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.outT.fb)
    for (let y0 = 0; y0 < h; y0 += band) {
      const n = Math.min(band, h - y0)
      gl.readPixels(0, y0, w, n, gl.RGBA, gl.FLOAT, buf) // GL rows run bottom-up
      for (let r = 0; r < n; r++) {
        let o = (h - 1 - (y0 + r)) * w * 3
        for (let i = r * w * 4, e = i + w * 4; i < e; i += 4) for (let k = 0; k < 3; k++) out[o++] = Math.round(Math.min(1, Math.max(0, buf[i + k]!)) * 65535)
      }
    }
    return out
  }

  /**
   * ShotLab HDR export: the drawn picture as 8-bit RGBA (top row first, what the canvas would hold) plus the gain map's raw
   * material: the mean of log2(gain) over `cell` x `cell` blocks (gw x gh, top row first; the last row / column may be a
   * partial block). Read in bands, so the float copy stays small. Needs `deep` and `hdr` set before the draw.
   */
  readHdr(cell: number): { px: Uint8ClampedArray<ArrayBuffer>; gain: Float32Array<ArrayBuffer>; gw: number; gh: number } {
    const w = this.canvas.width, h = this.canvas.height, gw = Math.ceil(w / cell), gh = Math.ceil(h / cell)
    const px = new Uint8ClampedArray(w * h * 4), sum = new Float64Array(gw * gh), gain = new Float32Array(gw * gh)
    if (!this.outT) throw new Error('HDR export needs a float render target')
    const gl = this.gl, band = Math.max(1, Math.min(h, Math.floor(4e6 / w)))
    const buf = new Float32Array(w * band * 4)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.outT.fb)
    for (let y0 = 0; y0 < h; y0 += band) {
      const n = Math.min(band, h - y0)
      gl.readPixels(0, y0, w, n, gl.RGBA, gl.FLOAT, buf) // GL rows run bottom-up
      for (let r = 0; r < n; r++) {
        const top = h - 1 - (y0 + r), row = Math.floor(top / cell) * gw
        let o = top * w * 4
        for (let x = 0, i = r * w * 4; x < w; x++, i += 4, o += 4) {
          px[o] = Math.round(Math.min(1, Math.max(0, buf[i]!)) * 255)
          px[o + 1] = Math.round(Math.min(1, Math.max(0, buf[i + 1]!)) * 255)
          px[o + 2] = Math.round(Math.min(1, Math.max(0, buf[i + 2]!)) * 255)
          px[o + 3] = 255
          sum[row + Math.floor(x / cell)]! += Math.log2(Math.max(1, buf[i + 3]!))
        }
      }
    }
    for (let cy = 0; cy < gh; cy++) {
      const ch = Math.min(cell, h - cy * cell)
      for (let cx = 0; cx < gw; cx++) gain[cy * gw + cx] = sum[cy * gw + cx]! / (ch * Math.min(cell, w - cx * cell))
    }
    return { px, gain, gw, gh }
  }

  /**
   * ShotLab: the source with noise reduction applied (luminance, then colour; each a horizontal + vertical pass into
   * float targets), or the source itself when it's off or this GPU can't render to float textures.
   */
  private denoised(p: Prepared, long: number): WebGLTexture {
    const [l, c] = p.denoise
    if ((!l && !c && !p.fast) || !this.floatOK) return this.img
    const gl = this.gl, { w, h } = this.size, prog = this.progs.nr
    const nr = (this.nrT ??= { a: this.target(w, h, true), b: this.target(w, h, true) })
    const s = nrSigmas(l, c, long)
    let src = this.img
    const run = (mode: number, amount: number, sigmaPx: number, range: number): void => {
      // Wide filters skip pixels between taps: the reach grows, the cost doesn't.
      const step = Math.max(1, (3 * sigmaPx) / NR_TAPS)
      gl.useProgram(prog)
      gl.uniform1f(this.loc(prog, 'uSigma'), sigmaPx / step)
      gl.uniform1f(this.loc(prog, 'uRange'), range)
      gl.uniform1f(this.loc(prog, 'uAmount'), amount)
      gl.uniform1i(this.loc(prog, 'uMode'), mode)
      gl.uniform2f(this.loc(prog, 'uStep'), step / w, 0)
      this.pass(prog, nr.a, [src], ['uSrc'])
      gl.useProgram(prog)
      gl.uniform2f(this.loc(prog, 'uStep'), 0, step / h)
      this.pass(prog, nr.b, [nr.a.tex], ['uSrc'])
      src = nr.b.tex
    }
    if (p.fast > 0) {
      const f = fastNr(p.fast, long), np = this.progs.nlm
      gl.useProgram(this.progs.nlmPrep)
      this.pass(this.progs.nlmPrep, nr.a, [src], ['uSrc'])
      gl.useProgram(np)
      gl.uniform2f(this.loc(np, 'uPx'), 1 / w, 1 / h)
      gl.uniform1f(this.loc(np, 'uStride'), f.stride)
      gl.uniform1f(this.loc(np, 'uOff'), 2 * f.sigma * f.sigma)
      gl.uniform1f(this.loc(np, 'uInv'), 1 / (2.5 * f.sigma * f.sigma))
      this.pass(np, nr.b, [nr.a.tex], ['uSrc'])
      src = nr.b.tex
      run(1, 1, f.chroma, f.range)
    }
    if (l > 0) run(0, Math.min(1, 0.35 + l), s.luma, 0.01 + 0.06 * l)
    if (c > 0) run(1, Math.min(1, 0.5 + c), s.color, 0.04 + 0.2 * c)
    return src
  }

  /** The photo's grade into the `d` target, then each area with its own grade (Prepared.rich) blended over it. */
  private gradeAll(p: Prepared, src: WebGLTexture = this.img): void {
    const t = this.targets!
    this.gradePass(p, t.d, src)
    for (const r of p.rich ?? []) {
      const d2 = (t.d2 ??= this.target(t.d.w, t.d.h, (this.deep || this.wide) && this.floatOK))
      this.gradePass(r.p, d2, src, t.d, r.i)
      ;[t.d, t.d2] = [d2, t.d]
    }
  }

  private gradePass(p: Prepared, to: Target, src: WebGLTexture = this.img, base?: Target, blend = -1): void {
    const gl = this.gl
    const g = this.progs.grade
    this.updateEdges(p)
    gl.useProgram(g)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.tone)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, TONE_LUT_SIZE, 3, 0, gl.RED, gl.FLOAT, p.toneLut)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.uniform1i(this.loc(g, 'uTone'), 1)
    gl.uniform3f(this.loc(g, 'uGains'), p.gains[0], p.gains[1], p.gains[2])
    gl.uniform1i(this.loc(g, 'uWide'), this.wide && this.floatOK ? 1 : 0)
    gl.uniform1i(this.loc(g, 'uHdr'), this.hdr && this.deep && this.floatOK ? 1 : 0)
    gl.uniform2f(this.loc(g, 'uShHi'), this.headroom > 1 ? p.hiKnee : 0, this.headroom > 1 ? this.headroom * p.gmax : 0)
    gl.uniform4fv(this.loc(g, 'uBands'), p.bands)
    gl.uniform1i(this.loc(g, 'uBandCount'), p.bandCount)
    gl.uniform1f(this.loc(g, 'uVib'), p.vib)
    gl.uniform1f(this.loc(g, 'uSat'), p.sat)
    gl.uniform3fv(this.loc(g, 'uWheels'), p.wheels)
    gl.uniform1f(this.loc(g, 'uBal'), p.balance)
    gl.uniform4f(this.loc(g, 'uShow'), this.show[0], this.show[1], 0, 0)
    gl.uniform3f(this.loc(g, 'uFocus'), p.focus[0], p.focus[1], p.focus[2])
    gl.uniform4fv(this.loc(g, 'uSpots'), p.spots)
    gl.uniform1i(this.loc(g, 'uSpotCount'), p.spotCount)
    gl.uniform1i(this.loc(g, 'uDBOn'), this.dbOn ? 1 : 0)
    this.shared(g, p)
    // texture unit 1 is the tone LUT; the mask goes on 2 (bound in setMask, rebound here in case another pass moved it)
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, this.db)
    gl.uniform1i(this.loc(g, 'uDB'), 2)
    gl.uniform4fv(this.loc(g, 'uTile'), this.tileSrc)
    gl.uniform1i(this.loc(g, 'uBlendI'), base ? blend : -1)
    gl.activeTexture(gl.TEXTURE3)
    gl.bindTexture(gl.TEXTURE_2D, base ? base.tex : this.db)
    gl.uniform1i(this.loc(g, 'uBase'), 3)
    this.pass(g, to, [src], ['uImg'])
  }

  /** Display-space luminance histogram of what's on screen (64 bins, 0-100 like Shot.histogram) + % clipped. */
  /** `clipped`: % of pixels with a channel blown to white; `crushed`: % gone fully black. */
  histogram(): { bins: number[]; clipped: number; crushed: number } {
    const gl = this.gl, w = this.size.w ? this.canvas.width : 0, h = this.canvas.height
    if (!w) return { bins: [], clipped: 0, crushed: 0 }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    const px = new Uint8Array(w * h * 4)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px)
    const bins = new Array(64).fill(0)
    let clip = 0, crush = 0, n = 0
    for (let i = 0; i < px.length; i += 16) {
      const r = px[i], g = px[i + 1], b = px[i + 2]
      bins[Math.min(63, (0.2126 * r + 0.7152 * g + 0.0722 * b) >> 2)]++
      if (r >= 254 || g >= 254 || b >= 254) clip++
      else if (r <= 1 && g <= 1 && b <= 1) crush++
      n++
    }
    const mx = Math.max(...bins.slice(1, 63), 1)
    return { bins: bins.map((v) => Math.min(100, (v / mx) * 100)), clipped: (clip / n) * 100, crushed: (crush / n) * 100 }
  }

  /** Frees GPU resources. A canvas still in the page keeps its context: it hands back the same one on the next
   *  getContext() call, so losing it would break a remount (React StrictMode mounts effects twice in dev). A canvas
   *  that's gone (unmounted, or an offscreen one) gives its context back: browsers only allow ~16 live contexts and
   *  drop the oldest past that, which blanks the preview. */
  dispose(): void {
    this.freeOut()
    this.releaseWholeBlur()
    this.freeTargets()
    this.gl.deleteTexture(this.img)
    if (this.frame) (this.gl.deleteTexture(this.frame.tex), this.gl.deleteFramebuffer(this.frame.fb))
    if (this.frameP) this.gl.deleteProgram(this.frameP)
    this.gl.deleteTexture(this.tone)
    this.gl.deleteTexture(this.db)
    this.gl.deleteTexture(this.edgeTex)

    for (const p of Object.values(this.progs)) this.gl.deleteProgram(p)
    if (!this.canvas.isConnected) this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}

/** Linear RGB at image pixels of a working image, for planSpot (heal source search) and the mask / segmenter readers: clamped
 *  to 0..1 (they compare display colours; a headroom image's values above white count as white). */
export function workingSampler(w: Working): Sampler {
  const lut = new Float32Array(65536)
  for (let i = 0; i < 65536; i++) {
    const e = (i >> 10) & 0x1f, m = i & 0x3ff
    lut[i] = (i & 0x8000 ? -1 : 1) * (e === 0 ? m * 2 ** -24 : e === 31 ? 1 : (1 + m / 1024) * 2 ** (e - 15))
  }
  return (x, y, out) => {
    const i = (Math.min(w.height - 1, Math.max(0, Math.floor(y))) * w.width + Math.min(w.width - 1, Math.max(0, Math.floor(x)))) * 3
    out[0] = Math.min(1, Math.max(0, lut[w.half[i]]))
    out[1] = Math.min(1, Math.max(0, lut[w.half[i + 1]]))
    out[2] = Math.min(1, Math.max(0, lut[w.half[i + 2]]))
  }
}

/** Rasterises the dodge/burn strokes (the same SVGs export renders) into one RGBA mask: R dodge, G burn. */
export async function strokeMask(strokes: Stroke[] | undefined, w: number, h: number): Promise<{ data: Uint8Array; w: number; h: number } | null> {
  if (!strokes?.length) return null
  const k = Math.min(1, 1024 / Math.max(w, h))
  const mw = Math.max(1, Math.round(w * k)), mh = Math.max(1, Math.round(h * k))
  const svgs = strokeSvgs(strokes, mw, mh)
  const draw = async (svg: string): Promise<Uint8ClampedArray> => {
    const img = new Image()
    img.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
    try {
      await img.decode()
      const c = new OffscreenCanvas(mw, mh)
      const ctx = c.getContext('2d')!
      ctx.drawImage(img, 0, 0, mw, mh)
      return ctx.getImageData(0, 0, mw, mh).data
    } finally {
      URL.revokeObjectURL(img.src)
    }
  }
  const [dodge, burn] = await Promise.all([draw(svgs.dodge), draw(svgs.burn)])
  const data = new Uint8Array(mw * mh * 4)
  for (let i = 0; i < mw * mh; i++) {
    data[i * 4] = dodge[i * 4]
    data[i * 4 + 1] = burn[i * 4]
    data[i * 4 + 3] = 255
  }
  return { data, w: mw, h: mh }
}
