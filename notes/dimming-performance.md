# Dimming performance (issue #26)

Report (Sept 2024, Fedora, ThinkPad + external screen): "Very serious
performance decrease when anything but 100% is used... moving the
cursor becomes difficult". Fedora 40/41 at the time means GNOME 46/47,
so the code path the reporter ran is today's `compat/gnome45.js`
(GNOME 45-48) path; the 2024 cursor code was the same design
(PointerWatcher at 60 Hz, `set_pointer_visible(false)` re-hidden on
every `visibility-changed`).

## How it was measured

`test/perf.sh` runs `test/e2e/perf-bench.sh` in the e2e container
(`--network none`, headless mutter, llvmpipe). A test-only extension
(`test/e2e/perf-helper/`) moves a Clutter virtual pointer in a circle
(~250 events/s, ~1270 px/s) for 5 s and records:

- stage view paints (`paint-view`) and the area of each redraw clip
  (16 px tiles, via `Mtk.Region.contains_rectangle`; GJS can't read
  `get_rectangle()`/`get_extents()`), and how many clips were the
  whole view
- gnome-shell CPU time from `/proc/self/stat` (all threads, so it
  includes llvmpipe rendering)
- cursor tracker signals (`position-invalidated`, `visibility-changed`,
  `cursor-changed`)
- clone lag: in each painted frame, the distance between the clone
  actor and `global.get_pointer()`, i.e. where a hardware cursor
  would be in that frame

Scenarios: extension off; on at brightness 1.0; 0.5 with the cursor
clone (`clone-mouse`, the default); 0.5 without it. Means of 3 runs.
CPU noise between identical runs is about +-5-10% (more with the
animated window).

Usage: `make zip GNOME=49 && GNOME_VERSION=51 test/perf.sh`
(`GNOME=45` and `GNOME_VERSION=45..48` for the other line).
`MONITORS="1920x1080 2560x1440@144"`, `CLIENT=1` (animated 800x600
GTK window), `KINDS="idle motion clip still"`, `REPEATS`,
`SECONDS_PER_RUN`, `PERF_OUT=<dir>` (gets the shell log).

## Results

### GNOME 46 (the reporter's code path), 1920x1080, 5 s of motion

| scenario        | frames | CPU ms | clone frames behind pointer | mean lag | visibility-changed |
|-----------------|-------:|-------:|----------------------------:|---------:|-------------------:|
| off             |    300 |   1150 |                           - |        - |                  0 |
| on, 1.0         |    300 |   1150 |                           - |        - |                  0 |
| 0.5, clone      |    300 |   1600 |                   300 / 300 |   20 px  |               2117 |
| 0.5, no clone   |    300 |   1143 |                           - |        - |                  0 |
| 0.5, clone, fix |    301 |   1417 |                     0 / 301 |    0 px  |               2179 |

(off/no-clone in the fixed run: 1227/1190 ms.) GNOME 48 with the fix,
2 runs: clone 0/300 frames behind, CPU off 1185, clone 1410, no clone
1645 ms. The no-clone figure is an outlier (the same happened once on
GNOME 51 with two monitors): single scenarios can swing by 20-40%, so
trust the repeatable structural numbers (frames, lag, signal counts,
clip areas) more than single CPU differences.

### GNOME 51, 1920x1080

| scenario      | frames | full-view clips | clip area / frame | CPU ms |
|---------------|-------:|----------------:|------------------:|-------:|
| off           |    300 |               0 |           ~3.4 kpx |   1083 |
| on, 1.0       |    300 |               0 |           ~3.4 kpx |   1023 |
| 0.5, clone    |    300 |               0 |           ~4.4 kpx |   1203 |
| 0.5, no clone |    300 |               0 |           ~3.4 kpx |   1197 |

