# Driving ShotLab through its UI (guide for agents)

How to control ShotLab from a browser automation tool (Playwright, Claude in Chrome, etc.): where each tool is, how to
select it, and which keys and gestures do what, on desktop and on phones.

- **You don't need the repo.** The live app is at **https://shotlab.terraseraph.net/**, and any JPEG works as a test
  photo. With a clone, run `npm run dev` and use http://localhost:5180 instead. The live site also shows an install
  prompt (§16); the dev server doesn't.
- The app has **no `data-testid`s**. Select by `aria-label`, `title`, `role`, visible text, and the class names below.
- Source of truth: `apps/web/src`. The editor is `components/Edit.tsx`, plus the parts in `components/edit/`.
  If a selector here stops matching, grep for the label there and update this file.

## Contents

1. [Quick start](#1-quick-start)
2. [Phone or desktop: how the app decides](#2-phone-or-desktop-how-the-app-decides)
3. [Screens and navigation](#3-screens-and-navigation)
4. [Loading photos](#4-loading-photos)
5. [Home, library and viewer](#5-home-library-and-viewer)
6. [Editor on desktop](#6-editor-on-desktop)
7. [Editor on a phone (new immersive editor, the default)](#7-editor-on-a-phone-new-immersive-editor-the-default)
8. [Editor on a phone (classic editor)](#8-editor-on-a-phone-classic-editor)
9. [Adjustments and ranges](#9-adjustments-and-ranges)
10. [Looks, crop, retouch, areas](#10-looks-crop-retouch-areas)
11. [AI assistant and AI denoise](#11-ai-assistant-and-ai-denoise)
12. [Undo, versions, presets, copy/paste, export, batch](#12-undo-versions-presets-copypaste-export-batch)
13. [Record and replay](#13-record-and-replay)
14. [Keyboard shortcuts](#14-keyboard-shortcuts)
15. [Gestures](#15-gestures) (with copy-paste code for doing them from a script)
16. [Dev hooks, storage keys, gotchas](#16-dev-hooks-storage-keys-gotchas)

---

## 1. Quick start

The selectors in §1 and §7, the rail order in §6 and the gesture recipes in §15 were checked with Playwright (Chromium, iPhone 13 profile and
1440×900) on 2026-12-06. The rest comes from reading the source.

```js
// npm run dev  →  http://localhost:5180  (strict port; `vite preview` is 5181)
// If 5180 is taken, run another server: `npx vite --port N --strictPort --bypass-lock` and use that port instead.
const { chromium, devices } = require('playwright')
const browser = await chromium.launch()

// Desktop
const desk = await browser.newPage({ viewport: { width: 1440, height: 900 } })

// Phone: needs touch, or the photo gestures silently do nothing (see §2)
const ctx = await browser.newContext({ ...devices['iPhone 13'] })   // 390x844, hasTouch, isMobile
const phone = await ctx.newPage()

// Make phone runs repeatable before the app loads
await ctx.addInitScript(() => {
  localStorage.setItem('shotlab.edit.phoneEditor', 'new')    // or 'classic'
  localStorage.setItem('shotlab.edit.sliderPos', 'right')    // right | left | center
  localStorage.setItem('shotlab.edit.gestureTipShown', '3')  // no gesture tip pill
  localStorage.setItem('shotlab.edit.swipeUsed', '3')        // no swipe hint
  localStorage.setItem('shotlab.installAsked', '1')          // no install prompt (production builds)
})

await phone.goto('http://localhost:5180/')
// Load a photo without the native picker (the buttons use showOpenFilePicker, which Playwright can't drive)
await phone.locator('input[accept*=".nef"]').setInputFiles(['docs/media/ai-pinup.jpg'])
await phone.locator('.sl-editor .ed').waitFor()               // the editor is lazy-loaded
```

- Desktop, **one** file opens the editor directly. Several files open the library. On a phone, any number opens the
  editor on the first photo.
- `docs/media/*.jpg|png` work as test photos. No sample images ship with the app.

## 2. Phone or desktop: how the app decides

- **Layout** is chosen by width only. `matchMedia('(max-width: 640px)')` (`App.tsx` `useMobile`) means phone, and it
  re-checks on resize. There is no user-agent check for layout.
- **Touch gestures are a separate check.** The photo gestures in `components/edit/Touch.ts` ignore any pointer whose
  `pointerType` isn't `'touch'`. A 390px-wide window driven by a mouse gets the phone layout but no swipe, pinch or
  double-tap. Use a context with `hasTouch: true` and real touch input, such as `page.touchscreen`, or CDP
  `Input.dispatchTouchEvent` for multi-touch.
- **The page never zooms.** The viewport has `maximum-scale=1, user-scalable=no`, `html` has `touch-action: pan-x
  pan-y`, and `main.tsx` cancels iOS `gesture*` events and two-finger `touchmove`s, so a pinch outside the photo (or a
  double-tap) leaves `visualViewport.scale` at 1. Only the editor's own pinch (pointer events) zooms the photo. The
  viewer has no pinch zoom: tap the image for 100%.
- Some CSS uses `@media (pointer: coarse)` (bigger hit areas, bigger retouch handles). It applies only when touch is
  emulated.
- **There are two phone editors**, stored in `localStorage['shotlab.edit.phoneEditor']`:
  - `'new'` is the default, the "immersive" editor (root `div.ed.mobile.im`). See §7.
  - `'classic'` is a dock with sheets (root `div.ed.mobile`, no `.im`). See §8.
- At 480px or narrower the viewer's Fit/100% button is hidden (`.sl-hide-sm`).

## 3. Screens and navigation

There is **no router**: no URL hash, no `pushState`, no `popstate`. Every screen is React state, and a reload always
returns to Home. **Don't use `page.goBack()` or the phone's system Back button**: they leave the app or do nothing. Use
the in-app Back controls below.

| Screen | Root selector | Shown when |
|---|---|---|
| Home | `div.sl-lib.sl-lib-home` | nothing is open. A phone shows the PhoneHome screen; a desktop with recents shows the Recent view |
| Library | `.sl-lib` with `.sl-lib-icons` or `.sl-details` | a folder or a set of photos is open |
| Editor | `div.sl-editor` → `div.ed` | editing a photo. A placeholder `.sl-editor[aria-busy=true]` shows while it loads |
| Viewer | `div.sl-viewer[role=dialog][aria-label=<file name>]` | "View full size", or playing a video |

**App frame, on every screen:**
- Top bar `header.sl-bar`:
  - Brand `div.sl-brand[role=button][title="Home"]` ("ShotLab"): click it to go Home.
  - Full screen `[aria-label="Full screen"]`.
  - On the phone home screen, a ☰ button `[aria-label="Sources and recents"]` that opens the sources drawer.
- Messages:
  - Toasts: `.toasts .toast` (`.toast.error` for errors). Info lasts 3.5 s, errors 6 s. On a phone `.toasts.mobile` sits at 42% of the screen height (over the middle of the photo, never on the tool rows or sheets); on desktop at the bottom.
  - Errors: banner `.sl-error[role=alert]` with a "Dismiss" button.
  - "Opening…" pill `.sl-opening[role=status]`: shows while a source lists.

**Back:**
- **Editor → library, or Home if it was opened from Home or Recents.**
  - Desktop: "‹ Gallery" `button[title^="Back to the gallery"]`.
  - New phone editor: `[aria-label="Done: back to the photos"]`.
  - Classic phone editor: `[aria-label="Back to the photos"]` or "Done".
  - Edits save automatically (350 ms after the last change), so there is no save step.
- **Viewer:** "‹ Back" (`title="Back (Esc)"`), or Esc.
- **Library → Home:** the brand. On a phone, also `button.sl-home[aria-label="Home"]`.
- **Folders:** breadcrumbs `nav[aria-label="Folder"] button`.

## 4. Loading photos

There are three hidden file inputs in `header.sl-bar`. They are always in the DOM, and `setInputFiles` works on hidden
inputs.

| Input | Selector | Use |
|---|---|---|
| Files, including RAW | `input[accept*=".nef"]` | **the easiest way in.** Takes JPEG/PNG/video and NEF/CR2/CR3/ARW/RAF/DNG… |
| Media (gallery) | `input[type=file][accept="image/*,video/*"]` | what the phone "Add photos" button opens |
| Folder | `input[webkitdirectory]` | opens as a read-only folder |

- **Native pickers can't be scripted.** "Open photos", "Photos on this device" and "Open folder" call
  `showOpenFilePicker` / `showDirectoryPicker`, which don't fire Playwright's `filechooser` event. Use the inputs above.
- **To open a writable folder** (edits saved in `_edits/` beside the photos): on the dev server only, fill an OPFS
  directory and call the dev hook:

  ```js
  await page.waitForFunction(() => window.__shotlab)
  await page.evaluate(async () => {
    const dir = await navigator.storage.getDirectory()   // write files into it first
    await window.__shotlab.openHandle(dir)
  })
  ```

- **Drag and drop:** listeners on `window` (dragenter, dragover, drop). The dragged data must include `'Files'`.
  A synthetic `DataTransfer` holding `File`s, dispatched as `dragenter` and then `drop`, goes down the plain-files path.
- **Cloud sources need real sign-in popups**, so they aren't practical to automate:
  - Google Drive, Dropbox: OAuth.
  - ShotDrop live: a dialog with "Address" (default `localhost:8787`), "PIN" and "Connect"; needs a running ShotDrop.
  - FTP/SFTP: Electron app only.
- **Recents:** picked files go into recents in IndexedDB. After a reload, reopen one from Home:
  - Phone: `button.ph-gcell[aria-label="Open <name>"]`.
  - Desktop: `.sl-card-recent`.

## 5. Home, library and viewer

### Phone home (`home/PhoneHome.tsx`)
- **Heading:** "Empty light table" when there are no recents; "Pick up where you left off" when there are.
- **Recents:** photos are `button.ph-gcell[aria-label="Open <name>"]`, folders are `.ph-folders > button`, and
  "Clear recents" is `button.ph-clear`.
- **Gallery (phone home):** tabs `.ph-tabs [role=tab]` (Photos / Albums). Photos tab: `.ph-tools` row with the Sort `select[aria-label="Sort photos"]`
  (recent / captured / rating), the Filter button and `button.ph-sel` (Select mode: tap cells to tick, then `select[aria-label="Add selection to album"]`;
  "New album…" swaps the select for `[data-filter=new-album]`: `input[aria-label="Album name"]`, "Save", "Cancel"; Enter saves, Esc cancels). Grid `.ph-grid[data-ph=grid]` of square `button.ph-gcell` with `i.ph-flag.pick|rej`,
  `i.ph-ed` (edited), `i.ph-stars` ("★3"). Footer `.ph-foot`: Clear recents and `[data-ph=storage]` ("N MB of 1.0 GB kept", only when copies exist).
  Albums tab: `[data-ph=albums]` holding the album list (see Filter below). Ratings and edited badges are read from IndexedDB, so rate in the editor (digit keys),
  then reload to see them on the grid.
- **Filter (`components/filter/Filter.tsx`, shared by the editor strip, the library tools row and the phone gallery):** `[data-filter=button]` ("Filter", with a count)
  opens `[data-filter=panel]`: a popover on desktop, a bottom sheet (`.fl-sheet`, close with `.fl-done`) on phones. Inside: `.fl-seg` radio groups (Rating, Flag, Edits),
  `.fl-opt` chips for Camera and Lens (only values read so far), ISO and Date inputs (`aria-label` "ISO from", "Date from"...), `[data-filter=albums]`
  (`.fl-album` rows: `.fl-pick` filters by it, `.fl-ic` rename / delete (delete asks "Delete?"), `[data-filter=new-album]` creates one) and `.fl-reset`.
  Active criteria show as `button.fl-chip[data-filter=chip]` (click removes). The filter is one global state, so it stays when moving between screens.
  The editor strip's Filter button is `.sb [data-filter=button]` (the library behind it has its own copy in the DOM, so scope the selector). With photos ticked in the strip:
  `select.sb-album` (Add to album…, New album… swaps it for the same `[data-filter=new-album]` row: name field + Save + Cancel) and, while an album filter is on, "Remove from album".
- **Bottom dock `.ph-dock`:**
  - `button.ph-add`, "Add photos / From your gallery": opens the media input.
  - `button.ph-files[aria-label="Files, includes RAW"]`: opens the files picker.
- **☰ top left** opens the sidebar drawer (`.sl-lib.drawer`). Tap `.sl-lib-scrim` to close it. On a phone the drawer
  lists only Recent, Photo library, Files RAW and recent folders: no Drive, Dropbox, FTP or ShotDrop.
- **Wait for `.ph` before tapping.** PhoneHome renders nothing until recents load from IndexedDB, then animates in over
  about 0.5–1.2 s.
- **"Add photos"** clicks a real file input, so Playwright's `filechooser` event works. **"Files"** uses
  `showOpenFilePicker` in Chromium, which can't be scripted: call `setInputFiles` on `input[accept*=".nef"]` instead.
- After Back from the editor, the photo shows as a recent tile `button.ph-gcell[aria-label="Open <name>"]`.

### Desktop home (`Home.tsx`, or `Recent.tsx` once there are recents)
- **Buttons:**
  - "Open photos"
  - "Open folder"
  - "Google Drive"
  - "Dropbox": only when the build has a key.
  - "ShotDrop live"
  - "FTP / SFTP": Electron only.
- **Recent view:**
  - Search `input[aria-label="Search recent photos"]`.
  - View toggle `[aria-label="Large icons"]` / `[aria-label="Details"]`.
  - Size `input[aria-label="Thumbnail size"]` (96–320).
  - Cards `.sl-card-recent`, each with an "×" button `[aria-label="Remove <name> from recents"]`.

### Sidebar (`aside.sl-side[aria-label="Sources and folders"]`; left on desktop, a drawer on phones)
- "Library › Recent".
- Sources:
  - Desktop: "Photos on this device".
  - Phone: "Photo library" and "Files RAW".
  - Also "Folder on this device", "Google Drive", "ShotDrop live".
- Folder tree `button.sl-tree-row`. Carets: `[aria-label="Expand"|"Collapse"]`.
- Recent folders `button.sl-rec-row`.

### Add menu
- **Desktop:** `button.sl-add-btn` "Add" opens `[role=menu]`, whose menuitems match the sources above.
- **Phone:** a floating button bottom right, `button.sl-fab[aria-label="Open new photos"]` ("New photos"). It opens
  "Photo library" and "Files (incl. RAW)".
- The menu closes on Esc or an outside click.

### Library (`Library.tsx`)
- **Header:**
  - Breadcrumbs.
  - "N photos · M edited".
  - A "read-only" pill, when the source can't be written to.
  - Desktop: inspector toggle `[aria-label="Inspector"]` (key I).
  - Phone: `[aria-label="Home"]` and ☰ `[aria-label="Sources and folders"]`.
- **Tools row:**
  - Search: `input[aria-label="Search photo names"]`.
  - Filter chips: `.sl-chips[aria-label="Show"] button[role=radio]`, with the options All, RAW, JPEG, Video, Edited,
    Picks and Rejects. Chips with a count of 0 are hidden.
  - Sort: `select[aria-label="Sort by"]`, plus `[aria-label="Sort ascending"|"Sort descending"]`.
  - Size slider (desktop) and Large icons / Details toggle.
- **Photo cards:**
  - Selector: `div.sl-card[role=button][data-shot=<id>][aria-label=<file name>]`.
  - State classes: `sel` (selected), `focus`, `dim` (rejected).
  - Checkbox: `[role=checkbox][aria-label="Select <name>"]`. Always shown on desktop; on phones only while selecting.
  - Badges: RAW/JPG/VID, Edited, P (pick), X (reject).
- **Desktop mouse:**
  - Click: select.
  - Ctrl+click: toggle.
  - Shift+click: range.
  - **Double-click: open.** Photos open in the editor; videos open in the viewer.
  - Folder cards open on a single click.
- **Phone touch:**
  - Tap a card: selects it and opens its details sheet (**not** the editor). Tap "Edit" in the sheet, or double-tap
    the card.
  - **Long-press 450 ms** (touch or pen, not mouse): starts multi-select. After that, taps toggle; deselecting the last
    photo ends it. `page.touchscreen.tap` is too short to trigger this: dispatch `pointerdown` with
    `pointerType:'touch'`, wait at least 450 ms, then send `pointerup`.
  - There is no pull-to-refresh, swipe or pinch in the library.
- **Details view:**
  - Table: `.sl-details[role=table]`.
  - Sortable headers: `button.sl-th` (Name, Type, Modified, Size).
  - Rows: `.sl-dt-row[data-shot]`. Double-click a row to open it.
- **Bulk bar** `.sl-bulk[aria-label="Selected photos"]`, shown with 2 or more selected:
  - "Pick", "Reject", "Unflag".
  - **"Edit"**: opens the first photo; the rest go in the filmstrip.
  - `[aria-label="Clear selection"]`.
- **Inspector** `aside.sl-info[aria-label="Photo details"]` (right column on desktop, bottom sheet on phones):
  - Main button "Edit" ("Play" for a video).
  - "View full size".
  - Flags `[aria-label="Flag"]`: "Pick P", "Reject X".
  - Phone: close with the grabber `[aria-label="Close details"]` or by tapping the scrim.

### Viewer (`Viewer.tsx`)
- **Controls:**
  - "‹ Back".
  - "100%"/"Fit", `title="Fit / 100% (Z)"`.
  - `[aria-label="Previous"]` / `[aria-label="Next"]`.
  - "Edit", `title="Edit this photo (E)"`.
- **Mouse:** click the image to zoom at that point; drag to pan while zoomed.
- **Touch:** swipe more than 60 px sideways (when not zoomed) for next or previous. Tap the image to toggle Fit / 100%
  (at 390 px wide the 100% button is hidden). Pinch is the browser's own zoom.

## 6. Editor on desktop

The layout is a three-column grid: tool rail | photo | tool sheet (340 px), with a filmstrip underneath.

- **Tool rail, left** `nav.ed-dock[aria-label="Edit tools"]`:
  - Buttons: `button.ed-tool` with `aria-pressed` and `title="<Tool> (Alt+N)"`.
  - Same tools, names, order, icons and colours as the phone's EDIT root: **Looks, Adjust, Areas, Retouch, Crop, Auto, Edits** (each icon tinted by its colour, the lit button's background tinted from it, a small dot = "has edits"). Export is not on the rail: it is the top bar's button (its ▾ menu › "Export options…" opens the Export sheet). Videos have no Retouch and no Auto; Auto also needs the AI feature on.
  - Click the active tool again to close its sheet.
  - Keys: Alt+1…7 **toggle** the rail's tools in the order shown (Alt+1 Looks, Alt+2 Adjust, Alt+3 Areas, Alt+4 Retouch, Alt+5 Crop, Alt+6 Auto, Alt+7 Edits; with fewer buttons, fewer keys).
  - The editor opens with the last-used tool (default **Adjust**), so Alt+2 straight away *closes* Adjust. Read the
    button's `aria-pressed` before toggling. A saved tool of Light / Colour / Detail (`shotdrop.edit.tool`) opens Adjust on that tab.
- **Tool sheet, right** `aside.ed-sheet.t-<tool>`:
  - Header `.ed-sheet-h`: the tool's icon (`.ed-sheet-i`) and title `.ed-sheet-t` in the tool's colour, and an "N changed" count.
  - Adjust only: a Dial/Sliders switch `[aria-label="Control style"]` (not on the Curve tab).
  - ⓘ `button.inf[aria-label="What this means"]` (`aria-expanded`) where the tool has how-to text (Adjust › Effects, Retouch, Crop, Export): opens `p.ed-info` under the header. The panels themselves carry no static how-to captions.
  - Reset icon `button.rst[aria-label="Reset this"]` (shown once something changed; on Adjust it resets the current tab only).
  - Close: `[aria-label="Close"]` or Esc.
  - **Adjust** is one sheet with a tab strip `[role=tablist][aria-label="Adjust"] [role=tab]`: **Light, Colour, Detail, Effects, Curve** (`aria-selected`; a dot = has edits; the last tab is remembered in `shotlab.edit.adjustTab`). The tabs now hold the same values as the phone's (the phone's lists, as Dial chips or Sliders, each with its ParamIcon; Slider rows show the icon before the label). **Light**: the `.mf-hist` ToneHist on top (Blacks / Shadows / Highlights / Whites shaded; the Dial's chosen value lights its region). **Colour**: Pick white balance, Temp, Tint, Vibrance, Saturation, then two accordions `.ep-group` **Mixer** (`ParamIcon mixer`, orange) and **Grade** (`ParamIcon grade`, magenta), each with an edited dot `.dot`. Mixer: `.mf-bands` BandBars (band swatches; tapping one focuses its slider), `.mf-chips[aria-label="Mixer channel"]` Hue / Saturation / Luminance (default Saturation), the 8 band sliders. Grade: `.mf-chips[aria-label="Tonal range"]` **Global** (default) / Shadows / Midtones / Highlights, the `.mf-wheel` GradeWheel, then Hue (0…360, reset 30), Amount, Lum (±100) and Balance (±100). **Detail**: the `.mf-patch` DetailPatch (Before | After, centre at 3x), `.mf-dn-head` "Denoise" with its status (and spinner), the Off | Fast | Best chips `.ad-chip` (always shown) with the model download button right under them, then Sharpen (+ Masking), Texture, Clarity, Dehaze, Noise, Colour noise and "Denoise" (the amount, only while it is on), then the model note, "Clear AI cache" and the licence line. **Effects**: Tonal focus chips `.mf-chips[aria-label="Tonal focus"]` Off / Shadows / Mids / Highlights, then Glow, Halation, Fringe, Vignette, Grain (+ Size, Roughness only while Grain is above 0), Midpoint and Vignette feather (only while Vignette is not 0), Flare (+ Flare size while above 0; the source is the draggable `button.flare-dot` on the photo while this tab is open), and Focus darken / Focus grey while Tonal focus is on. **Curve** = the phone's channel chips (RGB / R / G / B) and curve graph, plus the four parametric sliders.
  - **Helper graphs (desktop)**: the same graphs as the phone's (see the new phone editor's "Helper graphs"), shown while their value is selected. **Dial view**: `.dl-gfx` under the ruler, for the chosen chip. **Sliders view**: `.ep-sl-gfx` under the slider last touched or focused (`label.ep-slider`, also the Mixer's band sliders and the Vignette ones). On Light: ToneResponse; Colour: Vibrance / Saturation / a Mixer band: ColourScope; Effects: Vignette / Midpoint / Vignette feather: FalloffProfile. **Effects** also has the Before | After `.mf-patch` on top (above the Tonal focus chips) and, with Tonal focus on, `.mf-hist.tone-g` ToneFocusGraph under the chips. **Curve**: the graph sits on a faint histogram. **Areas > MASK**: Range, Luminance: ToneRangeGraph (`.mf-hist.tone-g`) and Colour: HueRangeRing (`.tone-ring`) right under the Luminance | Colour chips; with the Radial tool, `.ep-sl-gfx` FalloffProfile under the **Radial feather** slider. **Crop panel**: `.cr-gfx` under the **Perspective** heading (KeystoneGrid, follows the five sliders) and under **Lens** (LensGrid for Distortion / Corners, FringeSplit for the two fringe sliders), always visible. **Export sheet**: see below.
  - **Auto** (`.ed-sheet.t-ai`): the AI bar hosted in the sheet (same content as the phone's Auto drawer: ask box, Auto edit, Quick fix, suggestions). While it is open the bottom AI bar under the photo is hidden (one `input[aria-label="Ask AI"]` at a time; key A focuses whichever is shown).
- **Top bar, left `.ed-title`:**
  - File name.
  - Version chips.
  - RAW/JPEG/VIDEO badge.
  - "by" badge (AI / Auto / Matched / Edited).
  - Versions chips `.vs-chip` only while the photo has more than one version (with a single version there is no "Edit" chip; use ⋯ › Versions).
  - Pick `button.ed-pick.ic[aria-label="Pick"]` and Reject `button.ed-pick.ic.rej[aria-label="Reject"]` (the phone's check and cross icons, `aria-pressed`).
- **Top bar, right `.ed-top-actions`:**
  - `[aria-label="Undo"]`, `[aria-label="Redo"]` (icons).
  - **Export**: `.ed-export-go` ("Export"; the format is in its tooltip and in the menu), plus `.ed-export-more[aria-label="Export options"]` (▾) for the menu; the menu's "Export options…" opens the Export sheet.
  - **⋯** `.ed-more[aria-label="More"]` opens `.ed-more-menu[role=menu]`, the phone's PHOTO entries with their icons: **Compare** (split view, key Y), **Versions ▤** (opens `.ed-more-vs` with the version chips and `.vs-add` "+ New version"), **Save as my look** (opens `form.ed-save-pop`, see §12), **Reset all** (no confirmation; undoable) and **Full screen**.
- **On the photo, bottom `.ed-canvas-actions`:**
  - Zoom group `[aria-label="Zoom"]`: "Zoom out", the value (click it for Fit ↔ 200%), "Zoom in".
  - "Histogram".
  - "Compare" (key Y).
  - "Outlines" (Areas/Retouch only).
  - Minimap `.ed-minimap[aria-label="Zoom navigator"]`: shows when zoomed in. Click or drag it to move the view.
  - **Full-detail zoom.** The live preview is a 2048 px working image (3072 px on desktops). Once the zoom shows more screen pixels than that
    (and the photo is bigger than the working image), the visible part is developed from the full-size file ~150 ms after the zoom or
    pan stops (~300 ms after the last edit), so zoomed views show full-resolution pixels after a short delay. It is a
    canvas inside `.edit-zoom`: `.edit-detail[data-detail="ready"]` is a div wrapping a canvas (it only exists while ready; wait for it in tests,
    `pointer-events: none`, under the overlays). Any zoom, pan, photo or edit change removes it at once. Not shown for Before,
    split compare, "show what this affects", clipping stripes, a hovered look, or the Crop / picker views. Region size is
    capped (2048 px on touch devices, 4096 on desktop, and the viewport in device pixels). A photo needs to be larger than
    2048 px on its long edge: `docs/media/*.jpg` are not, so make a bigger JPEG to test.
- **AI bar** under the photo: `input[aria-label="Ask AI"]`. See §11.
- **Filmstrip** `.filmstrip button.thumb[title=<name>]`, current one `[aria-current]`:
  - Click: switch photo.
  - Ctrl+click or Shift+click: tick photos for batch work.
  - The StripBar above it filters All / Picks / Edited / Not edited / ★1+ / ★3+ / ★5. Each filmstrip thumb has a 5-star row (shown on hover, selected, or once rated; click the current star to clear). On phones the stars and Reject are in the editor's More menu.
- **Canvas:** `canvas.edit-gl[aria-label="<name>, edited preview"]`.

## 7. Editor on a phone (new immersive editor, the default)

At **360×740 to 390×844**, from top to bottom (the stacked menu, `docs/PLAN-menu-stack.md`, all five stages done). The page keeps `scrollWidth` equal to the screen width at 360:

```
┌──────────────────────────────────────────┐
│ ‹  ↶ ↷  ◐   [DN]   Export JPEG ▾    ⋯    │  slim top bar: floating icons over the photo (~44 px)
│ ▢ Exposure                               │
│ ▢ Contrast       PHOTO (starts at top)   │  setting strip down one side
│ ▢ …                                      │
│                              ╭── dial ──│  quarter-circle corner dial, above the stack
│                              │ Exposure  │
│ ╭ ● EDIT                 ▤ ▥ ◔ ◎ ⌗ ✦ ╮   │  strip: the level behind (tap = back to it)
│ ╭ ● ADJUST  ▪▪▫▫                  ⟲ ╮    │  front card: depth pips, "Reset this"
│ │  Light | Colour | Detail | Effects │   │
└──────────────────────────────────────────┘
```

**The stack** (`edit/MenuStack.tsx`, in the bottom panel `.imb`). Levels, each its own colour. The photo (`.edit-zoom`, aspect set by `--ar` on `.edit-canvas`) is top-aligned under the slim top bar at every depth, never vertically centred (it recentres only while cropping). Strip pills show their name fully or not at all (`.ims.names`), never a clipped letter; every strip pill has an icon (`.ims-i .ic svg`). Chips (`MfChips`) carry an icon in their own colour (`ParamIcon` key) or a colour dot:

| Level | Front card holds | Reached by |
|---|---|---|
| **EDIT** (root) | `nav[aria-label="Edit menu"]`: buttons **Looks ▤, Adjust, Areas, Retouch, Crop, Auto ▤, Edits ▤** (▤ = opens a drawer, a ⌄ chevron `.opn .chev` = opens a deeper level, a dot `i.has` / `i.dot` = has edits, never "opens"; every tool, tab, chip and strip pill has its own colour icon, `style --tc`) | start state |
| **LOOK** | `.mf-chips` Tones as `button.mf-chip[role=radio]` (Corrected, Warmer, Golden, …); `.mf-acts` buttons **Save as my look** (opens `form.mf-name`: `input[aria-label="Look name"]`, Save / Cancel; saves the look only), **Remove look** (takes the look off and returns to EDIT), **Browse looks ▤** (reopens the Looks sheet). Strength, Pop (built-in looks only) and Vignette (looks that have one) are values on the strip/dial (keys `strength`, `pop`, `vignette`; none for a whole-edit preset). Code: `lvLook(target)` takes `{kind:'photo'}` or `{kind:'area', i}` so the area look can reuse it | Looks ▤ › pick a look in the sheet (a tap only previews it and shows the sticky bar `.lk-confirm[aria-label="Use this look?"]` with `button.mf-btn.go` **Use this look** and **Cancel**; Use this look applies it, closes the sheet and pushes LOOK; Cancel or closing the sheet drops the preview and keeps the previous look; **TONE cards act at once**: the **Colour** row at the top of the sheet (`section.lk-sec` whose `.lk-h` reads "Colour", grid `.lk-grid.tones`: Corrected, Warmer, Golden, …; ids `tone-*`) sets the white balance on the spot, with no bar, and the sheet stays open. **LOOK cards** (every other `section.lk-sec`: AI, the groups Boudoir, Clean & crisp, …, My looks; `button.lk-card` with `.lk-name`) only preview and raise the bar; so do not wait for LOOK after a tone tap. The already-applied look's card, and Natural, also act at once); Edits ▤ › the Look row (labelled with the look's name) |
| **ADJUST** | `[role=tablist][aria-label="Adjust"]` with `[role=tab]` **Light, Colour, Detail, Effects, Curve** (switch in place; the last tab is remembered, `shotlab.edit.adjustTab`). Each `[role=tab]` has an icon (own colour). Per tab, under the tabs: **Light** `.mf-hist[role=img]` live histogram with the four tone regions shaded (Blacks, Shadows, Highlights, Whites; the strip's chosen one is lit); **Colour** `button.mf-link` **Mixer ⌄**, **Grade ⌄** (dot = has edits) and `.mf-tt` the Temp / Tint gradients with a marker; **Detail** `.mf-patch-wrap canvas.mf-patch` the photo's centre at 3x, split **Before** (as shot) | **After** (Sharpen / noise check); **Detail** `.mf-dn-head` "Denoise" + status (`.spin` while downloading, checking, waiting or running) and its `[role=group][aria-label="Denoise"]` **Off | Fast | Best** chips, always shown, no switch (Best may need its model first: `button` "Download 117 MB and turn on" right under the chips, then "Checking the download…" after 100%; video shows "Best works on photos, not video"); **Effects** `[role=radiogroup][aria-label="Tonal focus"]` chips Off / Shadows / Mids / Highlights (`[role=radio]`, `aria-checked`), plus the hint "Drag the flare source on the photo." while Flare > 0; **Curve** `[role=radiogroup][aria-label="Curve channel"]` chips RGB / R / G / B and the graph `svg.mf-curve` | Edit › Adjust |
| **RETOUCH** | the old Retouch tool row (Spot fix / Dodge / Burn chips, Heal / Fill, item actions) | Edit › Retouch |
| **CROP** | `CropRow` (rotate, flip, aspect chips `.cr-asp`, each with a little frame `i.ar` of its ratio) + `button.mf-link` **Perspective ⌄**, **Lens ⌄** | Edit › Crop |
| **PERSPECTIVE** | `button.mf-sw[role=switch]` "Constrain crop" (`aria-checked`) | Crop › Perspective |
| **LENS** | nothing: the card is just its header (the values are on the strip) | Crop › Lens |
| **MIXER** | `.mf-bands[role=group][aria-label="Mixer bands"]` 8 bars (one `button.bd` per band, aria-label "<Band> <value>"; the bar is the current channel's value; a tap selects that band on the strip) and `[role=radiogroup][aria-label="Mixer channel"]` chips Hue / Saturation / Luminance; the strip lists the 8 bands as values (pills `Red`, `Orange`, `Yellow`, `Green`, `Aqua`, `Blue`, `Purple`, `Magenta`, each with a colour dot) | Adjust › Colour › Mixer |
| **GRADE** | `[role=radiogroup][aria-label="Tonal range"]` chips Shadows / Midtones / Highlights / Global (**Global is selected each time GRADE opens**), and `.mf-wheel[role=img]` (a small colour wheel whose dot follows Hue and Amount); strip values **Hue** (0…360, reset 30), **Amount** (0…100), **Lum** (±100), **Balance** (±100, all ranges) | Adjust › Colour › Grade |
| **AREAS** (colour orange) | `.ma-row` of `span.ma-chip` per area: `button.ma-main[aria-label="Open <name>"]` (overlay colour dot + name; a tap opens AREA n, a **long press (500 ms) goes straight to its MASK**) and the eye `button.ma-eye[aria-label="Hide <name>"|"Show <name>"]` (`aria-pressed`; hides the area's effect), then `button[aria-label="New area"]` and `button[aria-label="Layers: every area and its pieces"]` (Layers ▤ opens the Layers sheet, the long list). One-line hint under them. With no area chosen nothing is on the strip or dial | Edit › Areas (also the Edits history's Areas rows jump to AREA n) |
| **NEW AREA** | `.na-grid` of nine `button.ap-tile[aria-label=<Object|Tap|Brush|Smart brush|Radial|Gradient|Parts|Sky|Range>]` (coloured icon + name; disabled at the area limit). **One tap** makes the area and opens MASK on that tool (Tap, Object, Brush, Smart brush: the area appears with the first piece; Radial: a radial in the centre; Gradient: a fade across the middle; Parts / Sky: Parts open (Sky lit); Range: Luminance range). Cancel in MASK takes a new area away again | Areas › New area |
| **AREA n** (label = "<name> · Light" / "Colour" / "Detail", the tab) | **This level IS the area's Adjust** (stage 4, owner request): tabs `[role=tab]` **Light, Colour, Detail** (no Effects or Curve: the area renderer has nothing for them; the last tab is remembered per area, not saved) with the photo's icons, colours and ranges (Exposure ±4 EV, the rest ±100, Sharpen 0…100; area-only extras at the end of their tab: Colour **Colour wash**, **Wash hue**, **Match colour**; Detail **Blur**). Colour has `button.mf-link` **Mixer**, **Grade** (the area's own `adj.hsl` / `adj.grade`; MIXER / GRADE levels as for the photo). The tab's Reset this resets only the area's keys. Under the tabs one compact row `.ma-sec`: `button[aria-label="Edit mask"]` (pushes MASK), `button[aria-label="Look for this area"]` (pushes LOOK, amber dot when the area has one) and `button.ma-more` ⋯ (pushes the actions level). Only this area's rings and handles show on the photo; the other areas are small dots (tap one to switch) | Areas › an area chip, a tap on the area on the photo or on its dot, **Done** in MASK (a new area lands here too) |
| **<name> · MORE** (orange) | `AreaActsCard`: `[role=radiogroup][aria-label="Edit the inside or the outside"]` chips **Inside** (blue ring) | **Outside** (amber square), `aria-checked` (Outside = `invert`); buttons `.ma-act`, each with an icon in its own colour: **Hide** / **Unhide** (hides the area's effect, same as the eye on its AREAS chip), **Show** (`aria-pressed`, shows the area in red on the photo), **Rename** (opens `form.mf-name` `input[aria-label="Area name"]`, Save / Cancel), **Duplicate**, **Delete** (`.ma-del`, icon and text red `#ff5a5f`; asks first: `[role=alertdialog][aria-label="Delete <name>?"]` with **Keep** / **Delete**, then back to AREAS) | AREA n › ⋯ |
| **<name> · LOOK** (purple) | `lvLook({kind:'area', i})`: value **Strength** (0…100, reset 100); `button.mf-btn` **Remove look** (back to AREA n), **Browse looks ▤** (opens the Looks sheet `[aria-label="Looks"]` showing each look on the area; picking one closes it). No Tones chips or Save as my look for an area | AREA n › Look |
| **MASK** (red) | the mask UI on the card: `.mtools` tool row (Hand, Object, Tap, Brush, Smart, Radial, Gradient, Parts, Range; no "Add a piece with" label), the `.mseg` **+ Add | − Take away** switch (Brush/Smart: Colour, Edges chips; Radial: its options, below) and, only while there's a live message (Object coaching, "+ Added …", "Finding its outline…", a Hand marker, "tap the photo to pick the colour" for Range), the pill `.mh.row` in that row instead of the options (no ⓘ in it). The tool how-to is behind the **ⓘ on the card header** `.mf-head button.inf[aria-label="What this means"]` (a level shows it when it sets `StackLevel.info`; MASK does), which opens the `ImDrawer` "Marking an area" (mask colour + legend; the dial hides while it's open), and under them, on the same card: **Range** `.imb-rt-sub[aria-label="Range"]` (Luminance | Colour chips, Remove) or **Parts** `.mparts` icon grid when those tools are selected (they no longer replace the tool row, and there is no "Tools" back button). Then `.imb-maskbar`: **Cancel** (discards everything done to the mask since MASK opened; a new area is removed), undo `[aria-label="Undo the last mask step"]`, redo `[aria-label="Redo the mask step"]`, **Done** (back to AREA n, i.e. the area's Adjust; to AREAS if the new area got no piece). The layers summary pill `button.mtop-name` (opens the Layers sheet) now sits **in the slim top bar** while a mask is built (`.ed-top-actions .mtop`: back · Undo · pill, flexible width, name ellipsized · Export · ⋯; Redo, Compare and AI Denoise are hidden to make room, Undo / Redo are on the card too; at 360 px it fits, the pill is not over the photo) and holds the overlay colour dot `.mtop-dot` (see Mask overlay colour). With the **Radial** tool its options sit in the + Add / − Take away row (no group of their own; short labels "Match", swatch, "Edges"; accessible names unchanged): **Match colour** `button[aria-label="Match colour"]` (switch chip `aria-pressed`; on = the ACTIVE radial keeps only colours like the one sampled at its centre, saved on that radial as `match` 0..100 and `mc`; then a swatch chip `[aria-label^="Match colour swatch"]` appears: tap it, then tap the photo to re-pick the colour, and a strip value **Match** 1..100 (reset 30) sets the tolerance) and **Stop at edges** `button[aria-label="Stop at edges"]` (switch chip; on = that radial fills out from its own centre and stops at edges, `edges: true`). With a radial or gradient **picked** (just added, or its handle grabbed) in the Radial / Gradient tool: the + Add | − Take away switch shows and flips THAT piece (not the first piece, which always adds) as well as the next ones; a red trash `.mf-head button.del[aria-label="Delete the selected marker"]` on the MASK header deletes it (phone; desktop has the same trash in the row); a picked or new radial puts **Match** (`rmatch`, icon two drops in orange) on the dial first. **Both start on** for every new mask radial (New area › Radial, the Radial tool's first radial, a tap on empty photo): `match: 30`, `mc` sampled at its centre, `edges: true`. Both belong to the radial (mask.rad or a radial part, each its own), so they follow it when it moves or resizes, and a second radial has its own. Old recipes without them are unchanged; the Colour range / Tap pieces the earlier version made stay as normal pieces. Smart (Colour / Edges chips) and Brush (Brush size, Softness on the strip) are unchanged. Values of the tool (Sensitivity, Feather, Brush size, Radial size, Range From / To / Smooth) are on the strip and dial | AREA n › Mask; a long press on an area chip; Areas › New area › a tool |

- **Captions:** the phone stack's cards carry no static how-to text ("swipe the photo", "pick a group"). Text on a card is only a live readout (output size, trim, estimate, progress), a blocker or error, a confirmation, or the mask hint pill. How-to lives in the mask ⓘ legend (phone: the MASK card header's `button.inf`; desktop: the pill's `button.mh-i`; it also says the first piece always adds) and the gesture tip (⋯ › View › Gestures help), which also covers typing a value and the flare dot.
- **Curve graph** (`svg.mf-curve`, 120 px tall; `circle.pt[data-pt]` are the points, 2 to 5): tap an empty place to add a point, drag a point to move it (touch target 48 px; the ends move up and down only), double-tap an interior point to remove it. Edits write `curve` (RGB), `curveR`, `curveG`, `curveB` (a straight line removes the key). Strip values on the Curve tab: **Shadows, Darks, Lights, Highlights** (±100, `curvePara`). While a finger is on the graph the strips behind the card hide (`MenuStack` `compact`) so the photo keeps 55%.
- **Helper graphs** (new phone editor; all `role=img` with a live `aria-label`, no static captions, drawn in the value's own colour). **On the cards** (no extra rows): on the Curve tab the graph sits on a faint histogram (`.tone-under > .hs`, the channel's colour); on the Effects tab, while **Tonal focus** is on, `.mf-hist.tone-g` ToneFocusGraph (kept range lit, the rest dimmed by Darken, a strip showing a colourful tone through Darken and Desaturate, `−darken ◐ grey` readout) takes the slot under the chips, and while a **Grain / Grain size / Roughness / Glow / Halation / Fringe** value is the chosen one the Before | After `.mf-patch-wrap canvas.mf-patch` takes that slot instead (same canvas as Detail, redrawn on tab and value change). **In the value readout, only while that value is slid** (dial drag, or a swipe on the photo) and gone on letting go: `.imb > .imb-gr` (class `right` / `left` / `center` = the slider side; a dark plate in the curve's corner, scaled 0.82; `ImBottom` prop `graph`). Light **Exposure / Contrast / Highlights / Shadows / Whites / Blacks** (photo only, not areas) `svg.tone-resp` ToneResponse (the combined tone curve over the identity diagonal); **Vignette / Midpoint / Vignette feather** `.mf-opt` FalloffProfile (brightness against distance, the ramp's start and end marked); **Radial feather** in the MASK level (`rfeather`) FalloffProfile radial; **Vibrance / Saturation** `canvas.sg-scope` ColourScope (vectorscope of the preview, chroma gain 2.5x clamped to the rim, skin line) and the **Mixer's eight bands** the same scope with the band's hue sector lit (`aria-label` "Colour scope, N degree band lit"); **Lens Distortion / Corners** LensGrid, **Red/Cyan and Blue/Yellow fringe** FringeSplit, **Perspective Vertical / Horizontal / Rotate / Aspect / Scale** KeystoneGrid (all `.mf-opt`); the MASK **Range** values (From / To / Smooth for Luminance: `.mf-hist.tone-g` ToneRangeGraph, the histogram with the picked band lit and its soft edges; Range / Smooth for Colour: `.tone-ring` HueRangeRing, the hue ring with the reach lit) show in the same slot (the MASK card has no room for them). Playwright: drag the knob `.imb .knob` with CDP touch events and check `.imb-gr` mid-gesture (`count() === 1`); after the touch ends it is gone.
- **Flare:** Effects strip **Flare** (0…100) and, while it is above 0, **Flare size** (0…100, reset 50; recipe `flareSize`). The source is a dot `button.flare-dot[aria-label="Flare source: drag to move"]` on the photo (48 px target; writes `flareX`, `flareY`). Vignette's **Midpoint** and **Vignette feather** show only while Vignette is not 0; Grain's **Size** and **Roughness** only while Grain is above 0; **Focus darken** and **Focus grey** only while Tonal focus is not Off.
- **Denoise** on a phone (photos and video): the Detail tab has `button.mf-sw[role=switch][aria-label="Denoise"]` (with a status text); tapping it opens `.ad-box` with chips `[role=group][aria-label="Denoise"] .ad-chip` **Off | Fast | Best** (`aria-pressed`). Fast is a GPU filter, nothing to download, any photo or video. Best is the AI model, photos only (a video shows "Best works on photos, not video"), and asks before its one-time download (RawNIND 31 MB for Bayer RAWs, NAFNet 117 MB for everything else). While Fast or Best is on the Detail strip gets **Denoise** (key `aiDn`, 1…100, reset 50). The top-bar `button.ed-dn` opens the same chips in `.ed-dn-pop`.
- At the EDIT root nothing is chosen: no setting strip, no dial, no readout row, photo swipes do nothing (a tap on the photo
  still dims nothing). Inside a level the strip, dial and swipes show that level's values exactly as the groups did
  (Straighten for CROP, Vertical… for PERSPECTIVE, Distortion… for LENS; same param keys as in §10).
- **Looks**, **Auto**, **Edits** (and **Layers**, **Versions** from inside the stack) open drawers, because they are long lists. **Looks** is a browse list only: picking a look closes it and opens LOOK. **Areas** pushes the AREAS level (see the table). The breadcrumb and strips say where you are (Edit › Areas › <area> › Mask). Going back from AREAS (strip "Back to Edit") leaves area mode. **Edits ▤** (root only) opens the Edits history drawer.
- **Going back:** tap a strip `button.mstrip[aria-label="Back to <Level>"]` (e.g. "Back to Edit", "Back to Crop"), or the
  breadcrumb pill `.mpocket` (`button.mcrumb[aria-label="Back to <Level>"]`) that older levels fold into, or press **Escape**,
  or the phone's **Back** (each level past the root holds one history entry: `popstate` pops one level; with a drawer open
  Esc / Back belong to the drawer). The card's **Reset this** icon `[aria-label="Reset this"]` shows when the level has
  something to reset. What each one resets: **Adjust** the open tab's values and the settings behind them (Light: exposure…blacks; Colour: temp, tint, vibrance, saturation, Mixer, Grade, and the look label as before; Detail: sharpen + masking, texture, clarity, dehaze, noise + colour noise + AI Denoise; Effects: glow, halation, fringe, flare, vignette, grain (+ size, roughness), tonal focus); **LOOK** Strength 100%, Pop Normal, Vignette 100% (the look stays); **CROP** rotate, flip, straighten, crop, aspect (Perspective and Lens keep their own); **Perspective / Lens** their values. Retouch has none (its marks are in the Edits history).
- **Height cap:** the card plus at most 2 strips (34 px each); the whole bottom panel is capped at 45% of the viewport, so the
  photo keeps at least 55%: older strips fold into the pill first, then the card scrolls (`.mfront` has a max-height).
  `--stack-h` on `.ed` is the stack's height. The corner dial sits above the stack and the strip is on the opposite side.
- Motion: spring transitions (motion/react), transform/opacity only, `prefers-reduced-motion` respected.

**Top row, left to right**

| Control | Selector |
|---|---|
| Back (done) | `[aria-label="Done: back to the photos"]`. The whole top row is a slim overlay on the photo (round, blurred icons with a soft shadow); the photo starts at the top of the screen |
| Undo / Redo | `[aria-label="Undo"]`, `[aria-label="Redo"]` |
| Compare | `button.im-cmp[aria-label="Hold to see the original"]`: shows the original only while pressed (pointerdown/up) |
| Denoise | `button.ed-dn` (its aria-label describes the state; opens `.ed-dn-pop` with Off \| Fast \| Best when a choice is needed). See §11 |
| Export | `.ed-export-go` ("Export JPEG"): a **tap** exports now with the saved options (a download in a browser). **Press and hold** (~400 ms) it, or tap `.ed-export-more[aria-label="Share and export options"]` (the ▾ / share icon), to replace the EDIT stack with the EXPORT stack (below). There is no ▾ popover or Export drawer on the new phone editor (the classic editor has them) |
| More | `.im-more[aria-label="More"]` (⋯) replaces the stack with the PHOTO stack (below); tap it again to close |

**EXPORT stack** (hold Export or tap ▾). The levels are `.mstack` cards; the first strip `button.mstrip[aria-label="Back to Edit"]` returns to the editing stack exactly as you left it (also Escape / Android Back). Breadcrumb: Edit › EXPORT › SIZE | FINISH › WATERMARK | BATCH | MORE.
- **EXPORT card** (head "EXPORT"): chips `[aria-label="Export format"]` (only formats this browser can write: JPEG, PNG, WebP, AVIF, TIFF), `[aria-label="Colour space"]` (sRGB, P3, Adobe, ProPhoto, Gray: only those the format can hold), switch `.mf-sw[role=switch]` "HDR (gain map)" (JPEG, RAW photos with headroom only), chips `[aria-label="TIFF bit depth"]` (8-bit | 16-bit, TIFF only), then buttons `.mf-btn` **Export** (same as the tap), **Share** (only where the browser can share files) and **Save to device** (download; the one name for Download / Save as). Under them the tool row (`.mtool`): Size, Finish, Batch, More.
- **EXPORT card extras:** under the format and colour-space chips `.sg-est[role=img]` (ExportEstimate: file size against quality 50..100 for the chosen format at the output size, the current quality marked, "≈ x MB" read out; PNG and TIFF show just the size; its `aria-label` is "Estimated file size about …") and, in the HDR row, `.mf-hdr .sg-hrw[role=img]` (HeadroomMeter: SDR white to the photo's headroom in stops, "SDR only" while HDR is off, "+2.0 stops" on). The estimate encodes one 256 px sample at five qualities, debounced 400 ms and cached per format / output size / edit; it only exists while the EXPORT stack is open (the preview is copied to a 2D canvas then, and not otherwise).
- **Quality** is a value (1…100, reset 90, key `xquality`) on the strip and dial for JPEG, WebP and AVIF (none for PNG / TIFF). Tap the number (`.imb .v`) then the text in the stepper (`.ims-step [role=button]`) to type it (`.ims-step input`).
- **SIZE** card: chips `[aria-label="Resize"]` Original | Long edge | Megapixels | Percent (switching sets a sensible start: 2048 px, 8 MP, 50%). The size is a value (key `xsize`: px 100…long edge step 10, MP 0.5…100 step 0.5, % 5…100). Readout `[data-export="out-size"]` ("Output 533 × 800 px · ~0.4 MP", never larger than the original). Reset icon returns to Original.
- **FINISH** card: chips `[aria-label="Metadata"]` (No metadata | Camera info), `[aria-label="Output sharpening"]` (Off | Screen | Matte | Glossy), `[aria-label="Sharpen amount"]` (Low | Standard | High, when not Off), text input `[aria-label="File name template"]` with a live example, and the tool "Watermark" (⌄) opening WATERMARK.
- **WATERMARK** card: text input `[aria-label="Watermark text"]` (empty = none), chips `[aria-label="Watermark corner"]` (↖ ↗ ↙ ↘). **Size** (key `xwmsize`, 1…10 %, reset 3) and **Opacity** (key `xwmop`, 10…100 %, reset 60) are values on the strip and dial, shown once there is text. Reset icon removes the watermark. (No live preview on the photo yet.)
- **BATCH** card (the shared `Bulk`, card mode): chips `[aria-label="Which photos"]` This set | Picks | Whole session | Chosen (each with its count; Chosen = photos ticked in the gallery's Select mode, which phones in the editor don't have yet, so it shows a hint while empty), chips `[aria-label="How to apply"]` Match | Look only, buttons **Apply to N**, **Export N (JPEG|PNG|...)** (label uses the real format), **Stop** (while a job runs) and a progress line.
- **MORE** card: buttons "Save look as .cube", "Copy settings", "Paste settings", "Export all versions (N)" (disabled until there are two or more), switch "Render in tiles" and, when on, chips `[aria-label="Tile size"]` 512 / 1024 / 2048 / 4096.
- Videos: the EXPORT card is just "Export video (MP4)" (+ Stop while running) and the More tool.

**PHOTO stack** (⋯).
- **PHOTO card** (head "PHOTO"): chips `[aria-label="Pick or reject"]` Pick | Reject (tap the lit one to clear), `.stars` (`[aria-label="N stars"]`; tapping the current rating clears it), buttons **Compare** (side-by-side split, drag the line; close with "Close compare"; the hold-to-see-original `.im-cmp` button in the top bar stays as the quick peek), **Reset all** (swaps in `.im-more-ask[role=group][aria-label="Reset all"]` with **Reset** / **Keep**; Reset clears the recipe, look, switched-off values and selection, returns to the EDIT root), **Versions ▤** (opens the "Versions" drawer, always, with `.vs-add` "+ New version" even when none exist yet) and **Save as my look** (goes to LOOK with the name field open). Tool row: View.
- **VIEW** card: switch "Histogram", chips `[aria-label="Clipping warnings"]` Off | Warn | While sliding | Always, chips `[aria-label="Slider side"]` Left | Centre | Right, buttons Full screen, Hide controls (restore with `[aria-label="Show the controls"]`), Gestures help (goes to Adjust with the gesture tip), Classic editor, Record actions ▤ ("Stop recording" while recording).
- Edits ▤ lives on the EDIT root only. Close the Versions drawer with `.imd-scrim` near the top (`{ x: 180, y: 30 }`); drawers animate out, wait about 0.5 s.

**Setting strip** `.ims`:
- Starts 56 px below the top of the photo area (under the slim top bar); also in area mode (while building a mask the layers pill is in the top bar itself and the strip starts at 56 px).
- Only the round icon of a pill takes touches (`.ims-i .ic`); the name that opens beside it for ~1.5 s after a tap does not, so a swipe that starts over it still changes the value. The Range settings have their own icons: From `rlo`, To `rhi`, Smooth `rsoft` (Range, for colour, `rrange`).
- Pills `button.ims-i[aria-label="<Label> <value>"][aria-pressed]`, for example `"Exposure +0"`.
- **Tap a pill** to select that setting.
- **Tap the selected pill again** to switch the setting off or on. Its value is kept.
- The Colour tab adds `[aria-label="White balance picker"]` (outside Mixer and Grade). Mixer and Grade are levels (for an area too).

**Setting a value exactly (the reliable way on a phone)**
1. Tap the readout: `[aria-label="<Label> <value>: tap to type"]`.
2. A stepper `.ims-step` opens with `[aria-label="Less <Label>"]` / `[aria-label="More <Label>"]`.
3. Tap the number (`[title="Type a value"]`) to get `input[type=number][aria-label="<Label>"]`.
4. Type the value, then press Enter (Esc cancels). The stepper closes itself after 3.5 s idle.

**Sliders**
- **Corner slider** `svg.ims-corner` (positions right/left): a quarter circle with a radius of about 136 px.
  - Tapping more than 30 px from the knob jumps the value there.
  - Dragging more than 44 px off the arc gives fine mode (×0.12).
- **Arc slider** `.ims-arc` (position center): a strip about 70 px tall across the bottom, with a readout row
  `.imb-read` (only while a value is picked or there's a hint; the side is set in ⋯ › View › Dial side, there's no
  on-screen "Move the slider" button any more).
  - Tapping more than 26 px from the knob jumps the value there.
  - Dragging is relative: the full range is the track width.
  - Lifting the finger more than 44 px above the track gives fine mode (×0.12).

**Drawers** `div.imd[role=dialog][aria-label=<title>]`
- Titles: Looks (also the area's look picker), Auto, Edits, Versions, Layers, Marking an area (the mask legend). Export, Photo and Areas are stack levels, not drawers.
- Snap heights are 36 / 50 / 92 % of the screen. Drag the handle `.imd-h` to resize.
- **Close:** tap the clear scrim `.imd-scrim` above the drawer, or drag the handle more than 90 px below the lowest snap.
- **Edits drawer = history** (`ImHistory`, `.imh`): sections (`h3.imd-t`) Look, Light, Colour, Detail, Effects, Curve, Areas, Crop, Retouch, only the ones with changes; empty: "Nothing changed yet" (`.imd-none`). Each `.imh-r` row has `button.imh-main` (`[aria-label="<Label> <value>: go to it"]`: closes the drawer and jumps to that level with the value selected: Adjust tab + strip value, LOOK, CROP / PERSPECTIVE / LENS value, Retouch item, Area) and, where it can be switched off, `button.imh-eye` `[aria-label="Switch <Label> off|on"]` (`aria-pressed`; off shows "<value> off" and the row dims; Look, values, Areas and Retouch marks have it; Mixer, Grade, Curve, Crop rows don't). **No sliders and no Reset all in it.** After the list: "Layers ›" (with areas) and links "Looks ›", "AI ›", "Switch to the classic editor ›". Curve and Mixer/Grade rows jump to Adjust › Colour for now.

**Photo gestures:** touch only, see §15.
- One finger sideways changes the value; up/down picks the setting.
- Edits history row names: an applied look is a Look row labelled with the look's own name (e.g. "Candlelight", a saved look's name; its `imh-main` aria-label is `"<look name> <strength>%: go to it"`, or `"<look name> Whole edit: go to it"` for a whole-edit preset). A tone other than Corrected is a separate Look-section row labelled `Colour · <tone name>` (e.g. `Colour · Warmer`, value "on"); Corrected adds no row. Both jump to LOOK.
- Two fingers pinch and pan. A second finger cancels whatever the first finger started (the second-finger rule, §15). The new phone editor lets the photo go past its edges: at any zoom it can be panned out by 35% of the stage width / height (`OVERPAN`), with rubber-band resistance while the fingers are down and a spring back when they lift; zoom runs from 0.55 (below fit) to 8. The classic editor and desktop keep the photo inside its frame (no pan at fit, pan only within the zoomed image).
- Crop mode has its own pan rules: on the photo the one-finger swipe is the strip's value (a frame move needs a ~300 ms hold on the frame, handles move at once), two fingers still pinch and pan, double-tap Fit / 100% is off, and the corner handles move the crop at once.
- Tap dims or undims the controls; in AREAS / NEW AREA a tap on an area on the photo opens it (AREA n); in AREA n it switches to that area.
- Double-tap zooms.
- The **Hand** tool (first in the MASK tool row) pans the photo with one finger and grabs markers; it never adds to the mask. Layers ▤ (the pill in the top bar while a mask is built, or Areas › Layers) is the long list of every area and its pieces.
- There is no swipe to the next photo. Leave with Back.

## 8. Editor on a phone (classic editor)

To get it: set `localStorage['shotlab.edit.phoneEditor']='classic'`, or use ⋯ › View › "Classic editor". To go back: the
"New editor" button `.ed-to-new`.

- **Layout, top to bottom:**
  - Top bar (wraps to two rows):
    - `[aria-label="Back to the photos"]`.
    - Undo/Redo.
    - `.im-share[aria-label="Share to another app"]`.
    - "New editor".
    - AI Denoise.
    - Export.
    - **"Done"**.
  - The photo.
  - A sheet (at most 45% of the screen height).
  - The dock along the bottom.
- **Dock order:** Looks, Light, Colour, Detail, **Local** (retouch), Crop, Edits, Auto. Export and Areas aren't in the
  dock: Export is in the top bar, and Areas only exist in the new editor.
- **Quick sheets** (Light/Colour/Detail/Local):
  - A scrolling chip row `.mt-chips`:
    - Colour starts with "Pick WB".
    - The row ends with "Reset all" and **"More"** (`.mt-act.more`).
  - Under the chips: a name/value row with `[aria-label="Reset <Label>"]`, then a 52 px ruler.
  - Tap a chip twice within 400 ms to reset it.
  - "More" opens the full desktop-style panel; "‹ Quick" (`[aria-label="Back to the quick controls"]`) returns.
- **Swipes on the photo** (touch) change the value and the setting, as in §15. They work only on quick sheets, not
  under "More".
- **Close a sheet:** tap its dock tool again, or press `[aria-label="Close"]`. There is no swipe-down.

## 9. Adjustments and ranges

The default range is −100…100, step 1, reset 0, unless the table says otherwise.

| Group | Setting (label) | Range / reset |
|---|---|---|
| Light | Exposure | −4…4, step 0.05 |
| | Contrast, Highlights, Shadows, Whites, Blacks | ±100 |
| Colour | Temp, Tint, Vibrance, Saturation | ±100 |
| | Pick white balance | button `.wb-pick` or key W, then click a white or grey spot |
| | Mixer (desktop accordion "Mixer"; was "Colour mixer") | tabs Hue / Saturation / Luminance; one slider per band: Red, Orange, Yellow, Green, Aqua, Blue, Purple, Magenta |
| | Grade (desktop accordion "Grade"; was "Colour grade") | per Shadows/Midtones/Highlights/Global: Hue 0…360 (reset 30), Amount 0…100 and Lum ±100 (recipe `grade.<range>.lum`, `grade.global`); then Balance ±100. The classic phone editor shows only the three ranges' Hue and Amount (its accordions are still "Colour mixer" / "Colour grade") |
| Detail | Sharpen 0…100 (Masking 0…100 appears while Sharpen > 0), Texture, Clarity, Dehaze | |
| | Noise 0…100, Colour noise 0…100 | reset is the photo's default (RAW colour noise: 25) |
| Effects | Glow, Halation, Fringe | 0…100 |
| | Vignette | ±100; while it's not 0: Midpoint 0…100 (reset 50), Vignette feather 0…100 (reset 50) |
| | Grain | Amount 0…100 (0 removes it); while it's above 0: Size 0…100 (reset 50), Roughness 0…100 (reset 50). Same look at any export size |
| | Tonal focus | Off / Shadows / Midtones / Highlights, then "Darken the rest" (reset 60) and "Desaturate the rest" (reset 80) |
| | Flare | Amount 0…100; while above 0: Size 0…100 (reset 50) and a source dot to drag on the photo (phone and desktop) |

- **Where these sit:**
  - Desktop: Adjust is one sheet; Detail and Effects are separate tabs of its strip (as on the phone).
  - New phone editor: Detail and Effects are separate Adjust tabs. Tonal focus there is a 4-choice setting (chips on the
    Effects card), with "Focus darken" and "Focus grey" on the strip while it is on. The vignette's feather is named "Vignette feather" everywhere.
- **Eye buttons** `[aria-label="Show what this affects"]` overlay the affected region.

**Setting values on desktop**
- **Sliders view:**
  - Each row is `label.ep-slider` with a native `input[type=range][aria-label=<Label>]`.
  - Set it with `locator.fill('25')`, or with arrow keys while focused.
  - Double-click the row to reset.
- **Dial view (the default):**
  - Chips: `button.dl-chip[role=tab]`. Double-click a chip to reset it.
  - The ruler is `div.dl-ruler[role=slider][aria-label=<Label>]`. Focus it, then:
    - Arrow keys: ± step. Shift: ×10.
    - Home or `0`: reset.
    - Example: Exposure +1.00 is Home, then ArrowRight ×20, or Shift+ArrowRight ×2.
  - Dragging left raises the value; the full range is 4 ruler widths. The wheel works too.
  - For scripting, switching to **Sliders** with `[aria-label="Control style"] >> text=Sliders` is simpler.

## 10. Looks, crop, retouch, areas

### Looks (`LooksPanel.tsx`)
- **Cards:** `button.lk-card` with the name in `.lk-name`, e.g. `.lk-card:has(.lk-name:text-is("Candlelight"))`.
  - Click a card to apply it. Click the applied card again to remove it.
  - Hovering previews it, with "Previewing: X" on the photo.
- **Desktop controls:**
  - Group jumps `nav.lk-jump[aria-label="Look groups"]`.
  - "Strength" 0…100 (reset 100) and "Look vignette": shown only while a look is on.
  - "Colour pop" (reset 50).
- **Phone controls:**
  - Classic phone editor: pills `.lk-pill.knob` Strength / Vignette / Pop: tap one to show its slider.
  - New phone editor: the sheet (title "Looks") has no knobs (`browse`): only the group jump pills `.lk-pill.jump` and the grids; Strength, Pop and Vignette are in the LOOK level (§7).
  - Group jump pills `.lk-pill.jump`.
- **AI section, "Suggested for this photo":**
  - "Suggest"/"More" `.lk-suggest`.
  - Style input `[aria-label="Look style"]` + "Design".
- **My looks:**
  - "Save current" → choose "Everything" or "Look only", the "Include local edits" checkbox, and a name
    `[aria-label="Preset name"]`, then Save.
  - Delete a saved look with `[aria-label="Delete <name>"]`.

### Crop (`Crop.tsx`)
- **Desktop panel:** (content padded 14px each side so slider values fit; no horizontal scroll)
  - Aspect chips `button.cr-asp` (each with its ratio frame `i.ar`, dashed for Free; `aria-pressed`): Free, Original, 1:1, 4:5, 5:4, 2:3, 3:2, 9:16, 16:9.
  - "Straighten" −45…45° (step 0.1). Every Crop slider shows its ParamIcon (straighten, pv, ph, prot, pasp, psc, ldist, lvig, lcaR, lcaB); "Constrain crop" has the `constrain` icon.
  - "⟲ Left", "⟳ Right", "⇋ Flip H", "⇵ Flip V".
  - **Perspective** `.cr-persp`: sliders Vertical, Horizontal (−100…100), Rotate (−45…45°, step 0.1), Aspect
    (−100…100), Scale (50…150 %, double-click resets to 100). Below them `button.tb` "Constrain crop"
    (`aria-pressed`, on by default: the crop is refitted inside the warped photo after each change, and at once when you
    turn it back on) and "Reset"
    (enabled once any value is set). Holding a perspective slider shows a fine grid `.cr-grid` over the frame.
  - **Lens** `.cr-persp[data-lens]` (below Perspective, same grid while a slider is held): sliders Distortion,
    Corners (was "Vignetting"), Red/Cyan fringe, Blue/Yellow fringe (each −100…100, double-click resets to 0) and `button.tb` "Reset".
    Positive Distortion corrects barrel (the frame crops in); negative corrects pincushion and the crop is refitted.
- **Phone panel (new editor):** the Crop group uses the same setting strip, corner dial / arc slider and photo swipes as Light etc.
  - Crop is a **level of the stack** (see §7): the card holds `CropRow` and the links **Perspective** / **Lens**, which are deeper levels (the old Crop | Perspective | Lens switch in the top bar is gone). Straighten is on the strip / dial in CROP; Vertical, Horizontal, Aspect, Rotate, Scale in PERSPECTIVE (strip order: Vertical, Horizontal, Rotate, Aspect, Scale); Distortion, Corners, Red/Cyan fringe, Blue/Yellow fringe in LENS. "Constrain crop" is the switch on the PERSPECTIVE card.
  - Param keys: `straighten`, `pv ph prot pasp psc`, `ldist lvig lcaR lcaB` (defined by `cropParams()` in Crop.tsx as ordinary DialParams).
    Tapping the chosen chip again resets it. Swipe sideways on the photo = value, up/down = setting, fine mode and ticks as elsewhere.
    The alignment grid `.cr-grid.on` shows while a Perspective value is dragged.
  - `CropRow` (on the CROP card): `[aria-label="Rotate left"|"Rotate right"|"Flip left to right"|"Flip top to bottom"]` then aspect chips `.cr-asp`, one scrolling row.
  - **Gestures on the photo:** a drag that starts on a crop handle `.cr-h` resizes at once. A sideways/vertical swipe anywhere else (shade or
    inside the frame) changes the value / setting. To move the frame, press and hold still on it for 0.3 s (a buzz, the frame gets `.held`), then drag.
  - Classic phone editor keeps the compact `CropPanel` (tabs + slider).
- **Recipe:** `geometry.persp = {v, h, rot, asp, sc}` (absent = none) and `geometry.constrain === false` when off.
  `lens = {dist, vig, caR, caB}` (each −100…100, absent = none). Edits panel: a "Lens" group with one removable row per set value.
- **On the photo:**
  - Drag `.cr-frame` to move it.
  - Drag a handle `.cr-h.cr-{nw,n,ne,e,se,s,sw,w}` to resize. Hold Shift to keep the aspect; a locked aspect always
    holds.

### Retouch (spot fix, dodge, burn)
- **Opening it:**
  - Desktop: rail "Retouch" (Alt+4). The tool hints are behind the sheet header's ⓘ, and the empty list shows no caption.
  - New phone editor: Edit › Retouch (a level of the stack). This is the whole photo only (Areas is its own level).
  - Classic phone editor: dock "Local".
- **Tools:**
  - Desktop: `.rt-tools button.tb` "Spot fix", "Dodge", "Burn", each with its ParamIcon (rtSpot, rtDodge, rtBurn) in its colour.
  - Phone: `button.mt-tool` in a row above the slider.
  - A tool's button is disabled once it hits its limit.
- **Spot fix:**
  - With the tool on, **tap or click a blemish once**. It snaps and creates a heal spot, and the tool turns off.
  - Handles: drag the ring to move; the dashed `ellipse.source` sets the patch source (Heal only); the `.size` handle
    resizes; the `.stretch` handle makes an oval and rotates it.
  - A handle moves only after 8 px of travel; shorter presses just select. On touch, the dragged point lifts 56 px
    above the finger.
  - Two fingers while holding a spot: pinch to resize, twist to rotate.
  - Selected spot:
    - Mode `[aria-label="Spot fix mode"]`: "Heal" or "Smooth fill".
    - "Size", "Stretch", "Angle".
    - "Find a better source" (phone: "Find source").
- **Dodge / Burn:**
  - Drag on the photo to paint. Lifting commits the stroke.
  - Brush settings:
    - "Brush size": 0.5…15 % of the long edge, reset 3.
    - "Strength": 5…100, reset 30.
    - "Softness": 0…100, reset 60.
  - **There is no wheel or key for brush size.** The wheel always zooms. On a phone, use the "Brush size" strip pill
    with the slider.
  - Show the strokes:
    - Desktop: key M, or the checkbox "Show dodge & burn marks".
    - Phone: `[aria-label="Show the dodge and burn strokes"]`.
- **Items:**
  - Desktop list: `.rt-item` "Heal N" / "Fill N" / "Dodge N" / "Burn N", each with `[aria-label="Show or hide"]` and
    `[aria-label="Remove"]`.
  - Phone: chips `.mt-item`, plus actions "Heal", "Smooth fill", "Find source", "Hide", "Delete", and
    `[aria-label="Back to the tools"]`.
- **Deselect:** tap empty photo with no tool on.

### Areas (local adjustments and masks)
- **Opening it:**
  - Desktop: rail "Areas" (Alt+3).
  - New phone editor: Edit › **Areas** pushes the AREAS level (see the stack table in §7): a chip per area, + New area, Layers ▤. A tap on a chip opens AREA n; a long press goes to its MASK; "+ New area" opens NEW AREA, whose tool tiles go straight into MASK. The desktop Areas panel (`.ar`) now follows the same flow and parts: top bar `.ar-bar` with `button[aria-label="Back to the areas"]` (only with an area selected) and `button.ma-layers` **Layers** (`[aria-label="Layers: every area and its pieces"]`, `aria-expanded`; opens the phone's `LayersList` inline under the bar as `.ar-layers`, a second tap closes it; it closes itself when the area or mask changes). With no area selected the panel is the list (`AreaPicker`: `.ap-row`s with thumbnails, New area, Combine areas…). Selecting an area (a row, the photo, or **Done** in its mask) shows that area at the top of the panel instead of the list: its name `p.ar-name`, `AreaSecondary` (`button[aria-label="Edit mask"]`, `[aria-label="Look for this area"]` toggles the `AreaLooks` thumbnails inline, `button.ma-more` ⋯ toggles `AreaActsCard` inline: Inside | Outside chips, Hide / Unhide, Show, Rename, Duplicate, Delete as on the phone), then the accordion groups **Light, Colour, Detail** (the old empty "Shape" group and the loose text-button row Edit mask / Edges / Outside / Hide / Delete / Duplicate are gone; "Edges" on a mask-less radial no longer has a button, "Edit mask" converts it).
  - The classic phone editor has no Areas.
- **Area list:** `.ap-row`, each with:
  - `[aria-label="Edit <name>"]`.
  - `[aria-label="More for <name>"]` → Edit mask, Outside (`aria-pressed`), Rename (`input[aria-label="Area name"]`), Duplicate, Delete.
  - `[aria-label="Hide <name>"|"Show <name>"]`.
  - `button.ap-new` "New area".
  - `button.ap-combine` "Combine areas…" (two or more areas; desktop Areas panel too): rows become
    `[role=checkbox][aria-label="Combine <name>"]` with their pick order in `.ap-check`; the area picked at the time is
    ticked first. The first ticked keeps its adjustments, name, look and Feather; the others give only their masks
    ("mask only"). `button.ap-go` "Combine N" (needs 2) merges them into one "Combined" area, one undo step; "Cancel"
    leaves. Each area goes in as a part of the new mask, exactly as it was (a plain radial as its circle, an Outside
    area still outside, its own taps and brushing). "Edit mask" on it adds taps, brushing (Erase cuts every part), a
    radial, a gradient or subject parts on top; the parts' own radials and gradients have no handles any more, unless a part is only one radial or gradient (a plain radial that was combined, or one made by adding another): that one is listed and edited as "Radial N" / "Gradient N" (see "More than one radial or gradient" below). A part
    joins by Add unless set otherwise (see "Combine modes" below).
- **New area** (phone: the NEW AREA level of the stack; desktop: `button.ap-new` in the list, then the same `NewAreaCard`, with a `button.ap-back` "Areas" above it): a 3 x 3 grid `.na-grid` of `button.ap-tile[aria-label=<name>]` (coloured icon bubble + short name; the tile's description is its hover `title`, there is no caption line and no Start button):
  Tap, Object, Parts, Sky, Smart brush, Brush, Radial, Gradient, Range. **One click** makes the area and opens MASK on that tool (desktop too; Cancel removes a new area).
  - **Tap**, **Smart brush**, **Brush**: mask mode with that tool (Smart brush = Brush with Smart on).
  - **Radial**: a radial mask in the centre with MASK open on Radial (Match colour and Stop at edges on, as on the phone). **Gradient**: a fade across the middle with MASK open on Gradient.
  - **Parts**: makes an empty area ("Subject N") and opens the Parts tool (see below). Cancel removes the area.
  - **Object**: mask mode with the Object tool (see "Select object" below).
  - **Sky**: a classical sky selection from the photo itself (no model); opens MASK on Parts with Sky lit.
  - **Range**: makes the area ("Range N") with a luminance range and opens the Range controls, whose Luminance / Colour
    tabs pick the kind (Colour: tap the photo to pick the colour). Cancel removes the area.
  - **Select object**: the Object tool (its own button in the tool row, not a mode of Tap). The SlimSAM model (14 MB, Apache-2.0, from Hugging Face, SHA-checked) loads by
    itself on first use, with **no consent prompt**; the hint pill shows "Getting the object model… N%" meanwhile
    (AI Denoise keeps its own prompt). The context line has the one switch `.mt-seg.pm[aria-label="The next piece"]` "+ Add" | "− Take away". A tap = inside point shown as a green + marker
    (`.ob-pt.in`), with Take away on an Object piece that adds (or Alt/Shift-click) = a red − marker that leaves that bit out (`.ob-pt.out`); both white-bordered. A box shows only
    while it is being dragged (drag = box). A `.mh-think` pill "Finding its outline…" shows while the model runs. The hint
    coaches: "Tap the thing you want", "Got it. Tap a missed bit to add it", "Too much? Switch to − Take away and tap it". The mask
    shows in the chosen overlay colour when the model's answer is in: the model runs on the device (SlimSAM), so expect about 1 to 5 s on a phone (a fraction of a second on a fast desktop), not 0.2 s. Until then the tapped point pulses a ring and the hint pill's `.mh-think` reads "Finding its outline…". Kind name "Object".
    An object area opened where the model isn't downloaded fetches it the same way (a one-line status under the tools).
- **Desktop mask card** (`section.ar-mask`, red like the phone's MASK card): header `.mf-head` "MASK" (red dot, `--c` = the MASK hue), the layers pill `.mtop`, the hint pill `.mh.inline` (with its own ⓘ), `ToolRow noLabel` (no "Add a piece with"), `.ar-modes` = + Add | − Take away, Colour / Edges for Brush and Smart, and for **Radial** the phone's options right after them (`button[aria-label="Match colour"]`, the swatch `[aria-label^="Match colour swatch"]`, `button[aria-label="Stop at edges"]`; the strip value **Match** shows as the `Match` slider under the tools while Match colour is on), the per-piece `MaskCombine`, the tool's sliders, then `.ar-mask-b` (sticky at the bottom of the panel): Cancel, Undo, Redo, **Done**. Done lands on that area selected with its adjustments at the top of the panel (to the list if the new area got no piece). The panel never scrolls sideways (`.ar` scrollWidth = clientWidth at 1280 and 1440 wide).
- **Mask overlay colour** (phone and desktop): the small dot `.mtop-dot` (`[aria-label^="Mask colour"]`) inside the layers summary pill on the photo
  cycles on a tap, and for about 1 s the pill reads "<name> · Green" (no toast); the ⓘ legend sheet also lists the four as radio chips
  (`.mlegend-col .mf-chip`, first in the sheet). Colours: Red, Green, Blue, B&W (the mask as white on black, photo hidden). Remembered in localStorage `shotlab.edit.maskColour`
  (0 to 3). Drawn by the final pass (uShow.z, show mode 11); there is no CPU twin for the overlay.
- **Mask mode** (one area's mask; every way of adding to it, and Erase to take out):
  - Opening it: a new "Select by tap" / "Smart brush" area starts in it; for any existing area (a radial, gradient or
    subject too) use "Edit mask" (the area's ⋯ menu in the list, or `button[aria-label="Edit mask"]` under the area's name in the desktop panel). A
    plain radial becomes a mask holding that radial; Cancel, or undoing back past it, makes it a plain radial again.
  - **Layers summary** `.mtop` (phone: the top of the photo; a status readout, not a tool): one pill
    `button.mtop-name` `[aria-label="<name>: N layers, open the layers list"]` ("no layers yet" before the first piece), reading
    "● Object 1 · 4 layers" (overlay colour dot, area name, count) followed by one small coloured badge per layer in `.mtop-ops b`
    (+ green, − red, ∩ blue; a hidden layer's badge is dimmed). No tool icons or names. A tap opens the Layers sheet (full list
    with eye / op / delete). When a piece is added the pill pulses (`.mtop-name.pulse`, about 2 s) and the hint line names it for 1.5 s.
    An Object piece is not counted (and has no toast) until the model's mask has arrived: meanwhile a white ring `.ob-pt.wait .ob-ring`
    pulses on the tapped point and the `.mh-think` pill reads "Finding its outline…".
    Desktop (`.ar-mask .mtop`; Layers is the **Layers** button in the panel's top bar): the name pill (not a button) and the old sideways row
    `.mtop-chips[role=list][aria-label="Pieces of this area"]` with one `button.mpc[role=listitem]` per piece (op badge `.op`, icon, short name,
    `[aria-label="<Piece>: adds|takes away|only where both"]`, `.mpc.new` for about 2 s); a tap opens that piece's tool. Order of pieces: Parts,
    Object, Gradient, Radial, Tap, Brush, Erase, Sky, Brightness, Colour, not the order made.
    - The area's whole combined mask (all visible pieces) stays in the overlay colour whichever tool is lit.
    - **No toast** when a piece is added (it hid the photo). The pill pulses (`.mtop-name.pulse`) and for about 1.5 s the hint line reads
      `+ Added Hair` (the piece's name), `− Took out Tap`, `− Took a bit out` (Erase strokes), `∩ Kept only Colour`, then returns to the tool hint. Not shown
      for more taps or strokes in a piece that exists, or when Undo / Redo brings one back.
  - **Hint pill** `.mh.row` (phone: no longer on the photo; it sits in the context row `.imb-rt-sub`, to the right of the + Add | − Take away
    switch, at the end of the row. Its text may wrap to two lines; the ⓘ always stays. When Hand has a marker selected the row
    holds one more button, so the pill wraps onto its own line under the switch row at 360 px. Desktop: `.mh.inline` above the tools): tool icon + "<b>Tool</b> what it does" on
    one line (ellipsis if long), changing with the tool (Brush or Smart with Take away on reads "Erase"), then
    `button.mh-i` ⓘ (`[aria-label="What the marks mean"]` is the button's label) which opens an `ImDrawer` `[role=dialog][aria-label="Marking an area"]` (its title is "Marking an area"; there is no element labelled "What the marks mean" in the sheet) (tool, + add / − take away /
    ∩ only where both, Sensitivity, Feather). The old tooltip-style help and `title` hints are gone.
    - The legend has a line for Radial and Gradient: "tap (Radial) or drag (Gradient) on empty photo for another one, drag handles to shape it". The Radial hint reads "tap empty photo for a new circle, drag handles to shape it", Gradient "drag on empty photo for a new fade, drag handles to shape it".
    - The legend has one line per tool, starting with **Hand** (moves the photo, grab a marker to move, flip or delete it; never adds).
    - Closing the ⓘ legend and the Layers sheets (both `ImDrawer`s): tap the scrim above the sheet (e.g. `{x:20,y:40}` on a phone) or the
      drag handle.
  - **Tool row** `.mtools-w` (phones: inside the MASK card, no label; desktop: the label `p.mt-addlab` "Add a piece with") over `.mtools` (one row, scrolls sideways on a narrow screen;
    desktop: a 4 x 2 grid), `button.mt-tool.mt-stack` icon over label, by `aria-label`: "Hand: move the photo or grab a marker" (first; hand icon, neutral grey), "Object", "Tap", "Brush", "Smart", "Radial",
    "Gradient", "Parts", "Range". Object is its own tool (pink cube). There is no Erase button: Erase is Brush / Smart with
    Take away on. A sparkle marks the tools that follow the photo (Tap, Smart). Smart = Brush with Smart on (`aria-pressed` follows it).
    - **Hand** (`button[aria-label^="Hand"]`, `adding === 'mhand'`) never adds to the mask. One finger on the empty photo **pans it** (like two
      fingers: the same over-pan and spring-back, and the chrome ghosts `.ed.im-ghost` while it drags); pinch zoom and double-tap still work.
      A finger that starts on a marker of the current area grabs and selects it: tap seeds (`.rt-taps .tp`), object points (`.ob-pt`, selected
      one `.ob-pt.sel`), smart-stroke sparkles (`.sk`, select only), the radial's handles (`.rt-radial.picked`) and the gradient's handles
      (`.rt-grad.picked`). Seeds, object points, radial and gradient handles move by dragging. A quick tap on empty photo lets go
      (deselects). The hint reads "Hand drag to move the photo, or grab a marker", and with a pick e.g. "Hand Tap point 2 of Tap layer".
      The context row then has `.mt-seg.pm[aria-label="The selected marker"]` (+ Add | − Take away: flips an object point, a smart stroke, or
      the marker's piece; disabled for the first piece, which always adds, and with no pick) and `button[aria-label="Delete the selected marker"]`
      (trash icon). Mouse on desktop: dragging empty photo pans.
    - In Tap, Object, Brush and Smart (and the other tools) the existing markers are not touchable: a touch on the photo, even right on a seed, always
      adds. Only the Radial / Gradient tools keep their own handles live. (The old drag, tap-to-pick and long-press-to-delete of tap dots is Hand now.)
    - Radial, Gradient, Parts and Range are disabled until the area exists (the first tap, stroke or Object tap makes it).
    - **Adding another radial from a script** (checked at 360 x 740 with real CDP touches: three taps gave "Radial 1 · 4 layers" and Layers listed Radial 1 to 4, no Tap pieces): Areas › New area › `button.ap-tile[aria-label="Radial"]` (one tap), check `.mtools button[aria-pressed=true]` is **Radial** (if it says Tap, press `button.mt-tool[aria-label="Radial"]` first; the tool row scrolls sideways), then tap a point **inside the photo rectangle** that is not on a handle, the left tool buttons, the top bar, or the dial / "Radial size" readout at the bottom right of the photo. A portrait photo is letterboxed (about x 44 to 316 at 360 wide): taps in the black side bars, under the photo or on the dial add nothing. Wait ~500 ms between taps. Each tap reads `+ Added Radial N` in the hint pill and the `button.mtop-name` pill count goes up ("Radial 1 · 3 layers" = three radials). Tap pieces only come from the **Tap** tool.
    - **More than one radial or gradient** (mask mode): with **Radial** lit, a tap on empty photo (or on a circle's body without dragging) adds a NEW
      circle there (size 20%, feather 60), which becomes the picked one (its handles and "Radial size" / "Radial feather" sliders); drag any circle's
      handles to shape it. With **Gradient** lit, a drag that starts on empty photo lays a new gradient (a tap gives a default length); drag a gradient's
      handles to move it. The first radial / gradient is the recipe's `mask.rad` / `mask.grad`; later ones are parts
      (`mask.parts[n] = { rad }` or `{ grad }`, each with its own `op` / `off`), and a legacy `rad` moves into the parts when a second piece is added
      (its op and hide go with it). Old recipes with one radial / gradient are unchanged. Each is its own layer: "Radial 1", "Radial 2" … and
      "Gradient 1" … (numbered once there are two or more), counted by the layers pill, with its own eye / + − ∩ / delete in the Layers sheet and its own
      the hint line flashes `+ Added Radial 2` (a piece takes the + Add | − Take away switch's op). Tapping a layer row (or a chip) lights the tool and picks that
      circle or gradient. Hand grabs, moves, flips (+/−) and deletes any of them (`[aria-label="Delete the selected marker"]`). At most 8 parts per area.
    - One **context line** under the tools (`.imb-rt-sub`): the switch `.mt-seg.pm[role=group][aria-label="The next piece"]` with
      `button.mt-mode` "+ Add" and "− Take away" (`aria-pressed`; Take away is disabled until the area exists). It decides the op
      of the next piece, tap or stroke: with − on, Brush / Smart strokes are Erase strokes, a new Tap, Object, Radial, Gradient,
      Parts, Sky or Range piece is made subtracting (a tap or stroke in a piece that already exists joins it as before), and an Object
      tap in an Object piece that adds marks what to leave out. Tap is one piece, so a Tap piece that adds can't take away (a toast says
      so: use Brush, or set the Tap piece to − in Layers). Smart: "Colour" and "Edges" chips; Parts: `[aria-label="Back to the mask
      tools"]` "Tools" first. The Colour | Object switch, the "+ Add | − Leave out" switch and the "N pieces" button are gone.
  - **Layers sheet** (`ImDrawer` titled "Layers", replaces the "Pieces of this area" sheet; the legend's tap-to-close rules apply):
    opened by `button.mtop-name`, or from the Edits drawer's `button.imd-link` `[aria-label="Layers: every area and its pieces"]`.
    Body `.lyr`: one `section.lyr-a[aria-label="Layers of <area>"]` per area (the selected one `.cur`, a hidden one `.off`):
    - Header `.lyr-h`: `button.lyr-main` `[aria-label="Select <area>"]` (`aria-pressed`; overlay colour dot, name, one-line summary such
      as "Exposure +0.4 · Temp +12" or "No adjustments yet") which selects the area and closes the sheet (and ends mask mode),
      eye `[aria-label="Hide <area>"|"Show <area>"]` (hides the whole area's effect), `[aria-label="More for <area>"]` (⋯) →
      Rename (`input[aria-label="Area name"]`), Duplicate, Delete.
    - Under it one `.lyr-p` per piece: `button.lyr-main` `[aria-label="Edit <Piece> in <area>"]` (swatch with a small op badge, name,
      subtitle such as "2 taps") which opens that piece's tool on that area's mask; eye `[aria-label="Hide <Piece> in <area>"|"Show ..."]`
      (`aria-pressed`; hidden pieces are skipped in the mask, the overlay and the export, and kept in the recipe); the segmented
      `[role=radiogroup][aria-label="<area>, <Piece>: how it combines"]` with `[role=radio][aria-label="<Piece> in <area>: add|subtract|intersect"]`
      (+, −, ∩; disabled on the first piece, which always adds, and on Erase, which always takes away); delete
      `[aria-label="Delete <Piece> from <area>"]`.
    - `button.ap-new` "New area" opens NEW AREA (phones: closes the sheet and pushes the level).
    - Recipe: a hidden component is listed in `mask.hide` (`"seg"|"obj"|...|"erase"`), a hidden part of a combined area has `off: true`;
      both optional and sanitized. If the first piece is hidden, a later subtracting or intersecting piece is skipped until one that adds.
  - Bar:
    - Phone: the MaskBar `.imb-maskbar`, at the bottom of the MASK card:"Cancel",
      `[aria-label="Undo the last mask step"]`, `[aria-label="Redo the mask step"]`, **"Done"**.
    - Desktop: Cancel / Undo / Redo / Done buttons.
    - Every change to the mask is one undo step (a handle drag counts once, when let go). Feather isn't a mask step.
  - Tap select:
    - Each tap adds a seed; the first tap creates the area.
    - A tap beside red that's already in the mask (brushed, a subject part, a radial, earlier taps) fills up to it and
      stops there; the seam between them closes. A tap on existing red fills out as before.
    - Each new seed is picked ("Sensitivity" is its own). To move, pick or delete a seed use the **Hand** tool (a touch with Tap on a seed adds a
      new one). A picked seed turns white.
    - Settings: "Sensitivity" and "Feather".
  - Brush / Erase: drag to paint. Settings, in this order: "Brush size", "Sensitivity" (Smart only), "Feather",
    "Softness". A smart stroke (Brush or Erase) gets a sparkle `.rt-strokes .sk` where it began (white for erase);
    pick it with Hand (its path shows dashed) and set its own Sensitivity. A smart Erase takes out only what's
    like where it starts and / or inside its edges.
  - **Sensitivity is per tap and per smart stroke.** Each new tap or smart stroke takes the strip's current value and
    is picked as soon as it's made, so moving the slider adjusts it straight away; pick an older one to change it. A
    slider drag is one undo step. Higher stops more easily at edges; lower it to fill a gap.
  - Radial: the tool adds a radial in the middle if the mask has none. Tap the photo to move it there; its handles
    (centre pin, `inner` feather, `stretch`, `edge` size) work as a radial area's. Settings: "Radial size", "Radial
    feather", then the mask's.
  - Gradient: drag across the photo (it may start just off the photo): full where you start, none where you let go. A
    new drag replaces the mask's gradient; `g0`, `gmid`, `g1` reshape it.
  - **Parts** (`button.mt-tool` "Parts"): the tool row becomes `.mparts[aria-label="Parts to include"]`, round icon buttons
    `button.part` (`aria-pressed`, and `aria-label` = the part name, e.g. `button[aria-label="Hair"]`; a colour each: Person amber, Face peach, Hair purple, Skin tan, Body skin, Clothes blue,
    Background teal, Sky light blue, "Object…" pink, which opens the Object tool). A selected part fills with its colour. The
    people parts are disabled until the on-device model is ready; Sky is always enabled (found from the photo's colours). A
    button adds its parts, or takes them out when they're all in. The context line has `[aria-label="Back to the mask tools"]`
    "Tools" and the + Add | − Take away switch. The photo shows the normal overlay colour (parts are not tinted separately).
  - **Combine modes** (every piece of the mask has one: Subject, Gradient, each Part of a combined area, Radial, Tap,
    Brush, Sky, Luminance, Colour; the first piece always adds):
    - Desktop: `.ar-comb` (two or more pieces) has one `[role=radiogroup][aria-label="<Piece>: how it combines"]` per
      piece, `[role=radio]` "Add" / "Subtract" / "Intersect" (`aria-checked`; disabled on the first piece).
    - Phone: the Layers sheet above (its segmented control per piece), not a chip row. Nothing is added to the tool row.
    - The first piece's − is disabled ("the first piece always adds"), and further taps join the same Tap piece, so subtracting
      needs a second piece (e.g. a Brush stroke, then set that piece to −).
    - Add = union; Subtract takes the piece out of what's there so far; Intersect keeps only the overlap. Pieces are
      applied in this order: Parts (subject), Gradient, Parts, Radial, Taps, Brush, Sky, Luminance, Colour. A subtracting or
      intersecting Tap group floods over the photo on its own (nothing already in the mask stops it). Erase strokes
      still cut as before (an erase on a Brush that subtracts or intersects does nothing).
  - **Range** (the "Range" tool, disabled until the area exists): replaces the
    tool row on phone, a `.ar-range` row on desktop, with `Luminance` and `Colour` tabs (`aria-pressed`), a "Remove"
    button (`[aria-label="Remove the luminance|colour range"]`) and the strip's sliders:
    - Luminance: "From", "To", "Smooth" (0 to 100 of the photo's brightness, a gamma-like scale).
    - Colour: tap the photo to pick the colour (the eyedropper; the tab shows a swatch), then "Range" and "Smooth".
    - A range defaults to Intersect when the mask has other pieces, Add when it is alone; its combine chip changes
      that. Phone: `[aria-label="Back to the mask tools"]` "Tools" returns.
  - "Feather" softens the whole mask's edge (0 crisp, 100 about 3% of the long edge), any time after the fact.
  - Photo swipes are off in mask mode.
- **A selected area:**
  - Its own Light/Colour/Detail sliders, plus "Whites", "Blacks", "Vibrance", "Sharpen", "Texture", "Dehaze".
  - Shape sliders: Size, Feather, Stretch, Angle (a masked area: Sensitivity, Feather; this Sensitivity sets every tap
    and smart stroke of the area at once, dropping their own).
  - Actions `button.mt-act`: "Edit mask" (every kind), "Edges" (plain radials), "Outside", "Hide"/"Show", "Delete",
    "Duplicate".
  - In area mode, Looks opens the "Area look" drawer: "No look" `.al-none`, cards `.al-card`, and a strength slider.
  - The other areas show only as their small dot `.rt-pick` (tap one to switch to it), never their rings or handles.
    With no area picked, radials show their rings.
- **Handles on the photo:**
  - Radial (each radial of a mask has its own set: `.rt-radial`, the picked one `.rt-radial.picked`, each gradient `.rt-grad`): the centre pin moves it, `inner` sets feather, `stretch` sets the oval and angle, `edge` sets size. On a phone each is a
    small coloured `.hd.rh` handle with a tiny icon (Move orange, Feather purple, Stretch & turn blue, Size yellow) with a generous
    invisible touch target; while touched it springs up to about 52 px (`.big`) with its name above the thumb, then back
    (no animation under prefers-reduced-motion). Desktop keeps the plain round handles.
  - Gradient: `g0`, `gmid`, `g1`.
  - A masked area's radials and gradients (all of them) show while it's picked and no tool is on (or their own tool, or Hand), but with **several, only the active one** (the picked one, else the last) has its ring and all handles. The others are just a small centre dot (`.rt-pickrad`, 44 px hit area; a gradient keeps only its centre-line handle, class `.rt-grad.dim`): a tap on a dot makes that one active (it does not add a radial), a drag moves it. Hand can grab any marker.
  - Two fingers while holding a radial: pinch to resize, twist to rotate.

## 11. AI assistant and AI denoise

### Assistant (`components/edit/Assistant.tsx`)
- **Where it is:**
  - Desktop: a bar under the photo. Key A focuses it.
  - New phone editor: Edit › Auto (▤) opens a drawer.
  - Classic phone editor: dock "Auto".
- **Controls:**
  - Text box `input[aria-label="Ask AI"]`. Enter sends.
  - `button.ab-send[aria-label="Send"]`.
  - "Point" `button.ab-point`: click the photo to drop up to 9 pins, each with a note
    `[aria-label="Comment for pin N"]`. Esc stops pointing.
  - "Auto edit" `.ab-btn.great` (desktop).
  - `[aria-label="Conversation"]`: history. Each turn `.ab-turn` has "Undo", which also undoes later turns.
  - `[aria-label="AI settings"]`.
- **Suggestions** (popover on desktop, inline on phones):
  - "Auto edit" and "Quick fix" work without AI.
  - "Suggest for this photo".
  - Chips: picked chips combine into one request.
- **Describe it** (object areas from words; `lab/assist/object.ts`):
  - Ask for a thing by name: "select the red chair", "brighten the man's face" (with a pin, or a request that starts with
    select / mask / isolate / cut out and no pin). The model returns a box plus 1-3 positive and 0-3 negative points
    (0..1 of the whole uncropped photo, the same coordinates as pins and taps). Boxes under 2% or over 98% of the photo,
    or with no positive point, are dropped.
  - With the Object model on the device the area is `mask.obj` (box + points) and its mask shows for 5 seconds with the
    area selected, so it can be fixed with taps. Without it the area uses plain taps on the positive points, and a
    the object model is fetched automatically (a one-line status under the reply, no consent card).
  - Nothing usable: the reply says "Couldn't find 'the thing on the left': tap it instead." and no area is made.
- **Keys:**
  - With no key saved, the box is read-only ("Click/Tap to add your AI key"); clicking it opens settings.
  - Settings: `select[aria-label="Provider"]` (anthropic / openai / nous), `input[aria-label="API key"]`, then "Save".
  - Keys live in `localStorage['shotlab.ai.keys']` as `{"anthropic": "...", ...}`, so you can pre-seed them. OpenAI
    also needs the model list that saving through the UI fills in.
  - Calls go straight from the browser to the provider, with a 1024 px preview. The model returns a recipe, not pixels.

### AI Denoise (`components/edit/AiDenoise.tsx`)
- Works on every photo (not video). Two models: **Bayer RAWs** use RawNIND (about 31 MB); **JPEG, PNG, WebP, HEIC and RAWs RawNIND
  can't take (X-Trans, small RAWs, linear DNG)** use NAFNet (SIDD width32, about 117 MB, MIT). A one-line note `.ad-model` under the title
  says which one the open photo uses: "Photo model (NAFNet)" or "RAW model (RawNIND)".
- On first use of a model it asks first ("Downloads the NAFNet model once (117 MB, from ShotLab, MIT)", credit line
  below) and downloads only after the tap (it is big). It runs on WebGPU, else on the CPU, which takes minutes.
- **Modes: Off | Fast | Best** (`.ad-chips[role=group][aria-label="Denoise"] .ad-chip`, `aria-pressed`). **Fast** is a GPU filter in the grade
  (any photo or video, nothing to download, replaces the manual Noise sliders). **Best** is the AI model (photos only).
- **Desktop:**
  - Detail sheet: the same Denoise block as the new phone editor (`.mf-dn-head` + `.ad-chip` Off | Fast | Best always visible; no switch any more). Choosing Best the first time shows the `button.tb.primary` "Download n MB and turn on" right under the chips (also while Fast is on). The model note, "Clear AI cache" and the licence / source line follow the sliders (`.ad-box.ad-extras`). The "Denoise" amount is a slider in the list. The bottom bar's `Denoise` status is unchanged.
  - Progress: `.ad-progress[role=progressbar]` (download, then "Denoising on the GPU… n of N" tiles).
  - "Amount" 1…100 (default 50).
  - Also a "Denoise" chip `button.ab-denoise` at the left of the AI bar.
- **Phone (new editor):** the Detail tab switch and chips (§7) and the top-bar `button.ed-dn`, which glows when the photo is at ISO 3200 or
  higher and opens `.ed-dn-pop[aria-label="AI Denoise"]` when a choice is needed: "Download and turn on", "Try anyway", "Turn off".
- **Zooming with Best on:** the preview is a 2048 px result. Zoomed past that, the visible region is denoised from the full-size
  picture in 384 px blocks (kept per photo): 2-6 blocks take about 0.2-0.6 s on a desktop GPU, so the full-detail canvas
  (`.edit-detail[data-detail="ready"]`) still shows the denoised pixels. A region of more than 16 blocks keeps the preview.

## 12. Undo, versions, presets, copy/paste, export, batch

- **Undo/Redo:**
  - Buttons `[aria-label="Undo"|"Redo"]` (disabled when there's nothing to undo or redo), or Ctrl+Z,
    Ctrl+Shift+Z / Ctrl+Y.
  - Up to 100 steps.
  - One AI or Auto result counts as one step.
  - Switching version clears the history.
- **Versions** (desktop title area; phone ⋯ › Versions ▤):
  - Chips `.vs-chip` (desktop: in the title only with 2+ versions; with one, ⋯ › Versions): click to switch, double-click to rename (`[aria-label="Version name"]`).
  - Delete: `[aria-label="Delete <name>"]`, then confirm `[aria-label="Yes, delete <name>"]`.
  - New: `[aria-label="New version"]`, choose "Copy of this edit" or "Start blank", then "Add".
- **Presets:**
  - Top bar ⋯ › "Save as my look" (desktop; "Save preset" on the classic phone editor) opens `form.ed-save-pop`: `[aria-label="What the preset keeps"]` is
    Everything / Look only; there is an "Include local edits" checkbox and a name `[aria-label="Preset name"]`.
  - Saved presets appear in Looks › My looks.
- **Copy/paste settings:**
  - Ctrl+Shift+C / Ctrl+Shift+V, or the export menu.
  - Copy takes the look, exposure and white balance. Paste keeps the target's retouching, crop and denoise.
- **Export:**
  - `.ed-export-go` saves a JPEG (quality 90) to the source's "Edited" folder, with a toast "Saved X to Edited". If
    the source can't be written to, the browser downloads `<name>_edit.jpg`.
  - The menu (`.ed-export-menu[role=menu]`) has:
    - "Share…" (Web Share API).
    - "Save to device" (browser download, or the desktop app's Save dialog).
    - "Export all versions".
    - "Save look as .cube".
    - "Copy settings", "Paste settings".
    - "Batch apply / export…".
    - "Record actions…".
    - On phones, the classic/new editor switch.
  - Export sheet (desktop: the top bar's ▾ menu › "Export options…" (no rail button), and the classic phone editor's "Export" drawer; the new phone editor uses the EXPORT stack in §7):
    - Under **Quality** `.sg-est[role=img]` (ExportEstimate, "≈ x MB", the curve for the chosen lossy format; PNG / TIFF just the size) and, right under the "HDR (gain map)" checkbox, `.sg-hrw[role=img]` (HeadroomMeter: "SDR only" while unchecked, "+N stops" checked).
    - Preview `img[alt="Export preview"]`.
    - `[aria-label="Export format"]` JPEG / TIFF, and `[aria-label="TIFF bit depth"]` 8/16-bit.
    - `[aria-label="Colour space"]`: JPEG offers sRGB (default) / Display P3 / Adobe RGB / Grayscale; PNG the first three; TIFF
      all of them plus ProPhoto at 16-bit only; WebP and AVIF have no choice. A non-sRGB space always embeds its profile (the
      "Embed sRGB profile" checkbox becomes a note). Grayscale writes one channel.
    - JPEG only: checkbox `input[aria-label="HDR (gain map)"]` (Ultra HDR file). Disabled unless the photo is a RAW with highlight
      headroom and the space isn't Grayscale. `window.__shotlab.lab.render.lastRender.hdr` says whether the last export wrote a map.
    - Under Size: `p[data-export="out-size"]` shows the file's pixel size and megapixels ("4000 × 2667 px · ~11 MP"), from the
      crop and the Resize mode and value (never larger than the original). On the phone it sits in "More options".
    - "Save as…", "Export".
    - Tiled render options.
- **Batch** (in the Export sheet, toggle "Batch" `.bk-toggle`):
  - `[aria-label="Which photos"]`: Selected (photos ticked in the filmstrip), This set (no gap over 5 min),
    Whole session, Picks.
  - `[aria-label="How to apply"]`: Match / Look only.
  - "Apply to N", then "Export N (JPEG)".
  - A progress bar and "Stop".
- **Video:** "Export video (MP4)" (desktop sheet) or the video EXPORT stack (see the Video section below).

### Video (a shot that is one video file; `components/edit/Clip.tsx`, engine in `lab/video/`)

- **Opens** on the frame at t=0, graded live like a photo; scrubbing re-grades the frame. One grade for the whole clip.
  Adjust, Looks, Areas (static masks) and Crop work. **Retouch and Auto are hidden** (the Edit menu says so in one
  line); AI Denoise and HDR are photo-only. Batch / Finish / Size (photo options) are not in the video EXPORT stack.
- **Timeline** `.vt` (44 px, between the photo and the stack; ghosts out during a pinch like other chrome):
  - Play/pause `.vt-play` (aria-label Play / Pause): small preview of the trimmed clip, best effort (may stutter).
  - Bar `.vt-bar` (`role=slider`, `aria-valuetext` = the playhead time): a filmstrip of 8 thumbnails `.vt-film span`
    (filled lazily), the playhead `.vt-head`, dimmed `.vt-dim` outside the trim.
  - **One finger on the bar scrubs**; the photo shows that frame. Touch within 24 px of a trim handle drags that
    handle instead: `.vt-h.in` / `.vt-h.out` (kept at least 0.2 s apart). While dragging, a tip `.vt-tip` shows the
    time (m:ss.t) and the photo shows the frame under the handle.
  - Trim is stored in the recipe as `video.trim` (seconds), written when the finger lifts, so Undo / Redo cover it.
    No trim stored = the whole clip.
  - To script it (CDP touch): `touchStart` on the bar, `touchMove` along x, `touchEnd`; handle x = bar left + 14 px +
    (bar width - 28 px) * time / duration.
- **EXPORT stack, video variant** (`VideoXCard`; opened from the Export split or its hold, same stack as photos):
  - Chips: Format `MP4 · H.264` / `MP4 · HEVC` (HEVC only when the browser can encode it), Size `Original` / `1080p`
    / `720p` (Original is capped to 1080p on phones; the card says so).
  - Quality (1-100) is the VALUE on the strip and dial (swipe the photo); its settings are kept in
    `shotlab.video.export`.
  - Readouts: `W × H · fps · ~size` and `Trim m:ss.t – m:ss.t · n s`; ⓘ explains; `More` opens the usual More level.
  - Buttons: **Export** (saves into Edited, or downloads), **Share**, **Save to device** (download). All render
    first; the result is kept, so after a long render a Share the browser refused can be tapped again.
  - Rendering shows `.vx-prog`: a bar, `Frame done / total · % · about N s left`, and **Cancel**.
  - If the browser can't decode or encode, one line (`info.why`) shows in a `role=alert` hint and Export, Share and
    Save are disabled.

## 13. Record and replay

Recordings capture an editing session and play it back, for app demo videos.

- **Opening it:**
  - New phone editor: ⋯ › View › "Record actions".
  - Elsewhere: export menu › "Record actions…".
  - While recording, the same item reads "Stop recording".
- **Recordings sheet** `.rp-sheet[role=dialog][aria-label="Recordings"]`:
  - "Start recording" `.rp-rec`.
  - Speed `[aria-label="Playback speed"]`: 0.5×–2×.
  - Switches: "Trim pauses", "Show touches", "Countdown".
  - Recordings list:
    - Play: `[aria-label="Play <name>"]`. Works only on the photo the take was recorded on.
    - Rename: click the name.
    - Delete: `.rp-del`, tapped twice.
  - Close with `[aria-label="Close"]`, Esc, or the scrim.
- **While recording:**
  - A red pill at the top centre with `[aria-label="Stop recording"]`.
  - Takes under 300 ms are dropped.
  - Leaving the photo stops and saves.
  - The take so far is saved every 5 s and when the page is hidden or closed. After a reload or crash it is in the list
    as "Unfinished take" with an "unfinished" mark (`.rp-unfinished`), and plays as far as it got.
  - **Carry a take on:** on the photo it was recorded on, each take has `.rp-resume`, "Resume" (unfinished; red) or
    "Continue" (`[aria-label="Resume recording <name>"]` / `"Continue recording <name>"`). It puts the editor where the
    take ended and records on into the same take, 0.4 s after its end; Stop saves it as a finished take (an unfinished
    one gets its "Take N" name then; a finished one keeps its name).
- **Player** `.rp-player`:
  - It blocks input. Tap it to show the bar: Play/Pause, `input[aria-label="Position"]`, `[aria-label="Speed"]`,
    `[aria-label="Close playback"]`.
  - Keys: Space plays/pauses, Esc closes.
  - Playback never saves the edit.
- **For agents:**
  - Recordings live in IndexedDB (`idb` key `'replays'`), as an array of `Recording` objects (`lab/replay.ts`).
  - Playback sets editor state directly from `steps` (recipe patches and UI state), so it is exact at any screen size;
    the touches only draw ghost fingers.
  - A hand-written recording with the right `shotId` can drive the editor.
  - Elements marked `[data-replay-ui]` aren't recorded.

## 14. Keyboard shortcuts

Keys are ignored while typing in an input, textarea or select.

**Library**

| Key | Action |
|---|---|
| ← → ↑ ↓ | move focus (↑ ↓ move by one row) |
| Enter | open (editor, or viewer for video) |
| Space | view full size |
| P / X / U | pick / reject / unflag (the selection, else the focused photo) |
| Ctrl+A | select all shown |
| Esc | clear selection |
| I | inspector on/off |

**Viewer**

| Key | Action |
|---|---|
| Esc | close |
| ← → | previous / next |
| Z | Fit ↔ 100% |
| Enter or E | edit |

**Editor**

| Key | Action |
|---|---|
| ← → | previous / next photo in the filmstrip (desktop) |
| P / X / U | pick / reject / unflag |
| 0 - 5 | star rating of the open photo (0 clears; saved across sessions) |
| `\` (hold) | show the original |
| Y | side-by-side compare |
| Z | Fit ↔ 200% |
| `=` / `+`, `-` | zoom ×1.5 / ÷1.5 |
| Space (hold) + drag | pan |
| Ctrl+Z, Ctrl+Shift+Z / Ctrl+Y | undo, redo |
| Ctrl+Shift+C / Ctrl+Shift+V | copy / paste settings |
| Alt+1…7 | The rail's tools in order: Looks, Adjust, Areas, Retouch, Crop, Auto, Edits (§6) |
| M | dodge & burn marks (Retouch only) |
| A | focus the AI box |
| W | white balance picker |
| J | clipping display mode |
| Esc | cancel the WB picker, then cancel pointing, then close the tool sheet. Open menus and popovers take Esc first |

- On a focused dial ruler: arrows step, Shift ×10, Home or `0` resets.
- In the phone stepper input: Enter commits, Esc cancels.

## 15. Gestures

### Mouse (desktop)
- **Compare:** press and hold on the photo to see the original. Not in Areas or Retouch.
- **Zoom:** the wheel zooms toward the pointer, from 1× to 8×. Ctrl+wheel (trackpad pinch) zooms faster.
- **Pan:**
  - Middle-drag, or Space+drag.
  - A plain drag also pans when zoomed in, except in Areas, Retouch or the WB picker.
- **Split compare (Y):** press or drag anywhere to move the divider.
- **Minimap:** click or drag it.

### Touch (phone; `pointerType === 'touch'` only)

| Gesture | Effect |
|---|---|
| One finger, sideways | changes the selected setting. It counts as a swipe after 10 px; about 1.5 photo widths cover the full range. Drift more than 70 px up or down while sliding for **fine mode** (×0.2, "FINE" badge) |
| One finger, up/down | picks the previous or next setting, one per 34 px |
| Two fingers | pinch zoom (0.55×–8×) and pan. A second finger cancels any one-finger action. The photo can be panned past its edges by up to 35% of the stage in each direction at any zoom (Fit included); beyond that it resists like rubber and, when the fingers lift, springs back (0.32 s) to the allowed range. While two fingers are down the whole chrome (top bar, strip, dial, hint pill, stack, minimap) is fully transparent and untouchable (`.ed.im-ghost`); it fades back 200 ms after the lift (not for value swipes: the dial stays). One finger never pans on a touch screen, so there is no one-finger ghosting |
| Second finger, anywhere | **A second finger cancels whatever one finger started** (`edit/gesture.ts`, a window-level tracker, so it works whichever element holds the first finger). The gesture becomes pinch / pan at once, and it stays that way until every finger is up: the corner dial and setting strip ignore new touches (and pill clicks) meanwhile, and the finger left after a pinch is ignored when it lifts (no tap), so a new action needs a fresh touch. Cancelled: a dial / strip drag or photo value swipe goes back to the value it started from; a brush, smart brush, erase, dodge or burn stroke preview, an object box and a half-made tap or radial / gradient are dropped; a dragged handle (radial, gradient, Hand marker, spot, crop frame or handle) goes back to where it began. None of it leaves an undo entry (the autosave also waits while any finger is down). One finger is provisional until it lifts: tap seeds, object points, radial drops, spot fixes and Hand tap-selects commit on pointerup, and only if the finger moved less than 10 px; strokes commit on pointerup |
| Tap | fires after a 320 ms wait. Dims or undims the controls; in area mode, selects the area under the finger |
| Double-tap | two taps within 350 ms and 40 px: Fit ↔ zoom (at least 2× or 100%) at that point |
| Long-press on the photo | nothing (the context menu is suppressed). Use the hold-to-compare button |
| Long-press a card in the library | multi-select, after 450 ms |
| Long-press a tap-select seed dot | deletes it, after 550 ms |
| Swipe in the viewer | next or previous photo, after more than 60 px sideways |

- **When photo swipes are off:**
  - A drawer is open, or the WB picker, pointing or mask mode is on.
  - Retouch, unless an item is selected and no tool is on.
  - Classic editor: under "More".
- **Drawers:** drag the handle; a flick snaps the drawer to the next height. Tap the scrim to close.

### Doing the touch gestures from a script

`page.touchscreen` only taps. For swipes, holds and pinches, send raw touch events over CDP (Chromium):

```js
const ctx = await browser.newContext({ ...devices['iPhone 13'] })   // touch is required
const page = await ctx.newPage()
const cdp = await ctx.newCDPSession(page)
const sleep = (ms) => page.waitForTimeout(ms)
const touch = (type, pts) =>
  cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) })

async function swipe(x1, y1, x2, y2, steps = 12) {          // one finger
  await touch('touchStart', [[x1, y1]])
  for (let i = 1; i <= steps; i++) { await touch('touchMove', [[x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps]]); await sleep(16) }
  await touch('touchEnd', [])
}
async function pinch(cx, cy, fromGap, toGap, steps = 16) {  // two fingers, horizontal
  const at = (d) => [[cx - d / 2, cy], [cx + d / 2, cy]]
  await touch('touchStart', at(fromGap))
  for (let i = 1; i <= steps; i++) { await touch('touchMove', at(fromGap + (toGap - fromGap) * i / steps)); await sleep(30) }
  await touch('touchEnd', [])
}
async function tap(x, y) { await touch('touchStart', [[x, y]]); await sleep(60); await touch('touchEnd', []) }
async function hold(x, y, ms) { await touch('touchStart', [[x, y]]); await sleep(ms); await touch('touchEnd', []) }

const box = await page.locator('.edit-canvas').boundingBox()       // the photo area
const cx = box.x + box.width / 2, cy = box.y + box.height / 2
```

These were tested in the new phone editor with Light/Exposure selected:

| Call | Result |
|---|---|
| `swipe(cx-60, cy, cx+60, cy)` | Exposure 0.00 → +1.45 (right raises, left lowers) |
| `swipe(cx, cy-40, cx, cy+40)` | moves **down** the setting list, 34 px per setting: Exposure → Highlights |
| `swipe(cx, cy+40, cx, cy-40)` | moves back up: Highlights → Exposure |
| `pinch(cx, cy, 80, 240)` | zooms to 3× |
| `tap(cx,cy); sleep(80); tap(cx,cy)` | double-tap: back to fit |
| `tap(cx, cy)`, then wait 400 ms or more | controls dim (`.ed.im-dim`); tap again to undim |
| `hold(<.im-cmp centre>, 400)` | shows the original while held (the button gets class `on`) |

- **Reading state back:**
  - Selected setting and value: `button.ims-i[aria-pressed=true]`'s `aria-label`, e.g. `"Exposure +1.45"`.
  - Zoom: `getComputedStyle(document.querySelector('.edit-zoom')).transform` (`none` = fit; `matrix(3, …)` = 3×).
- **Pinch tips:** use about 16 `touchMove` steps with about 30 ms between them (as `pinch()` above). Keep both fingers' `id`s 0 and 1 in every event, send `touchEnd` with no points, and read the zoom afterwards (`.edit-zoom` transform).
- **Waits:**
  - Leave about 400 ms after a single tap before the next action, because a tap waits 320 ms to rule out a
    double-tap.
  - Leave about 500 ms after a swipe before reading values; edits save 350 ms after the last change.
- **Long-presses** in the library (450 ms) and on tap-select seed dots (550 ms) need the same `hold()`. The library
  also accepts pointer events with `pointerType:'touch'`.
- Firefox and WebKit have no CDP. Dispatch `PointerEvent`s with `pointerType:'touch'` on `.edit-canvas` there, or use
  the stepper (§7) to set values.
- **Haptics:** a buzz when a value passes its reset point. Ignore it.

## 16. Dev hooks, storage keys, gotchas

- **`window.__shotlab`** (dev server only; wait with `page.waitForFunction(() => window.__shotlab)`):
  - `openHandle(dirHandle)`: opens a folder.
  - `openSource(src)`.
  - `sources`.
  - `lab: { decode, tiles, render, library, ai, assist }`.
- **Query parameters:**
  - `?tiles=on|off|<px>` forces tiled export.
  - `?drive=full|picker` sets the Google Drive mode.
- **localStorage keys:**

| Key | Holds |
|---|---|
| `shotlab.edit.phoneEditor` | `new` / `classic` |
| `shotlab.edit.sliderPos` | `right` / `left` / `center` |
| `shotlab.edit.adjustTab` | last Adjust tab (light, colour, detail, effects, curve) |
| `shotlab.edit.maskColour` | mask overlay colour 0 to 3 |
| `shotlab.edit.imHistogram` | `1` = histogram on |
| `shotlab.video.export` | video export format, size and quality |
| `shotlab.model.nafnet` | optional NAFNet model URL override (also `?model=<url>`) |
| `shotlab.edit.gestureTipShown` | set to `3` for no tip pill |
| `shotlab.edit.swipeUsed` | set to `3` for no swipe hint |
| `shotlab.edit.clipWarnings` | clipping display mode |
| `shotlab.edit.drawerSnap.<title>` | last drawer height |
| `shotdrop.edit.tool` | last desktop tool (default `light`) |
| `shotdrop.edit.view` | `dial` / `sliders` |
| `shotdrop.edit.clipboard` | copied settings |
| `shotlab.library` | library view, size and sort |
| `shotlab.ai.keys` | AI keys |
| `shotlab.replay.opts` | playback options |
| `shotlab.installAsked` | set to `1` for no install prompt |

- **Gotchas:**
  - **Check the dev server is fresh.** The repo sits in OneDrive, and a long-running `vite` can miss file changes and
    serve old modules. For example, a phone then shows the old "Open something to develop" screen instead of
    PhoneHome (`.ph`). If the UI doesn't match the source, restart `npm run dev`. A second server can run next to it
    with `npx vite --port 5190 --strictPort --bypass-lock` from `apps/web`.
  - Mouse input at phone width gives the phone layout but **no photo gestures**. Use a touch context.
  - The picker buttons can't be scripted. Use `setInputFiles` or `__shotlab.openHandle`.
  - Wait for `.sl-editor .ed` after opening a photo. RAW files show the embedded preview first, and the full decode
    follows a moment later.
  - Edits save 350 ms after the last change. Wait before reloading or checking the `_edits` sidecar.
  - The install and update prompts appear only in production builds, so they can cover controls on the live site but
    not on the dev server.
  - Microsoft Clarity analytics loads in dev as well. That is harmless.

## Selector changes for automation

- **PHOTO (⋯) card, 2026-12-08:** Pick / Reject and the stars moved to a **Rate ⌄** level (`[aria-label="Photo menu"] button` "Rate" → level `p-rate`, label RATE: `[role=radiogroup][aria-label="Pick or reject"]` + stars). The Photo menu row is now **Rate ⌄, View ⌄, Record ▤** (Record opens the Recordings sheet; "Stop rec" while recording). **VIEW** is grouped into `section.mf-grp` blocks with `h4` headings: **Histogram · clipping** (switch "Show histogram" + `[aria-label="Clipping warnings"]` chips), **Dial side** (`[aria-label="Slider side"]`), **Screen** (Full screen, Hide controls), **Help** (Gestures help, Classic editor); Record actions is no longer in VIEW.

For scripts written against the old phone editor (the reel driver `.claude/reels/v7/driver.cjs` is untracked and was not edited; these are the
selectors in it that no longer match, with what to use now). Section 7 has the full tables.

| Old (reel driver) | Now |
|---|---|
| `nav.imb-bar button` (group bar: Looks, Light, Colour, Detail, Effects, Retouch, Crop, Auto, Edits) | the EDIT root `nav[aria-label="Edit menu"] button`: Looks, Adjust, Areas, Retouch, Crop, Auto, Edits. Light / Colour / Detail / Effects / Curve are now `[role=tablist][aria-label="Adjust"] [role=tab]` inside Adjust. A group is no longer a one-tap switch: tap the tool, then the tab |
| `nav.imb-bar button[aria-label*="shape and actions"]` | gone. The area's actions are AREA n › `button.ma-more` (⋯), then `.ma-act` buttons (Hide, Show, Rename, Duplicate, Delete); its mask is `button[aria-label="Edit mask"]` |
| `.im-scope button[aria-label^="Area:"]`, `[aria-label^="Edit areas"]` (the Photo / Areas pill) | gone. Edit › Areas (`nav[aria-label="Edit menu"]`), then an area chip `button.ma-main[aria-label="Open <name>"]` |
| `[aria-label="Edit the whole photo"]` | the strip `button.mstrip[aria-label="Back to Edit"]` (leaves area mode) |
| `.imd .ap-row`, `.imd [aria-label="More for <name>"]`, `.imd .ap-acts`, `.imd [aria-label="Edit <name>"]` (Areas drawer) | no drawer. AREAS level `.ma-row` chips; Rename is `form.mf-name input[aria-label="Area name"]` after the ⋯ level's Rename |
| `.imd button.ap-new`, `.imd .ap-tile` | `button[aria-label="New area"]` in AREAS, then `.na-grid button.ap-tile[aria-label=<tool>]` (one tap makes the area and opens MASK) |
| `.imd button.ap-combine` (Combine areas) | not on the new phone editor (desktop Areas panel only) |
| `.im-more` then `.im-more-menu [role=menuitem]` | `.im-more[aria-label="More"]` now opens the PHOTO stack: `.mf-btn` buttons (Compare, Reset all, Versions, Save as my look) and the View level (Histogram, Full screen, Gestures help, Classic editor, Record actions) |
| `.ed-export-more` popover and the Export drawer `.imd[aria-label="Export"]` | hold `.ed-export-go` or tap `.ed-export-more`: the EXPORT stack (`button.mstrip[aria-label="Back to Edit"]` returns) |
| `.imd[aria-label="Looks"]` (picking a look applied it) | still a drawer, but a tap only previews: confirm with `.lk-confirm button.mf-btn.go` "Use this look", which opens the LOOK level |
| `button.mt-tool`, `button.mt-mode` in the Retouch / mask rows | Retouch tools are still `button.mt-tool` in the RETOUCH level; the mask tools are the `.mtools` row in MASK (Hand first), with `button[aria-label^="Hand"]`; the Add / Take away switch is `.mseg` |
| `button:not(.im-back)` "Done" | MASK `.imb-maskbar` **Done** (returns to AREA n); Cancel discards the mask |
| AI Denoise switch `aria-label="AI Denoise"` | `aria-label="Denoise"` with Off / Fast / Best chips |
| Desktop rail `button.ed-tool` "Light", "Colour", "Detail", "Export" (Alt+2, 3, 4, 9) | the rail is Looks, Adjust, Areas, Retouch, Crop, Auto, Edits (Alt+1…7). Light / Colour / Detail / Effects / Curve are `[role=tablist][aria-label="Adjust"] [role=tab]` inside the Adjust sheet; a saved `shotdrop.edit.tool` of light / colour / detail opens Adjust. Export: the top bar's `.ed-export-more` menu › "Export options…" |
| Desktop sheet header `button` "Reset" (`title="Reset <tool>"`) | `button.rst[aria-label="Reset this"]` (icon; on Adjust it resets the current tab). How-to text: `button.inf[aria-label="What this means"]` |
| Desktop top bar `.ed-pick` "Pick" text button, "Save preset", "Reset all", full screen, `.vs-chip` "Edit" / "+ New version" | `.ed-pick.ic[aria-label="Pick"]` / `[aria-label="Reject"]`; `.ed-more[aria-label="More"]` › `.ed-more-menu` items Compare, Versions, Save as my look, Reset all, Full screen (Versions opens `.ed-more-vs` with `.vs-add`); `.vs-chip`s show in the title only with 2+ versions. `.ed-export-go` reads "Export" (no format suffix) |
| Desktop Auto: the bottom AI bar only | rail "Auto" (Alt+6) hosts the AI bar in the sheet and hides the bottom bar while open |
