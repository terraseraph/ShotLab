# Plan: video in the web app

Written 2026-12-08. **Status: phases 1-3 are built** (open and preview, timeline with trim and live playback, Export stack,
static areas); `lab/video/` holds the engine and `components/edit/Clip.tsx` the timeline and the video Export card. The old
ShotDrop `VideoBar.tsx` is deleted. **Open: phase 4 (key frames, below), per-frame object masks, HDR video.** Roadmap phase 7.

## What "video" means here

Grade a clip the same way as a photo: one recipe (looks, Adjust, Curve, areas, crop) applied to every frame, then
export an MP4. Same stack menu, same dial. Not a video editor (no cutting, transitions, titles), apart from trimming.

## Pipeline (all in the browser, hardware where the phone allows)

| Step | How | Notes |
|---|---|---|
| Read the file | `mp4box.js` (BSD-3) demuxes MP4/MOV into encoded samples + metadata (size, fps, rotation, colour) | no full decode up front |
| Preview frames | `VideoDecoder` (WebCodecs) → `VideoFrame` → texture in `GradeGL` | scrub decodes from the nearest key frame |
| Grade | the existing `gl.ts` pipeline, one frame at a time | same shaders as photos, so looks match |
| Encode | `VideoEncoder` H.264 (HEVC where supported) at the source size/fps | quality and size from the Export stack |
| Write the file | `mp4-muxer` (MIT): video track + the original audio copied through untouched | no audio re-encode |
| Fallback | `ffmpeg.wasm` only to decode codecs WebCodecs can't (ProRes, some HDR) | big download, asked first |

Support: Chrome/Edge on Android and desktop have WebCodecs encode + decode; Safari 17+ decodes and encodes H.264
(check HEVC); Firefox decodes, encode is newer. Feature-detect and say so on the Export card when a phone can't
encode.

## Phases

1. **Open and preview.** Demux, decode the frame under the scrubber, grade it live with the dial. Timeline bar
   under the photo (scrub, play/pause preview at reduced size). Video metadata in the info line.
2. **Export.** Frame-by-frame decode → grade → encode → mux with audio, in a worker where possible, with progress,
   cancel, and a size/time estimate. EXPORT stack for video: Format (MP4 H.264 / HEVC), Size (Original, 1080p,
   720p), Quality (bitrate) on the dial, Frame rate (keep), Trim in/out.
3. **Areas on video.** Static masks first (a radial/gradient stays put; works now). Object/Person masks need
   per-frame segmentation: run the person model or SAM on key frames and interpolate, later.
4. **Key frames (ShotDrop's VideoBar).** Change values over time: set a value at a frame, ease to the next.
   The AI picks key frames by scene change (already sketched in VideoBar).
5. **HDR video** (HLG/PQ in, HDR10 out) only after HDR stills are proven on screens.

## Risks

- **Phone memory and heat:** encode at most 1080p on phones by default; frames stream, never all in memory.
- **Time:** a 1-minute 1080p30 clip is 1,800 frames; at ~15-30 ms each that is 30-60 s of export on a good phone.
- **Colour:** video is usually Rec.709 limited range; the decoder output needs the right conversion so looks match.
- **Codecs:** iPhone HEVC/Dolby Vision files may not decode everywhere; detect and explain.

## Decisions (Terra, 2026-12-08)

- **Phones first, then desktop.** Export capped at 1080p on phones.
- **Trim is in the first version** (in/out handles on the timeline; stored with the edit).
- **One grade for the whole clip** in the first version; simple key frames later (phase 4).

## Interface between the engine and the UI (`apps/web/src/lab/video/`)

```ts
interface VideoInfo { duration: number; width: number; height: number; fps: number; rotation: 0|90|180|270
  hasAudio: boolean; codec: string; canDecode: boolean; canEncode: { avc: boolean; hevc: boolean }; why?: string }
openVideo(file: Blob): Promise<VideoHandle>            // handle.info: VideoInfo; handle.close()
frameAt(h: VideoHandle, t: number, maxEdge: number): Promise<Linear16>   // graded live like a photo's working image
exportVideo(h: VideoHandle, recipe: Recipe, o: { trim: [number, number]; size: 'original'|'1080'|'720';
  quality: number; codec: 'avc'|'hevc' }, onProgress: (done: number, total: number) => void, signal: AbortSignal): Promise<Blob>
```
Recipe gains `video?: { trim?: [number, number] }` (seconds; sanitize clamps to the clip).
