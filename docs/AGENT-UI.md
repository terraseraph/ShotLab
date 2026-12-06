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
  - Toasts: `.toasts .toast` (`.toast.error` for errors). Info lasts 3.5 s, errors 6 s.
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
  - Phone: `button.ph-photo[aria-label="Open <name>"]`.
  - Desktop: `.sl-card-recent`.

## 5. Home, library and viewer

### Phone home (`home/PhoneHome.tsx`)
- **Heading:** "Empty light table" when there are no recents; "Pick up where you left off" when there are.
- **Recents:** photos are `button.ph-photo[aria-label="Open <name>"]`, folders are `.ph-folders > button`, and
  "Clear recents" is `button.ph-clear`.
- **Bottom dock `.ph-dock`:**
  - `button.ph-add`, "Add photos / From your gallery": opens the media input.
  - `button.ph-files[aria-label="Files, includes RAW"]`: opens the files picker.
- **☰ top left** opens the sidebar drawer (`.sl-lib.drawer`). Tap `.sl-lib-scrim` to close it. On a phone the drawer
  lists only Recent, Photo library, Files RAW and recent folders: no Drive, Dropbox, FTP or ShotDrop.
- **Wait for `.ph` before tapping.** PhoneHome renders nothing until recents load from IndexedDB, then animates in over
  about 0.5–1.2 s.
- **"Add photos"** clicks a real file input, so Playwright's `filechooser` event works. **"Files"** uses
  `showOpenFilePicker` in Chromium, which can't be scripted: call `setInputFiles` on `input[accept*=".nef"]` instead.
- After Back from the editor, the photo shows as a recent tile `button.ph-photo[aria-label="Open <name>"]`.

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
  - Order: **Looks, Light, Colour, Detail, Areas, Retouch, Crop, Edits, Export**. Videos have no Retouch.
  - Click the active tool again to close its sheet.
  - Keys: Alt+1…7 **toggle** Looks…Crop. The tooltips also say Alt+8/Alt+9 for Edits/Export, but those keys do
    nothing.
  - The editor opens with the last-used tool (default **Light**), so Alt+2 straight away *closes* Light. Read the
    button's `aria-pressed` before toggling.
- **Tool sheet, right** `aside.ed-sheet.t-<tool>`:
  - Title `.ed-sheet-t` and an "N changed" count.
  - For Light/Colour/Detail only, a Dial/Sliders switch `[aria-label="Control style"]`.
  - "Reset" (`title="Reset <tool>"`).
  - Close: `[aria-label="Close"]` or Esc.
- **Top bar, left `.ed-title`:**
  - File name.
  - Version chips.
  - RAW/JPEG/VIDEO badge.
  - "by" badge (AI / Auto / Matched / Edited).
  - Pick button `.ed-pick`.
- **Top bar, right `.ed-top-actions`:**
  - `[aria-label="Undo"]`, `[aria-label="Redo"]`.
  - **Export**: `.ed-export-go` ("Export JPEG"), plus `.ed-export-more[aria-label="Export options"]` for the menu.
  - "Save preset".
  - "Reset all".
  - Full screen.
- **On the photo, bottom `.ed-canvas-actions`:**
  - Zoom group `[aria-label="Zoom"]`: "Zoom out", the value (click it for Fit ↔ 200%), "Zoom in".
  - "Histogram".
  - "Compare" (key Y).
  - "Outlines" (Areas/Retouch only).
  - Minimap `.ed-minimap[aria-label="Zoom navigator"]`: shows when zoomed in. Click or drag it to move the view.
- **AI bar** under the photo: `input[aria-label="Ask AI"]`. See §11.
- **Filmstrip** `.filmstrip button.thumb[title=<name>]`, current one `[aria-current]`:
  - Click: switch photo.
  - Ctrl+click or Shift+click: tick photos for batch work.
  - The StripBar above it filters All / Picks / Edited / Not edited.
