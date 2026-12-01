# RAW decoder tests

Samples from [raw.pixls.us](https://raw.pixls.us) (mostly CC0) plus Nikon Z50II NEFs, checked with
`npm run raw:check -- <file> --ref <dcraw_emu>`: ShotLab's half-size develop against LibRaw's
`dcraw_emu -4 -o 1 -w -h` (what ShotDrop uses), both shrunk to 400 px wide. Samples live in `.test-data/` (git-ignored).

Last run: 2026-12-01, `native/shotlab-raw` @ RAWmakase `6fe5edc`.

| Camera | File | Half-size develop | vs LibRaw | Notes |
|---|---|---|---|---|
| Nikon Z50II | NEF (High Efficiency) | 1.3–2.1 s | 94 dB | against ShotDrop's path (shotdrop-raw → DNG → LibRaw); plain LibRaw can't read HE |
| Ricoh GR III | DNG | 1.2 s | 95.7 dB | |
| Pentax K-3 | DNG | 1.2 s | 93.3 dB | |
| Panasonic G9 | RW2 | 0.6 s | 83.6 dB | |
| Canon EOS R10 | CR3 | 1.2 s | 78.8 dB | camera JPEG colour cast matches too |
| Sony A7 III | ARW (compressed) | 0.7 s | 60.5 dB | |
| Pentax K-3 | PEF | 0.9 s | 56.2 dB | |
| Olympus E-M1 II | ORF | 0.9 s | 54.1 dB | ~0.09 EV brighter (LibRaw's own level table) |
| Fujifilm GFX 50S | RAF (Bayer) | 3.8 s | 47.2 dB | ~0.05 EV darker (level table) |
| Nikon D850 | NEF (14-bit lossless) | 1.9 s | 47.2 dB | ~0.08 EV brighter: white 15520 (Adobe) vs LibRaw's 16383 |
| Fujifilm X-T3 | RAF (X-Trans, compressed) | 2.0 s | 47.0 dB | half = 1/3 size; full-size demosaic is soft but clean |
| Apple iPhone 12 Pro | DNG (ProRAW, linear) | 1.4 s | 46.7 dB | portrait orientation correct |
| Nikon Z 6 | NEF | 0.7 s | 42.2 dB | ~0.08 EV brighter: white 15520 vs 16383 |
| Canon EOS 6D | CR2 sRAW | 0.5 s | 40.5 dB | ~0.05 EV darker |
| Sony A7 IV | ARW (lossless, small/YCbCr) | 1.0 s | 38.8 dB | ~0.1 EV brighter |
| Canon EOS 6D | CR2 | 0.9 s | 17.4 dB | see below |

**Canon 6D CR2 (IMG_0001):** shot in the Monochrome picture style. RAWmakase reads the as-shot white balance the file
records (1725/1024/1024/2085, 4000 K, confirmed with exiftool) and ShotLab applies it with Adobe's 6D matrix, as a DNG
developer would; the result has a strong magenta cast. LibRaw ignores this file's white balance (1:1:1), so it isn't a
reference, and the camera's JPEG is monochrome. Unresolved: needs a colour 6D sample to tell a decoder bug from an odd
scene/WB.

Levels: ShotLab uses RAWmakase's white levels (Adobe's) plus LibRaw's `adjust_maximum_thr` rule (the real data maximum
becomes the white point when it is above 75% of the declared range). That fixed X-Trans (23 → 47 dB) and the R10
(44 → 79 dB). LibRaw's per-camera tables differ from Adobe's on some cameras by up to ~0.1 EV; not copied.
