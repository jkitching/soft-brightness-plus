# Changelog

Versions are year.month.release: 2026.12.0 is the first release of
December 2026, 2026.12.1 would be the next, and 2027.1.0 the first of
January 2027. Each release has two zips, one for GNOME 45-48 and one
for GNOME 49-51. Earlier GitHub releases were numbered v1 to v54;
extensions.gnome.org showed 27.1 to 27.9 for the reviewed builds in
between.

### 2026.12.2
#### December 9, 2026

- Make the dimmed mouse cursor keep up with the pointer on GNOME
  45-48: it moved at most 62 times a second and a frame behind,
  which felt sluggish, especially on high refresh rate screens.
  It also no longer reloads the cursor image on every movement
  (#26).

### 2026.12.1
#### December 8, 2026

- Fix the Built-in monitor list in the preferences staying empty
  (since 27.5 on extensions.gnome.org and 2026.12.0 on GitHub), so the
  built-in monitor couldn't be changed there.
- Preferences: plain-language subtitles for the full-screen options
  and the cursor setting, and no colons after the row titles.

### 2026.12.0
#### December 7, 2026

- GitHub releases and extensions.gnome.org now ship the same code,
  the version e.g.o reviewed. Two zips: GNOME 45-48 and GNOME 49-51.
- Keyboard shortcuts now default to Ctrl + brightness keys, since
  GNOME 49+ uses Shift + brightness keys for per-monitor brightness.
  They step the overlay brightness by 5% and show GNOME's brightness
  OSD with its icon in the accent colour, so it can't be mistaken
  for the backlight OSD. Shortcuts can be recorded or reset in the
  preferences, and are off while the screen is locked (#12, #56).
- Removed the "Dimming method" setting and shader dimming; if you
  chose "Shader", the overlay is used instead. It may come back
  later as a separate change.
- The "Full-screen behavior" setting is back.
- Fixes:
  - With use-backlight on, the brightness no longer drops to the
    minimum at login, when the backlight read as 0% before
    gnome-settings-daemon was up.
  - No TypeError with use-backlight on and no backlight (GNOME 49+).
  - A built-in monitor saved under its connector name (e.g. "eDP-1")
    by older versions is carried over.
  - The dimmed cursor keeps its size with every HiDPI and fractional
    scale and cursor theme, including GNOME 51's SVG cursors (#36),
    and is no longer empty when dimming starts before the cursor is
    ready.
  - Print Screen screenshots are no longer transparent on GNOME 45
    and 46 (#59).
  - Pending D-Bus calls are cancelled when the extension is disabled.

### Version 54
#### November 13, 2026

- Fix the extensions.gnome.org review of version 53: the
  Mutter DisplayConfig D-Bus interface is now built in
  instead of being read from disk at startup.
- Preferences: shorter subtitles so the "Dimming method"
  dropdown is no longer squeezed. On GNOME 51 the row is
  shown disabled at "Overlay", since shader dimming is not
  available there yet.

### Version 53
#### November 10, 2026

- Add GNOME Shell 51 support (closes #79, #82). GNOME 51
  removed `ui/pointerWatcher.js`, `Shell.GLSLEffect` and
  `Clutter.get_default_backend()`. The cursor clone now
  follows the pointer through the cursor tracker on 51, as
  GNOME's magnifier does. Thanks to Clément Gayot
  (@Striffly) for the port in #81.
- Keep fullscreen windows dimmed: unredirection is now
  disabled while dimming, so fullscreen video and games no
  longer bypass the overlay (#35).
- New "Dimming method" preference. "Overlay" (default)
  is the translucent layer used so far and works on all
  hardware. "Shader" scales pixel colours on the GPU, like
  lowering a backlight; it may glitch or cost performance
  on some GPUs and drivers. Shader is not yet available on
  GNOME 51, where the overlay is always used.
- Cursor clone fixes: stop leaking idle watches (which
  grew exponentially and slowed the shell over time), fix
  the GNOME 49 idle-monitor API, stale clones and lost
  cursor inhibition, and keep the clone above popups.

### Version 52
#### July 3, 2026

- Fix critical Wayland regression: `Shell.GLSLEffect` on
  `global.stage` produces a solid-colour screen on both X11
  and Wayland (the stage is the root framebuffer and cannot
  be redirected to an FBO). Removed the GLSL shader entirely.
  All platforms now use the stable alpha overlay approach
  (linear dimming). Gamma curve support will return in a
  future release once a proper per-actor implementation and
  integration test environment are in place.
- Remove "Dimming curve" preference (no-op without shader).

### Version 51
#### July 3, 2026

- Fix X11: GLSL shader effect on the root Clutter stage is
  not supported on X11 and caused a gray/white screen and
  session crashes. X11 sessions now use a full-screen rgba
  overlay instead (linear dimming; gamma curve applies on
  Wayland only).
- Remove per-workspace brightness memory (was incorrectly
  included in v50; was never an intended feature).
- Preferences: replace +/- spin controls with sliders for
  "Minimum brightness" and "Dimming curve" settings.
- Fix cursor visibility restore fallback for GNOME 46-48.

### Version 50
#### July 2, 2026

- Add per-workspace brightness memory: each workspace
  independently remembers its brightness level.
- Add keyboard shortcuts for brightness control.
- Add adjustable dimming curve (gamma) in the preferences
  panel for more natural-feeling brightness reduction.
- Simplify to shader-only dimming, removing the
  effect-based dimming mode.
- Fix overlay slider position in Quick Settings: was
  rendering at the wrong position due to Clutter grid
  cell metadata not being set correctly (closes #76).
- Warn about sleep-prevention side-effect in the
  "Clone mouse cursor" setting description.
- Add GNOME 49 end-to-end test suite to CI.

### Version 49
#### June 30, 2026

- Fix crash in `IndicatorManager` when Quick Settings are
  unavailable in headless or minimal GNOME environments.

### Version 48
#### June 30, 2026

- Fix transparent screenshot on GNOME 46 Wayland:
  suppress cursor hook during pre-capture to avoid
  triggering screen unredirect.

### Version 47
#### June 28, 2026

- Fix monitor name fallback broken by `const` shadowing in
  `getMonitorConfig()` (closes #31).
- Fix `patchFunction()` crash on GNOME 46 when
  `screenshot_finish`/`screenshot_area_finish` don't exist
  (closes #55, refs #53).
- Fix `inhibit_cursor_visibility` TypeError on GNOME 46 where
  the method was removed from `Meta.CursorTracker`
  (closes #51, closes #53).
- Fix frozen cursor on GNOME 46: `MouseSpriteContent` was
  skipping `invalidate()` when the same `CoglTexture` object
  was reused in-place (closes #52).
- Fix `GLib.source_remove(null)` in `IndicatorManager.disable()`
  when the enable timeout had already fired and cleared itself.
- Fix async race in `MonitorManager`: D-Bus callbacks could
  access nulled fields after `disable()` (refs #58).
- Migrate from deprecated `GetResources` to `GetCurrentState`
  D-Bus method, preventing a mutter crash on cold boot
  (closes #58).
- Add test suite: 37 tests, no extra dependencies.
  Run with `node --test test/*.test.mjs`.

### Version 46
#### April 23, 2026

- Fix issues flagged by extensions.gnome.org automated review:
  - Use `fillPreferencesWindow` instead of `getPreferencesWidget`.
  - Properly destroy cursor actors in `disable()`.
  - Don't ship compiled GSettings schema in extension zip.
  - Remove dead `set_pointer_visible` fallback code (GS 45+
    always has `inhibit_cursor_visibility`).

### Version 45
#### April 22, 2026

- Add GNOME 50 support (no code changes required).
- Fix infinite loop when unplugging the only external monitor
  while brightness overlays were active.
- Fix overlay slider position in Quick Settings when another
  extension (e.g. Quick Settings Audio Panel) loads first.
- Fix crash when disabling the extension.

### Version 44
#### November 4, 2025

- Add GNOME 49 support:
  - Migrate cursor visibility API from `set_pointer_visible` to
    `inhibit_cursor_visibility` / `uninhibit_cursor_visibility`.
  - Replace monkey-patching of brightness indicator with custom overlay
    brightness slider (OverlayBrightnessItem) that appears when "Control
    overlay brightness independently" is enabled.
  - Use `Main.brightnessManager.globalScale` API when available (GNOME 49+)
    with fallback to D-Bus proxy for older versions.
  - Add hardware brightness watcher to sync overlay brightness when
    controlling hardware and overlay together.
  - Update preferences UI with clearer labeling: "Control overlay brightness
    independently" toggle now shows/hides the separate overlay slider.

### Version 43
#### April 30, 2025

- In Version 42, enabling "Mouse cursor brightness control" on GNOME 48
  breaks the extension due to `Meta.CursorTracker.get_for_display` having
  been moved.  Update to the correct `global.backend.get_cursor_tracker`.

### Version 42
#### April 8, 2025

- Add GNOME 48 support (fix up `*_unredirect_for_display` calls).

### Version 41
#### October 20, 2024

- Add GNOME 47 support (no code changes).

### Version 40
#### May 10, 2024

- Fixed some bugs introduced by using `===` and `!==` strict
  equality operators on gnome-shell objects by changing to
  truthy/falsy checks.

### Version 39
#### April 20, 2024

- Rewrite mouse cloning to fix bug (see [GitHub issue](https://github.com/jkitching/soft-brightness-plus/issues/20))
  introduced as of gnome-shell 46.

### Version 38
#### April 9, 2024

- Update MouseSpriteContent in src/cursor.js to match
  changes in gnome-shell/js/ui/magnifier.js.
- Rename Clutter.Container terminology in function calls
  and signal names from "actor" to "child".
- Fix a bug which would access a previously-removed
  property when changing the "use-backlight" setting.

### Version 37
#### November 17, 2023

- Re-implement preferences window using Adw.ActionRow.
  This conveniently sidesteps the "window too small" issue.
- Split main class into multiple compartmentalized classes.
- Add my name to copyright message in preferences window.
- Fix up code for style and consistency.
- Re-implement logger.js instead of using meson-gse.

### Version 36
#### October 31, 2023

- Changes requested by extensions.gnome.org code review of v35.
- Update copyright notices at top of files to include my name.

### Version 35
#### October 20, 2023

- Rewrite to support GNOME 45.  Since it is now required to
  use ECMAScript modules, and since the `import` and `export`
  mechanisms are not compatible with previous GNOME versions,
  declare compatibility bankruptcy, and drop all support for
  previous GNOME versions.
- Code is vastly simplified by removing all of the workarounds
  to support multiple versions of GNOME with the same file.
- Since the GNOME extensions website supports hosting multiple
  builds for different GNOME versions, simply leave all GNOME
  versions prior to 45 using Soft Brightness Plus v34.
- If bugfixes need to be made to version 34, a branch can be
  cut, and fixes can be applied there.
- Rewrite `enable()` function as async in order to wait for the
  existence of `quickSettings._brightness`.
- Hard-code width and height of the preferences window, since
  after converting it to use Adw, the default width is not
  large enough to contain all widgets.

### Version 34
#### May 1, 2023

- Rewrite and simplify screenshot functionality.  No longer
  need to handle cases for different GNOME versions.
- Code formatting: re-tabbing and other minor changes.

### Version 33
#### April 28, 2023

- Fix a bug which broke disabling and enabling the extension,
  due to `ScreenshotClass` getting registered multiple times.
- Rename project to "Soft Brightness Plus".  Ensure consistent
  capitalization and formatting of the name.

### Version 32
#### April 10, 2023

- Fix a bug in checking for `global.backend` before use.
- These changes were requested as part of review on
  extensions.gnome.org:
  - Drop support for unstable GNOME releases 3.33 and 3.35.
  - Refactor `ScreenshotClass` creation to include access to
    `softBrightnessExtension` via closure.
  - Stop storing reference to extension as a global.

### Version 31
#### April 6, 2023

- Support Gnome Shell 43 and 44.

### Version 30
#### May 20, 2022

- Support Gnome Shell 42.
- Drop compatibility with Gnome Shell 3.32. The earliest supported
  version is now 3.33.90.
- Fix version detection code to handle non-numeric versions
  (eg. 42.beta).
- Fix error at startup ("TypeError: this._overlays is null").
- Meson-gse update: Support js91, meson 0.61.
- Cleanups.

### Version 29
#### December 22, 2021

- Fixed long standing issue with _Mouse cursor brightness control_ not
  working on Gnome 40 and later.
- Declare compatibility with version 40 and 41 of Gnome Shell instead
  of using minor versions (40.0 and 41.1).  This should clear reports
  of the extension being incompatible with well-supported versions.
- Drop compatibility with Gnome Shell 3.28 and 3.30 (which do not have
  getSettings/initTranslations in ExtensionUtils).
- Update meson-gse:
  - Fix build issues with meson 0.60.0.
  - Bump minimum meson version to 0.50.0.
- Clean up code:
  - Remove Lang imports.
  - Use ExtensionUtils for getSettings/initTranslations instead of
	using meson-gse's convenience.js.
  - Drop old Gnome Shell 3.28 compatibility code.

### Version 28
#### December 18, 2021

- Gnome Shell 41 compatibility.
- Update meson-gse to latest:
  - Bug fix for preferences logging.
- Add Dutch translation (courtesy of @Vistaus).

### Version 27
#### March 25, 2021

- Gnome-shell 40.0 compatibility.
- Update preferences for Gnome-shell 40.0.
- Disable mouse cloning on Gnome-shell 40 and later.
- Update meson-gse to latest:
  - Now prints the GJS version in the system log at start-up (if debug
	is enabled).
  - Support more mozjs version (78, 68, 52) for build-time syntax
	checks (`ninja test`).

### Version 26
#### November 12, 2020

- Fix mouse cursor offset bug on GS 3.38.

### Version 25
#### October 30, 2020

- Added Persian translation.

### Version 23, 24
#### October 29, 2020

- Added Turkish translation.

### Version 22
#### October 28, 2020

- GS 3.38 compatibility: CursorSprite.set_anchor_point has been removed.

### Version 21
#### October 8, 2020

- Only disable mouse tracking on Gnome-Shell 3.38 when gjs 1.65 up to
  1.66.0 inclusive are detected.
- Report gjs version in log.

### Version 20
#### October 6, 2020

- Kludgy work-around a Gnome-Shell bug where mouse tracking doesn't
  generate events by delaying the mouse tracking initialization after
  the extension has loaded.
- Disable mouse tracking on Gnome-Shell 3.38 until [Gnome-Shell Issue
  #3237](https://gitlab.gnome.org/GNOME/gnome-shell/-/issues/3237) is
  fixed.
- Support Gnome-Shell 3.38.

### Version 19
#### April 24, 2020

- Add a preference for toggling mouse cloning.
- Fix typos.
- Update French translation.

### Version 18
#### March 12, 2020

- Fix Gnome-shell 3.34 cursor tracking broken on Wayland
- Enhance cursor tracking performance regression on GS >= 3.34
  introduced in version 16.

### Version 17
#### March 11, 2020

- Gnome-shell 3.36 compatibility.
- Fix deprecation warning in preferences.
- Update meson-gse to latest.

### Version 16
#### March 10, 2020

- Re-enable mouse cloning on Wayland GS >= 3.34.1 (work-around only
  active for 3.33.90 < GS < 3.34.1).
- Added Czech translation (thanks to p-bo on GitHub).
- Fix annoying bug on GS 3.34 where the brightness slider will creep
  back to 100% whenever changed to something lower (only when using
  backlight control).

### Version 15
#### October 27, 2019

- Now compatible with GS 3.34 and GS 3.35.1.
- Do not clone mouse on GS > 3.33.90 when running under Wayland
  (work-around [Mutter issue
  #826](https://gitlab.gnome.org/GNOME/mutter/issues/826)).
- Minor code clean-ups.
- Show GS version and session type (Wayland/X11) at start-up when
  debugging.

### Version 14
#### August 21, 2019

Fixed broken version 13 update.
- Fix slider not up-to-date at start on GS 3.33.90.
- Fix broken GS 3.32 compatibility code.

### Version 13
#### August 19, 2019

- _Note that this version is broken._  Please use versions 12 (on
  Gnome-Shell 3.32 and lower), or version 14 (all Shell versions).
- Gnome-shell 3.33 compatibility.

### Version 12
#### April 23, 2019

- Fix Drag-n-Drop (eg. in Overview).

### Version 11
#### April 23, 2019

- Fix bug where the cursor sprite changes were not tracked correctly
  on Gnome Shell 3.28.
- Fix regression crash by infinite recursion when attempting to "Use
  backlight" without a hardware backlight.  If that happens, the
  extension will use its internal setting for the brightness value.

### Version 10
#### April 23, 2019

- Fix extension errors on Gnome Shell 3.32.
- Fix cursor disappearing when external monitors are plugged in or the
  _Monitor(s)_ preference setting is changed.
- Fix flickering on Gnome Shell 3.32 when mouse hovers non-overlaid
  display sections but overlays are active on other monitors.
- Fix mouse still being tracked unnecessarily when the overlays should
  activate but don't because the monitors they would apply to are not
  connected.
- Gnome Shell 3.28 compatibility.
- Expand documentation.

### Version 9
#### April 20, 2019

- The mouse pointer is now affected by the brightness.
- Better & simpler Magnifier handling.
- Fix bugs.
- Improved code maintainability.

### Version 8
#### April 16, 2019

- Remove the overlay during screenshots: they are now unaffected by
  the brightness setting.
- Keep the brightness setting when the magnifier (aka. Universal
  Access Magnifier/Zoom) is on.
- Fix bugs.

### Version 7
#### March 30, 2019

- Fix warning in logger.js that was introduced in version 6.

### Version 6
#### March 26, 2019

- ES6 / Gnome-Shell 3.32 compatibility (still compatible with 3.30 and lower).
- Updated meson-gse to latest.
- Minor doc updates.

### Version 5
#### March 24, 2019

- Updated meson-gse to latest.
- Fix extension error on disable.
- Fix extension error on enable-disable-enable.
- Minor non-user visible, internal changes to preferences dialog.
- Minor doc updates.

### Version 4
#### February 11, 2019

- README.md: Meson 0.44.0 or later is required.
- README.md: Add credits.
- Drop duplicate shipped file in lib/convenience.js.
- Add GPLv3 in LICENSE.
- Use meson-gse for building: custom scripts moved there.
- Fix french translations not showing up.
- Beautify preferences dialog.
- Fix a few strings for consistency.
- Fix wrong gettext-domain in schema file.
- Remove all global variables from extension.

### Version 3
#### February 6, 2019

- Moved to git.
- Use meson for builds, restructure source tree.
- Added internationalization, and french translation.
- Added LICENSE and README.md files.
- Show git revision in debug logging.
- Brightness overlays now mask the entire desktop, including transients.
- Brightness overlays don't prevent DND actions in the overview anymore.
- Fix a couple of typos.

### Version 2
#### February 5, 2019

- The extension now removes the standard brightness control and puts its own in place (as opposed to trying to monkey patch the existing control).

- Handle external/built-in monitor.

- Control what happens in full-screen.

#### Notes

The git release shows as 3 in the source code, but the extension (as built by the [Gnome Shell Extensions website](https://extensions.gnome.org/)) shows the release at 2.
Let's call it release 2 then.

### Version 1
#### February 2, 2019

First public release.