- **Canvas:** `canvas.edit-gl[aria-label="<name>, edited preview"]`.

## 7. Editor on a phone (new immersive editor, the default)

At **390×844**, from top to bottom:

```
┌──────────────────────────────────────────┐
│ ‹  ↶ ↷  ◐   [DN]   Export JPEG ▾    ⋯    │  top row
│            [ Photo | Areas ]             │  scope switch, top centre
│ ▢ Exposure                               │
│ ▢ Contrast       PHOTO                   │  setting strip down one side
│ ▢ Highlights                             │  (left when the slider is in the right corner)
│ ▢ …                                      │
│                              ╭── slider ─│  quarter-circle corner slider, bottom right
│                              │ Exposure  │  readout inside the curve
│ Looks│Light Colour Detail Effects Retouch Crop Auto│Edits 3 │  group bar
└──────────────────────────────────────────┘
```

**Top row, left to right**

| Control | Selector |
|---|---|
| Back (done) | `[aria-label="Done: back to the photos"]` |
| Undo / Redo | `[aria-label="Undo"]`, `[aria-label="Redo"]` |
| Compare | `button.im-cmp[aria-label="Hold to see the original"]`: shows the original only while pressed (pointerdown/up) |
| AI Denoise | `button.ed-dn` (RAW only; its aria-label describes the state). See §11 |
| Export | `.ed-export-go` ("Export JPEG"), plus `.ed-export-more[aria-label="Share and export options"]` |
| More | `.im-more[aria-label="More"]` opens `.im-more-menu[role=menu]`; close with the scrim `.im-more-scrim` |

**Closing the ⋯ menu:** the scrim covers the whole screen and the menu sits on top of its centre. A plain
`.im-more-scrim` tap therefore hits a menu item. Tap the scrim near an edge, e.g. `tap({ position: { x: 20, y: 500 } })`.
The same goes for `.imd-scrim` above a drawer (`{ x: 20, y: 40 }`). Menus and drawers animate out, so wait about
0.5 s before checking that they're gone.

**⋯ menu items, in order** (`role=menuitem`):
1. Versions row (only when there are versions).
2. "Pick this photo".
3. "Save as a look".
4. "Full screen".
5. "Reset all".
6. "Histogram".
7. "Hide controls": restore with `[aria-label="Show the controls"]`.
8. "Slider position": cycles center → right → left.
9. "Clipping warnings": cycles warn → slide → on → off.
10. "Compare side by side": close with "Close compare".
11. "Record actions".
12. "Gestures".
13. "Classic editor".

**Scope switch** `.im-scope[aria-label="What the edits apply to"]`:
- `[aria-label="Edit the whole photo"]` ("Photo").
- `[aria-label="Edit areas"]` ("Areas"). Once an area is chosen, this button reads "Area: <name> (tap for all areas)".

**Setting strip** `.ims`:
- Pills `button.ims-i[aria-label="<Label> <value>"][aria-pressed]`, for example `"Exposure +0"`.
- **Tap a pill** to select that setting.
- **Tap the selected pill again** to switch the setting off or on. Its value is kept.
- The Colour group adds `[aria-label="White balance picker"]` and `[aria-label="Mixer & grade"]` (a drawer).

**Group bar** `nav.imb-bar[aria-label="Edit groups"]`:
- Order: **Looks | Light, Colour, Detail, Effects, Retouch, Crop, Auto | Edits** (`[aria-label="Edits: N"]`).
- Light, Colour, Detail and Effects change the strip and the slider. The default is Light with Exposure selected.
- Looks, Auto and Edits open drawers.
- Retouch and Crop show their tools above the bar (§10).
- In area mode, Effects/Retouch/Crop/Auto become one button: `[aria-label="<name>: its shape and actions"]`, or
  `[aria-label="New area"]` when no area is selected.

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
  `.imb-read` and `[aria-label="Move the slider"]`.
  - Tapping more than 26 px from the knob jumps the value there.
  - Dragging is relative: the full range is the track width.
  - Lifting the finger more than 44 px above the track gives fine mode (×0.12).

