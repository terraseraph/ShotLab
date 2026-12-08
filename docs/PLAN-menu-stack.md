# Plan: one stacked menu for the phone editor

Written 2026-12-08. Based on a code inventory of every phone control (432: 60 menus, 263 settings, 109 values) and
StoryLab's stacked menu (`StoryLab` commit 4437c4e). Mockup of the stack: `Design-mockups/shotlab-stack/`.

**Status (2026-12-08): stages 1-5 are done** and shipped on the new phone editor. The current behaviour and selectors are in
`docs/AGENT-UI.md` §7; this file is the design record. Open follow-ups are listed at the end.

## The three kinds, and where each one lives

| Kind | What it is | Where it lives |
|---|---|---|
| **Menu** | a place you go into | a **level** in the stack: slides in front; the levels behind shrink to lit strips; tap a strip to go back |
| **Setting** | a choice that isn't a number: on/off, one of a few, an action | **on the front card** of the level it belongs to: chips, segmented controls, switches, buttons. Never a cycle button, never a slider |
| **Value** | a number you sweep | **always the setting strip + corner dial** (swipe the photo, turn the dial, tap the number to type, double-tap to reset). Never a native slider, never a number box |

Two more rules:
- **Sheets are only for long lists** you scroll or browse: the Looks grid, Layers, Versions, Recordings, the Auto chat,
  history (Edits). A tool that opens a sheet carries a small ▤; a tool that opens a deeper level carries a dot.
- **Every value has one name and one reset.** (Today there are three different "Feather"s and two Brush sizes.)

## The tree

Max depth 4 (Edit › Areas › Area › Mask). The root has 6 items and fits one row: Looks · Adjust · Areas · Retouch · Crop · Auto.

**Adjust** holds the four whole-picture groups as tabs (they were separate root items that all opened the same kind of level). Crop/Perspective/Lens stay out of it (they change the shape, not the look); Retouch stays out (painted spots, like Areas). Levels in CAPS, settings in *italics*, values in plain text.

```
EDIT                                    (root, always the bottom level)
├ Looks ▤          grid sheet; picking a look opens LOOK
│  └ LOOK          Strength · Pop · Vignette   *Tones chips* *Save as my look* *Remove*
├ Adjust           tabs on the card, swapping in place: *Light | Colour | Detail | Effects | Curve*
│  ├ Light         Exposure · Contrast · Highlights · Shadows · Whites · Blacks
│  ├ Colour        Temp · Tint · Vibrance · Saturation   *WB picker*
│  │  ├ MIXER      *Hue | Saturation | Luminance*  → 8 bands as values (Red … Magenta)
│  │  └ GRADE      *Shadows | Midtones | Highlights | Global*  → Hue · Amount · Lum   + Balance
│  ├ Detail        Sharpen · Masking · Texture · Clarity · Dehaze · Noise · Colour noise
│  │               *AI Denoise on/off*  → Amount (value, now on phones too)
│  ├ Effects       Glow · Halation · Fringe · Vignette · Midpoint · Feather · Grain · Size · Roughness
│  │               Flare: Amount · Size (drag the source on the photo)  (new UI for an existing recipe field)
│  │               *Tonal focus: Off | Shadows | Mids | Highlights* (a setting, no longer a 0-3 dial)
│  └ Curve         *RGB | R | G | B*  draggable points on a small graph
│                  Shadows · Darks · Lights · Highlights (parametric regions)  (new UI for the existing curve)
├ Areas            area chips · *+ New area* · Layers ▤
│  ├ NEW AREA      *Object · Tap · Brush · Smart · Radial · Gradient · Parts · Sky · Range* → straight into MASK
│  └ AREA n        Adjust (the SAME level as EDIT › Adjust, applied to the area: same tabs, same ranges) · Look
│     │            *Inside | Outside* *Show* *Rename* *Duplicate* *Delete*
│     └ MASK       *Hand · Object · Tap · Brush · Smart · Radial · Gradient · Parts · Range*
│                  *+ Add | − Take away*  *overlay: Red · Green · Blue · B&W*  Layers ▤  ⓘ
│                  values of the chosen tool: Sensitivity · Feather · Size · Flow · Radial size …
│                  Parts → *part chips with icons*; Range → *Luminance | Colour* + From · To · Smooth
├ Retouch          *Spot fix · Dodge · Burn*   *Heal | Fill*  → Size · Strength · Feather
├ Crop             *Aspect chips*  *Rotate ⟲ ⟳*  *Flip ⇆ ⇅*   Straighten
│  ├ PERSPECTIVE   Vertical · Horizontal · Rotate · Aspect · Scale   *Constrain crop*
│  └ LENS          Distortion · Corners · Red fringe · Blue fringe
└ Auto ▤           chat sheet  + *Auto edit* *Quick fix* *Suggest* on the card

EXPORT  (top-bar button: tap = export now with the saved settings; hold or ▾ = open this stack)
├                  *Format: JPEG PNG WebP AVIF TIFF*  *Colour: sRGB P3 Adobe ProPhoto Gray*  *HDR*  *8 | 16-bit*
│                  Quality (value)      *Export*  *Share*  *Save to device*
├ SIZE             *Original | Long edge | Megapixels | Percent*  → the size as a value
├ FINISH           *Metadata: None | Camera*  *Sharpen: Off Screen Matte Glossy*  *Low Std High*  *Name template*
│  └ WATERMARK     *text*  *corner*  → Size · Opacity
├ BATCH            *Which: This set | Picks | Whole session | Chosen*  *Match | Look only*  *Apply*  *Export N*
└ MORE             *.cube LUT*  *Copy / Paste settings*  *All versions*  *Render in tiles* *tile size*

PHOTO  (top-bar ⋯)
├                  *Pick | Reject*  *★ rating*  *Compare*  *Reset all (confirm)*  Versions ▤  *Save as look*
└ VIEW             *Histogram*  *Clipping: Off | Warn | While sliding | Always*  *Slider: Left | Centre | Right*
                   *Full screen*  *Hide controls*  *Gestures help*  *Classic editor*  *Record actions ▤*
```