Clone lag on 51: 0-2 of 300 frames (already frame-synced). Two
monitors (1080p + 1440p@144) and an animated 800x600 window give the
same picture: never a full-view clip, clip area per frame the same
with and without dimming (~490 kpx/frame = the window's damage).

## Findings

1. **The overlay does not cause full-screen redraws** (hypothesis 3,
   the part about redraw size). In every scenario, including two
   monitors and an animated window, zero redraw clips covered a whole
   view and the clip area per frame was the same with the overlay on
   or off. The overlay costs one alpha-blended fill per redrawn
   pixel, only inside clips that are redrawn anyway. That is cheap on
   a GPU; it is not "re-rendering every frame in software" as earlier
   comments on #26 said.

2. **GNOME 45-48: the cursor clone lagged the pointer in every
   frame and was the main extra cost** (hypothesis 1). The clone
   followed `ui/pointerWatcher.js`, which polls `global.get_pointer()`
   on a 16 ms timer that isn't tied to frames: in 300 of 300 frames
   the clone was drawn ~20 px (about one frame) behind the pointer,
   and it can't move more than 62.5 times a second, so on a 120/144 Hz
   external screen it moves at under half the refresh rate. That
   matches "moving the cursor becomes difficult". On top of that,
   mutter 45-48 shows the pointer again on every motion event and the
   extension hides it again (`set_pointer_visible(false)`): ~2
   `visibility-changed` per motion event, each of which also re-ran
   the sprite update (texture, scale, hotspot). Shell CPU while moving
   the pointer: +39% vs. off.

   Fixed on this branch: the clone follows `position-invalidated`
   and updates in a BEFORE_REDRAW later on all versions (what the
   GNOME 49+ path already did), and the sprite update returns early
   when sprite and hotspot are unchanged. Result on GNOME 46: lag
   300/300 frames -> 0, CPU +39% -> +19%. The remaining overhead is
   mutter's own show/hide per motion event, which GNOME 45-48 has no
   API to avoid (`inhibit_cursor_visibility()` is GNOME 49+).

3. **Any cursor clone turns pointer motion into compositor frames**
   (hypothesis 1, structural; can't be measured in the container).
   The headless backend has no hardware cursor plane, so even with
   the extension off every motion is a stage redraw there (300
   frames in 5 s in every scenario). On real hardware with the
   extension off, or with `clone-mouse` off, pointer motion only
   moves the KMS cursor plane: no stage paint at all (and in recent
   mutter, not even work on the main thread). With the clone on, every
   frame the pointer moves is a full compositor frame on that
   monitor: main thread layout and paint, a small (~4 kpx) clipped
   GPU redraw, and a page flip; the cursor also inherits any main
   thread stall (GC, a slow extension, a busy app's frame). The
   expensive cases are where a compositor frame costs a full-screen
   copy:
   - an external screen driven by a different GPU than the one
     mutter renders on (hybrid ThinkPads with the HDMI/USB-C port on
     the dGPU): each frame is copied across GPUs, sometimes through
     the CPU;
   - DisplayLink/USB docks (evdi): no hardware cursor, every frame
     is compressed and sent over USB;
   - drivers without buffer-age support, where clipped redraws fall
     back to full-view redraws.
   With `clone-mouse` off the cursor stays at full brightness but
   pointer motion costs nothing extra.

4. **Unredirect / direct scanout** (hypothesis 2, structural). With
   the default `prevent-unredirect` = `when-correcting`, dimming
   calls `disable_unredirect()`. Even without it, an actor above a
   fullscreen window means mutter can't scan the window out directly
   on Wayland. So a fullscreen game or video is composited every
   frame while dimmed, with the overlay blended over the whole
   screen; with the extension off or at 1.0 it could be scanned out
   with no compositing. This is inherent to dimming with an overlay
   (a gamma/CTM approach would avoid it). It doesn't affect pointer
   motion on a desktop, so it is not the cause of the report, but it
   is the largest per-frame cost for fullscreen apps. Not measurable
   headless (no KMS planes).

## What only real hardware can confirm

- How much of the reporter's slowdown was the GNOME 45-48 clone lag
  (fixed here) versus per-motion compositor frames on their GPU
  setup. Ask: GNOME version, X11 or Wayland, which GPU drives the
  external screen, its refresh rate, dock/DisplayLink, and whether
  turning off "Mouse cursor brightness control" (`clone-mouse`)
  fixes it.
- Cost of a compositor frame per pointer motion on hybrid-GPU and
  DisplayLink setups (`MUTTER_DEBUG=kms,render` or
  `sysprof` with the clone on vs. off would show the cross-GPU copy).
- Whether X11 sessions (GNOME 45-48) behave the same: the bench only
  runs Wayland headless.

## Options not taken

- Defaulting `clone-mouse` to false would remove the per-motion
  frames on real hardware, at the cost of a full-brightness cursor.
  A product decision; not changed here.
- `set_position` on the clone queues a relayout up to the stage each
  frame; using `translation_x/y` would skip it, but main-thread paint
  time with the clone was within noise of no clone on GNOME 51, so it
  wasn't worth the churn.