**Drawers** `div.imd[role=dialog][aria-label=<title>]`
- Titles: Looks, Auto, Edits, Mixer & grade, Export, Areas, New area, Area look.
- Snap heights are 36 / 50 / 92 % of the screen. Drag the handle `.imd-h` to resize.
- **Close:** tap the clear scrim `.imd-scrim` above the drawer, or drag the handle more than 90 px below the lowest snap.
- **Edits drawer rows:** `[aria-label="Switch <Label> off|on"]`, `[aria-label="Reset <Label>"]`, and a range input
  `input.sl[aria-label=<Label>]`. Then "Reset all", plus links to Areas, retouch, "Looks ›", "AI ›" and
  "Switch to the classic editor ›".

**Photo gestures:** touch only, see §15.
- One finger sideways changes the value; up/down picks the setting.
- Two fingers pinch and pan.
- Tap dims or undims the controls; in area mode a tap selects the area under the finger.
- Double-tap zooms.
- There is no swipe to the next photo. Leave with Back.

## 8. Editor on a phone (classic editor)

To get it: set `localStorage['shotlab.edit.phoneEditor']='classic'`, or use ⋯ › "Classic editor". To go back: the
"New editor" button `.ed-to-new`.

- **Layout, top to bottom:**
  - Top bar (wraps to two rows):
    - `[aria-label="Back to the photos"]`.
    - Undo/Redo.
    - `.im-share[aria-label="Share to another app"]`.
    - "New editor".
    - AI Denoise (RAW).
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
| | Colour mixer | tabs Hue / Saturation / Luminance; one slider per band: Red, Orange, Yellow, Green, Aqua, Blue, Purple, Magenta |
| | Colour grade | per Shadows/Midtones/Highlights: Hue 0…360 (reset 30) and Amount 0…100; then Balance ±100 |
| Detail | Sharpen 0…100 (Masking 0…100 appears while Sharpen > 0), Texture, Clarity, Dehaze | |
| | Noise 0…100, Colour noise 0…100 | reset is the photo's default (RAW colour noise: 25) |
| Effects | Glow, Halation, Fringe | 0…100 |
| | Vignette | ±100; while it's not 0: Midpoint 0…100 (reset 50), Feather 0…100 (reset 50) |
| | Tonal focus | Off / Shadows / Midtones / Highlights, then "Darken the rest" (reset 60) and "Desaturate the rest" (reset 80) |

- **Where these sit:**
  - Desktop: Effects sit under Detail.
  - New phone editor: Detail and Effects are separate groups. Tonal focus there is a 0…3 stepped slider, with
    "Darken rest" and "Grey rest".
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
  - Pills `.lk-pill.knob` Strength / Vignette / Pop: tap one to show its slider.
  - Group jump pills `.lk-pill.jump`.
- **AI section, "Suggested for this photo":**
  - "Suggest"/"More" `.lk-suggest`.
  - Style input `[aria-label="Look style"]` + "Design".
- **My looks:**
  - "Save current" → choose "Everything" or "Look only", the "Include local edits" checkbox, and a name
    `[aria-label="Preset name"]`, then Save.
  - Delete a saved look with `[aria-label="Delete <name>"]`.

### Crop (`Crop.tsx`)
- **Desktop panel:**
  - Aspect chips `button.chip`: Free, Original, 1:1, 4:5, 5:4, 2:3, 3:2, 9:16, 16:9.
  - "Straighten" −45…45° (step 0.1).
  - "⟲ Left", "⟳ Right", "⇋ Flip H", "⇵ Flip V".
- **Phone panel:**
  - `[aria-label="Rotate left"|"Rotate right"|"Flip left to right"|"Flip top to bottom"]`.
  - Chips `.cr-asp`.
  - Straighten slider.