## What changes, by inconsistency found

| Today | In the stack |
|---|---|
| Two "Reset all" (⋯ wipes all; Edits only strip values, missing grain/focus/noise/masking) | One **Reset all** (Photo, with confirm). Each level gets **Reset this** on its card; double-tap a value resets it |
| Export split: format in ▾ and drawer; quality/size/colour only in a drawer named "Batch apply / export…" | One **EXPORT** stack; tap = export now, hold = settings |
| Download vs Save as | "Save to device" everywhere |
| Mixer 24 bands, grade wheels, Looks strength/pop/vignette, area look, Quality, watermark size/opacity, Edits rows on native sliders | All become values on the strip + dial |
| Resize size, ISO, Date typed in boxes | Values on the dial (tap the number to type) |
| Tonal focus as a 0-3 dial | A 4-choice setting |
| Clipping warnings, slider position, mask colour, Denoise as cycle buttons | Chip pickers on the card, names visible |
| AI Denoise Amount missing on phones | Value under Detail when Denoise is on |
| Three Feathers, two Brush sizes with different resets | One Feather per context, named by context ("Vignette feather", "Edge feather"); one Brush size, one reset |
| Record, Classic, Full screen, Looks, Auto, New area, area actions reachable 2-5 ways | One home each (table above); shortcuts only where the stack is the same path |
| Area mode: blank Retouch/Crop/Auto slots; a different Looks drawer; ±3 exposure | AREA n shows only what applies, same groups and ranges as the photo, the same LOOK level |
| Batch "Chosen" unreachable on phones; Export-N only knows JPEG/TIFF | "Chosen" via Select in the gallery; label uses the real format |
| Curve / flare have no UI | Adjust › Curve tab; Flare under Effects |
| Versions row hidden until a version exists | Versions ▤ always under PHOTO with "+ New version" |
| Pick / stars / reject only inside ⋯ | PHOTO level, first row |

## What stays

- The **setting strip + corner dial + photo swipes**, exactly as now: every value in the tree uses them.
- **Hand, Layers sheet, piece chips/summary, one-line hints with ⓘ, mask colour, ghost UI while pinching, over-pan.**
- Desktop keeps its rail and panels; the stack is phone-first (the same tree drives both later).

## Height and the top bar

- **Height cap:** the front card plus at most 2 slim strips (~36 px each); older levels fold into the breadcrumb pill.
  The photo always keeps at least 55% of the screen height: older strips collapse first, then the card scrolls.
  Tall cards (Curve) shrink the strips behind them while you drag on them.
- **Top bar becomes a slim overlay** on the photo (~44 px): Back, Undo/Redo, Export, ⋯ as floating icons with a soft
  shadow, so the photo starts at the top. The "Whole photo" / "Area 1" chip goes; the breadcrumb and strips say where
  you are. All chrome still fades while pinching or panning.

## Risks

- **Photo space.** Depth 1-2 must sit under a top-aligned photo; from depth 3 older levels fold into a breadcrumb
  pill so the stack never grows past ~3 strips.
- **Gestures.** A swipe that starts on a strip belongs to the strip; the photo ignores it.
- **Test selectors and docs** all change (AGENT-UI.md, Haiku walkthrough, the reel driver).

## Staged build

1. Done. `MenuStack` component (levels, strips, breadcrumb, colours, spring motion) with EDIT as the root and
   ADJUST (tabs), Retouch, Crop (+ PERSPECTIVE, LENS) as levels.
2. Done. Values everywhere on the dial: MIXER, GRADE, LOOK, Denoise Amount, Tonal focus as a setting; the Edits drawer
   became a history (what changed, tap to jump to it, eye to switch off).
3. Done. Areas: AREAS › NEW AREA / AREA n › MASK replaced the Photo/Areas pill, the area bar and the area sheets. A second
   finger now cancels any one-finger action (`edit/gesture.ts`).
4. Done. EXPORT and PHOTO stacks replaced the ▾ menu, the Export drawer and the ⋯ menu. Also: the AREA n level is the area's own
   Adjust (Light, Colour, Detail), photo Denoise Fast | Best, video (timeline, trim, Export stack).
5. Done. Dead code removed: the group bar (`ImBottom`'s `nav.imb-bar`), the Photo | Areas pill and mask-title CSS, the ⋯ popover
   CSS, `imMore`, the unused `VideoBar.tsx`, SCUNet leftovers (none remained in code). The old drawers that are still reachable
   are only the long lists (Looks, Auto, Edits, Versions, Layers). The desktop editor and the classic phone editor keep their
   own panels untouched. `docs/AGENT-UI.md` is current and ends with the selector changes for automation; the reel driver
   (`.claude/reels/v7/driver.cjs`, untracked) still needs its selectors moved (listed there).

## Open follow-ups

- **Areas lack some of the photo's tools:** an area has Light, Colour and Detail only. No Curve, Effects (glow, halation,
  grain, flare...), noise reduction or lens for an area: the area renderer has nothing for them yet.
- **Video key frames:** a clip has one grade for its whole length. Values over time (set at a frame, ease to the next) and
  automatic key frames by scene change are not built. Retouch and Auto are hidden on video.
- Batch "Chosen" needs the gallery's Select mode, which the editor on a phone does not have: it shows a hint while empty.
- Export watermark has no live preview on the photo.
- The Haiku walkthrough and the reel driver have not been rerun on the final UI.