- **On the photo:**
  - Drag `.cr-frame` to move it.
  - Drag a handle `.cr-h.cr-{nw,n,ne,e,se,s,sw,w}` to resize. Hold Shift to keep the aspect; a locked aspect always
    holds.

### Retouch (spot fix, dodge, burn)
- **Opening it:**
  - Desktop: rail "Retouch" (Alt+6).
  - New phone editor: group bar "Retouch". This is the whole photo only; in area mode a toast says to switch back.
  - Classic phone editor: dock "Local".
- **Tools:**
  - Desktop: `.rt-tools button.tb` "Spot fix", "Dodge", "Burn".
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
  - Desktop: rail "Areas" (Alt+5).
  - New phone editor: tap the `[aria-label="Edit areas"]` pill.
    - No areas yet: the "New area" drawer opens.
    - One area: it is selected.
    - More than one: the "Areas" list opens.
  - The classic phone editor has no Areas.
- **Area list:** `.ap-row`, each with:
  - `[aria-label="Edit <name>"]`.
  - `[aria-label="More for <name>"]` → Edit mask, Rename (`input[aria-label="Area name"]`), Duplicate, Delete.
  - `[aria-label="Hide <name>"|"Show <name>"]`.
  - `button.ap-new` "New area".
  - `button.ap-combine` "Combine areas…" (two or more areas; desktop Areas panel too): rows become
    `[role=checkbox][aria-label="Combine <name>"]` with their pick order in `.ap-check`; the area picked at the time is
    ticked first. The first ticked keeps its adjustments, name, look and Feather; the others give only their masks
    ("mask only"). `button.ap-go` "Combine N" (needs 2) merges them into one "Combined" area, one undo step; "Cancel"
    leaves. Each area goes in as a part of the new mask, exactly as it was (a plain radial as its circle, an Outside
    area still outside, its own taps and brushing). "Edit mask" on it adds taps, brushing (Erase cuts every part), a
    radial, a gradient or subject parts on top; the parts' own radials and gradients have no handles any more.
- **New area** (`button.ap-tile` by its bold text):
  - **"Select by tap"**, "Smart brush": start mask mode (Tap, or Brush with Smart on).
  - "Radial": placed in the centre.
  - "Gradient": drag across the photo, from full strength to none. A plain tap gives a default gradient.
  - "Select subject": disabled until the on-device model loads. It then offers Person, Skin, Body skin, Face, Hair,
    Clothes and Background.
- **Mask mode** (one area's mask; every way of adding to it, and Erase to take out):
  - Opening it: a new "Select by tap" / "Smart brush" area starts in it; for any existing area (a radial, gradient or
    subject too) use "Edit mask" (the area's ⋯ menu in the list, or `button.mt-act` "Edit mask" on its Shape row). A
    plain radial becomes a mask holding that radial; Cancel, or undoing back past it, makes it a plain radial again.
  - Tools: `button.mt-tool.mt-stack` (icon over label, one row that fits a 360px screen; desktop: a 3 x 2 grid)
    "Brush", "Erase", "Tap", "Radial", "Gradient", "Subject". A sparkle on the icon marks the tools that follow the
    photo: Tap always, Brush and Erase while Smart (their `aria-label` then reads "Brush (smart)" / "Erase (smart)").
    - Erase, Radial, Gradient and Subject are disabled until the area exists (the first tap or stroke makes it).
      Subject is also disabled until the on-device model is ready.
    - Brush and Erase add one line of mode chips `.imb-rt-sub button.mt-mode` (desktop `.ar-modes`): "Smart", and
      with it on, "Colour" (keep to colours like where the stroke starts) and "Edges" (don't cross an edge from the
      stroke's path), each `aria-pressed`. Turning both off turns Smart off. Brush and Erase each remember their own.
      There is no separate Smart tool any more; older smart strokes are Brush + Smart + Colour.
  - Bar:
    - Phone: the MaskBar `.imb-maskbar`, which replaces the group bar: "Cancel",
      `[aria-label="Undo the last mask step"]`, `[aria-label="Redo the mask step"]`, **"Done"**.
    - Desktop: Cancel / Undo / Redo / Done buttons.
    - Every change to the mask is one undo step (a handle drag counts once, when let go). Feather isn't a mask step.
  - Tap select:
    - Each tap adds a seed; the first tap creates the area.
    - A tap beside red that's already in the mask (brushed, a subject part, a radial, earlier taps) fills up to it and
      stops there; the seam between them closes. A tap on existing red fills out as before.
    - Drag a seed dot to move it. **Long-press a dot for 550 ms to delete it.** Tap a dot (no drag) to pick it: it
      turns white, and "Sensitivity" is its own.
    - Settings: "Sensitivity" and "Feather".
  - Brush / Erase: drag to paint. Settings, in this order: "Brush size", "Sensitivity" (Smart only), "Feather",
    "Softness". A smart stroke (Brush or Erase) gets a sparkle `.rt-strokes .sk` where it began (white for erase);
    tap it to pick that stroke (its path shows dashed) and set its own Sensitivity. A smart Erase takes out only what's
    like where it starts and / or inside its edges.
  - **Sensitivity is per tap and per smart stroke.** Each new tap or smart stroke takes the strip's current value and
    is picked as soon as it's made, so moving the slider adjusts it straight away; pick an older one to change it. A
    slider drag is one undo step. Higher stops more easily at edges; lower it to fill a gap.
  - Radial: the tool adds a radial in the middle if the mask has none. Tap the photo to move it there; its handles
    (centre pin, `inner` feather, `stretch`, `edge` size) work as a radial area's. Settings: "Radial size", "Radial
    feather", then the mask's.
  - Gradient: drag across the photo (it may start just off the photo): full where you start, none where you let go. A
    new drag replaces the mask's gradient; `g0`, `gmid`, `g1` reshape it.
  - Subject: the row becomes `[aria-label="Back to the mask tools"]` "Tools" plus part chips (Person, Skin, Body skin,
    Face, Hair, Clothes, Background, `aria-pressed` when in). A chip adds its parts, or takes them out when they're all
    in (Person then Face takes the face out).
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
  - Radial: the centre pin moves it, `inner` sets feather, `stretch` sets the oval and angle, `edge` sets size.
  - Gradient: `g0`, `gmid`, `g1`.
  - A masked area's radial and gradient show their handles while it's picked and no tool is on (or their own tool).
  - Two fingers while holding a radial: pinch to resize, twist to rotate.

## 11. AI assistant and AI denoise

### Assistant (`components/edit/Assistant.tsx`)
- **Where it is:**
  - Desktop: a bar under the photo. Key A focuses it.
  - New phone editor: group bar "Auto" opens a drawer.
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
- **Keys:**
  - With no key saved, the box is read-only ("Click/Tap to add your AI key"); clicking it opens settings.
  - Settings: `select[aria-label="Provider"]` (anthropic / openai / nous), `input[aria-label="API key"]`, then "Save".
  - Keys live in `localStorage['shotlab.ai.keys']` as `{"anthropic": "...", ...}`, so you can pre-seed them. OpenAI
    also needs the model list that saving through the UI fills in.
  - Calls go straight from the browser to the provider, with a 1024 px preview. The model returns a recipe, not pixels.

### AI Denoise (`components/edit/AiDenoise.tsx`)
- Works on **Bayer RAW files only**: not JPEG, X-Trans or linear DNG.
- On first use it downloads a model of about 31 MB from Hugging Face. It runs on WebGPU, else on the CPU, which takes
  minutes.
- **Desktop:**
  - Detail sheet: switch `input[role=switch][aria-label="AI Denoise"]`. Turning it on the first time asks
    "Download and turn on" / "Cancel".
  - Progress: `.ad-progress[role=progressbar]`.
  - "Amount" 1…100 (default 50).
  - Also a "Denoise" chip `button.ab-denoise` at the left of the AI bar.
- **Phone:**
  - Top-bar button `button.ed-dn`. Its aria-label is the state, e.g. "AI Denoise: removes noise…" or
    "AI Denoise is on (50)…". It glows when the photo is at ISO 3200 or higher.
  - It opens `.ed-dn-pop[aria-label="AI Denoise"]` when a choice is needed: "Download and turn on", "Try anyway",
    "Turn off".

## 12. Undo, versions, presets, copy/paste, export, batch

- **Undo/Redo:**
  - Buttons `[aria-label="Undo"|"Redo"]` (disabled when there's nothing to undo or redo), or Ctrl+Z,
    Ctrl+Shift+Z / Ctrl+Y.
  - Up to 100 steps.
  - One AI or Auto result counts as one step.
  - Switching version clears the history.
- **Versions** (desktop title area; phone ⋯ menu):
  - Chips `.vs-chip`: click to switch, double-click to rename (`[aria-label="Version name"]`).
  - Delete: `[aria-label="Delete <name>"]`, then confirm `[aria-label="Yes, delete <name>"]`.
  - New: `[aria-label="New version"]`, choose "Copy of this edit" or "Start blank", then "Add".
- **Presets:**
  - Top bar "Save preset" (desktop) opens `form.ed-save-pop`: `[aria-label="What the preset keeps"]` is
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
    - "Download" (browser) or "Save as…" (desktop app).
    - "Export all versions".
    - "Save look as .cube".
    - "Copy settings", "Paste settings".
    - "Batch apply / export…".
    - "Record actions…".
    - On phones, the classic/new editor switch.
  - Export sheet (desktop rail "Export"; phone "Export" drawer):
    - Preview `img[alt="Export preview"]`.
    - `[aria-label="Export format"]` JPEG / TIFF, and `[aria-label="TIFF bit depth"]` 8/16-bit.
    - "Save as…", "Export".
    - Tiled render options.
- **Batch** (in the Export sheet, toggle "Batch" `.bk-toggle`):
  - `[aria-label="Which photos"]`: Selected (photos ticked in the filmstrip), This set (no gap over 5 min),
    Whole session, Picks.
  - `[aria-label="How to apply"]`: Match / Look only.
  - "Apply to N", then "Export N (JPEG)".
  - A progress bar and "Stop".
- **Video:**
  - "Export video (MP4)".
  - VideoBar: "Previous frame" / "Next frame", `input[aria-label="Frame to edit"]`, "This frame" (up to 6 key frames),
    "Auto-pick".

## 13. Record and replay

Recordings capture an editing session and play it back, for app demo videos.

- **Opening it:**
  - New phone editor: ⋯ › "Record actions".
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
| `\` (hold) | show the original |
| Y | side-by-side compare |
| Z | Fit ↔ 200% |
| `=` / `+`, `-` | zoom ×1.5 / ÷1.5 |
| Space (hold) + drag | pan |
| Ctrl+Z, Ctrl+Shift+Z / Ctrl+Y | undo, redo |
| Ctrl+Shift+C / Ctrl+Shift+V | copy / paste settings |
| Alt+1…7 | Looks, Light, Colour, Detail, Areas, Retouch, Crop |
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
| Two fingers | pinch zoom (0.55×–8×) and pan. A second finger cancels any one-finger action |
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
async function pinch(cx, cy, fromGap, toGap, steps = 12) {  // two fingers, horizontal
  const at = (d) => [[cx - d / 2, cy], [cx + d / 2, cy]]
  await touch('touchStart', at(fromGap))
  for (let i = 1; i <= steps; i++) { await touch('touchMove', at(fromGap + (toGap - fromGap) * i / steps)); await sleep(16) }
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
  - Alt+8 and Alt+9 do nothing, although the tooltips mention them.
  - The install and update prompts appear only in production builds, so they can cover controls on the live site but
    not on the dev server.
  - Microsoft Clarity analytics loads in dev as well. That is harmless.
