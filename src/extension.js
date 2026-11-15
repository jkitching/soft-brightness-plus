// soft-brightness-plus - Control the display's brightness via an alpha channel.
// Copyright (C) 2019-2022 Philippe Troin (F-i-f on Github)
// Copyright (C) 2022-2024 Joel Kitching (jkitching on Github)
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

import * as Config from 'resource:///org/gnome/shell/misc/config.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {QuickSlider} from 'resource:///org/gnome/shell/ui/quickSettings.js';
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import System from 'system';
import { Extension, gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import * as Logger from './logger.js';
import * as Utils from './utils.js';
import { MouseSpriteContent, CursorTrackerPointerWatcher } from './cursor.js';

// In GS 51, ui/pointerWatcher.js was removed; see CursorTrackerPointerWatcher.
const PointerWatcher = parseInt(Config.PACKAGE_VERSION) < 51
    ? await import('resource:///org/gnome/shell/ui/pointerWatcher.js')
    : null;

export const MAX_SHADER_MONITORS = 4;

// In GS 51, Shell.GLSLEffect was removed. Shader mode falls back to the
// overlay there until it is ported to Clutter.ShaderEffect.
export const SHADER_SUPPORTED = Shell.GLSLEffect !== undefined;

// Scales colours by the brightness, like a backlight. monitorRects are UV
// rects of the actor to dim; an empty list dims the whole actor.
export const GammaCurveEffect = !SHADER_SUPPORTED ? null : GObject.registerClass(
    class GammaCurveEffect extends Shell.GLSLEffect {
        constructor(brightness, monitorRects) {
            super();
            this._brightnessLoc = this.get_uniform_location('u_brightness');
            this._monitorCountLoc = this.get_uniform_location('u_monitor_count');
            this._monitorRectsLoc = this.get_uniform_location('u_monitor_rects');
            this._brightness = brightness;
            this._monitorRects = monitorRects;
        }

        vfunc_build_pipeline() {
            const declarations = `
                uniform float u_brightness;
                uniform float u_monitor_count;
                uniform vec4  u_monitor_rects[${MAX_SHADER_MONITORS}];
            `;
            const src = `
                vec3 c = clamp(cogl_color_out.rgb, 0.0, 1.0);
                bool dim = u_monitor_count < 0.5;
                if (!dim) {
                    vec2 uv = cogl_tex_coord_in[0].st;
                    for (int i = 0; i < ${MAX_SHADER_MONITORS}; i++) {
                        if (float(i) >= u_monitor_count) break;
                        vec4 r = u_monitor_rects[i];
                        if (uv.x >= r.x && uv.x < r.x + r.z &&
                            uv.y >= r.y && uv.y < r.y + r.w) {
                            dim = true;
                            break;
                        }
                    }
                }
                if (dim) {
                    c = clamp(u_brightness, 0.0, 1.0) * c;
                }
                cogl_color_out = vec4(clamp(c, 0.0, 1.0), cogl_color_out.a);
            `;
            this.add_glsl_snippet(Cogl.SnippetHook.FRAGMENT, declarations, src, false);
        }

        vfunc_paint_target(...args) {
            this.set_uniform_float(this._brightnessLoc, 1, [this._brightness]);
            const count = Math.min(this._monitorRects.length, MAX_SHADER_MONITORS);
            this.set_uniform_float(this._monitorCountLoc, 1, [count]);
            const flat = [];
            for (let i = 0; i < MAX_SHADER_MONITORS; i++) {
                const r = i < count ? this._monitorRects[i] : {x: 0, y: 0, w: 0, h: 0};
                flat.push(r.x, r.y, r.w, r.h);
            }
            this.set_uniform_float(this._monitorRectsLoc, 4, flat);
            super.vfunc_paint_target(...args);
        }

        update(brightness, monitorRects) {
            this._brightness = brightness;
            this._monitorRects = monitorRects;
            this.queue_repaint();
        }
    }
);

// In GS 51, Clutter.get_default_backend() was removed.
function getSeat() {
    const backend = Clutter.get_default_backend !== undefined
        ? Clutter.get_default_backend()
        : global.stage.context.get_backend();
    return backend.get_default_seat();
}

function isCancelled(error) {
    return error instanceof GLib.Error &&
        error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
}

export default class SoftBrightnessExtension extends Extension {
    constructor(...args) {
        super(...args);

        this._settings = null;
        this._logger = null;
        this._monitorManager = null;
        this._overlayManager = null;
        this._cursorManager = null;
        this._indicatorManager = null;
        this._screenshotManager = null;
        this._removeSettingsCallbacks = [];
    }

    enable() {
        this._settings = this.getSettings();
        this._logger = new Logger.Logger('soft-brightness-plus', this.metadata, Config.PACKAGE_VERSION);
        this._logger.set_debug(this._settings.get_boolean('debug'));
        this._logger.log_debug('enable(), session mode = ' + Main.sessionMode.currentMode);

        this._monitorManager = new MonitorManager(this._logger, this._settings);
        this._overlayManager = new OverlayManager(this._logger, this._settings, this._monitorManager);
        this._cursorManager = new CursorManager(this._logger, this._settings, this._overlayManager);
        this._indicatorManager = new IndicatorManager(this._logger, this._settings);
        this._screenshotManager = new ScreenshotManager(this._logger);

        this._monitorManager.setChangeHook(() => {
            this._overlayManager.resetSize();
            this._on_brightness_change();
        });

        this._cursorManager.setChangeHook(() => {
            this._on_brightness_change();
        });

        this._screenshotManager.setPreCaptureHook(() => {
            this._cursorManager.setActive(false, true);
            this._overlayManager.hideForScreenshot();
        });

        this._screenshotManager.setPostCaptureHook(() => {
            this._cursorManager.setActive(true);
            this._on_brightness_change();
        });

        this._monitorManager.enable();
        this._overlayManager.enable();
        this._cursorManager.enable();
        this._indicatorManager.enable();
        this._screenshotManager.enable();

        this._enableSettingsMonitoring();
        this._enableKeyboardShortcuts();

        this._logger.log_debug('Extension enabled');
    }

    disable() {
        // In order to maintain the same brightness settings when the device is
        // locked and unlocked, "session-modes" includes "unlock-dialog" in
        // metadata.json.  The extension will remain active while the lock screen
        // is shown.
        this._logger.log_debug('disable(), session mode = ' + Main.sessionMode.currentMode);

        this._disableKeyboardShortcuts();

        this._monitorManager.disable();
        this._cursorManager.disable();
        this._overlayManager.disable();
        this._indicatorManager.disable();
        this._screenshotManager.disable();

        this._disableSettingsMonitoring();

        this._logger.log_debug('Extension disabled');

        this._settings = null;
        this._logger = null;
        this._monitorManager = null;
        this._overlayManager = null;
        this._cursorManager = null;
        this._indicatorManager = null;
        this._screenshotManager = null;
    }

    _on_debug_change() {
        this._logger.set_debug(this._settings.get_boolean('debug'));
        this._logger.log('debug = ' + this._logger.get_debug());
    }

    _enableKeyboardShortcuts() {
        const step = 0.05;
        Main.wm.addKeybinding('brightness-up', this._settings,
            Meta.KeyBindingFlags.NONE,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
            () => this._adjustBrightness(+step));
        Main.wm.addKeybinding('brightness-down', this._settings,
            Meta.KeyBindingFlags.NONE,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
            () => this._adjustBrightness(-step));
    }

    _disableKeyboardShortcuts() {
        Main.wm.removeKeybinding('brightness-up');
        Main.wm.removeKeybinding('brightness-down');
    }

    _adjustBrightness(delta) {
        const minBrightness = this._settings.get_double('min-brightness');
        const current = this._getBrightnessLevel();
        const stepped = Math.round((current + delta) / 0.05) * 0.05;
        const clamped = Math.max(minBrightness, Math.min(1.0, stepped));
        this._logger.log_debug(`_adjustBrightness(${delta}): ${current} -> ${clamped}`);
        this._storeBrightnessLevel(clamped);
    }

    _enableSettingsMonitoring() {
        this._logger.log_debug('_enableSettingsMonitoring()');

        const callbacks = {
            'changed::min-brightness': () => this._on_brightness_change(),
            'changed::current-brightness': () => this._on_brightness_change(),
            'changed::monitors': () => this._on_brightness_change(),
            'changed::builtin-monitor': () => this._on_brightness_change(),
            'changed::use-backlight': () => this._on_brightness_change(),
            'changed::dimming-mode': () => {
                this._overlayManager.hide();
                this._on_brightness_change();
            },
            'changed::debug': () => this._on_debug_change(),
        };
        this._removeSettingsCallbacks = Object.entries(callbacks).map(
            ([name, fn]) => {
                const conn = this._settings.connect(name, fn);
                return () => this._settings.disconnect(conn);
            }
        );
    }

    _disableSettingsMonitoring() {
        this._logger.log_debug('_disableSettingsMonitoring()');
        this._removeSettingsCallbacks.forEach((fn) => fn());
        this._removeSettingsCallbacks = [];
    }

    _on_brightness_change() {
        let curBrightness = this._getBrightnessLevel();
        const minBrightness = this._settings.get_double('min-brightness');

        this._logger.log_debug('_on_brightness_change: current-brightness=' + curBrightness + ', min-brightness=' + minBrightness);
        if (curBrightness < minBrightness) {
            curBrightness = minBrightness;
            this._storeBrightnessLevel(minBrightness);
            return;
        }
        if (curBrightness >= 1) {
            this._overlayManager.hide();
            this._cursorManager.setActive(false);
        } else {
            this._overlayManager.show(curBrightness);
            this._cursorManager.setActive(this._overlayManager.initialized());
        }
    }

    _getProxy() {
        // In GS 49, the brightness D-Bus proxy was replaced by
        // Main.brightnessManager.globalScale (0..1 instead of 0..100).
        if (Main.brightnessManager !== undefined) {
            const globalScale = Main.brightnessManager.globalScale;
            return {
                get Brightness() {
                    return globalScale.value * 100;
                },
                set Brightness(percent) {
                    globalScale.value = percent / 100.0;
                },
            };
        }
        return this._indicatorManager.getProxy();
    }

    // With use-backlight, the backlight is the source of truth for the
    // brightness; otherwise the current-brightness setting is.
    _storeBrightnessLevel(value) {
        const proxy = this._getProxy();
        if (this._settings.get_boolean('use-backlight') && !proxy) {
            this._logger.log_debug('_storeBrightnessLevel still waiting for proxy...');
            return;
        }

        if (this._settings.get_boolean('use-backlight') && proxy.Brightness >= 0) {
            const convertedBrightness = Math.min(100, Math.round(value * 100.0));
            this._logger.log_debug('_storeBrightnessLevel(' + value + ') by proxy -> ' + convertedBrightness);
            proxy.Brightness = convertedBrightness;
        }

        // Also stored with use-backlight, so turning it off doesn't jump.
        this._logger.log_debug('_storeBrightnessLevel(' + value + ') by setting');
        this._settings.set_double('current-brightness', value);
    }

    _getBrightnessLevel() {
        const proxy = this._getProxy();
        if (this._settings.get_boolean('use-backlight') && !proxy) {
            this._logger.log_debug('_getBrightnessLevel still waiting for proxy...');
            return 0;
        }

        if (this._settings.get_boolean('use-backlight') && proxy.Brightness >= 0) {
            const convertedBrightness = proxy.Brightness / 100.0;
            this._logger.log_debug('_getBrightnessLevel() by proxy = ' + convertedBrightness + ' <- ' + proxy.Brightness);
            return convertedBrightness;
        } else {
            const brightness = this._settings.get_double('current-brightness');
            this._logger.log_debug('_getBrightnessLevel() by setting = ' + brightness);
            return brightness;
        }
    }
}

// Hides the dimming while a screenshot is taken.
export class ScreenshotManager {
    constructor(logger) {
        this._logger = logger;
        this._preCaptureHookFn = null;
        this._postCaptureHookFn = null;
        this._screenshotRevertFns = [];
    }

    setPreCaptureHook(fn) {
        this._preCaptureHookFn = fn;
    }

    setPostCaptureHook(fn) {
        this._postCaptureHookFn = fn;
    }

    enable() {
        const preCapture = (fname) => {
            this._logger.log_debug('Screenshot ' + fname + '(): pre-capture');
            this._preCaptureHookFn();
        };
        const postCapture = (fname) => {
            this._logger.log_debug('Screenshot ' + fname + '(): post-capture');
            this._postCaptureHookFn();
        };
        // Window screenshots don't include the overlay, so screenshot_window
        // is left alone.
        const proto = Shell.Screenshot.prototype;
        const targetFns = ['screenshot', 'screenshot_area', 'screenshot_stage_to_content'];
        this._screenshotRevertFns = targetFns.map(fname =>
            Utils.patchFunction(proto, fname, preCapture, postCapture)
        );
    }

    disable() {
        this._screenshotRevertFns.forEach(fn => fn());
        this._screenshotRevertFns = [];
    }
}

// Quick Settings slider for the overlay, shown when it is controlled
// independently of the backlight (use-backlight off).
const OverlayBrightnessItem = GObject.registerClass(
class OverlayBrightnessItem extends QuickSlider {
    constructor(logger, settings) {
        super({iconName: 'display-brightness-symbolic'});

        this._logger = logger;
        this._settings = settings;

        this.slider.accessible_name = _('Overlay Brightness');
        this.menuEnabled = false;
        // Accent colour tells it apart from the backlight slider.
        this._icon.style = 'color: -st-accent-color;';

        this._sliderChangedId = this.slider.connect('notify::value',
            () => this._onSliderChanged());
        this._minBrightnessChangedId = this._settings.connect('changed::min-brightness', () => {
            if (this.slider.value < this._settings.get_double('min-brightness'))
                this._onSliderChanged();
        });
        this._brightnessChangedId = this._settings.connect('changed::current-brightness',
            () => this._sync());
        this._useBacklightChangedId = this._settings.connect('changed::use-backlight',
            () => this._updateVisibility());

        this._sync();
        this._updateVisibility();
        if (this.slider.value < this._settings.get_double('min-brightness'))
            this._onSliderChanged();
    }

    _onSliderChanged() {
        const minBrightness = this._settings.get_double('min-brightness');
        const value = Math.max(this.slider.value, minBrightness);
        if (value !== this.slider.value)
            this._setSliderValue(value);
        this._logger.log_debug(`OverlayBrightnessItem: slider changed to ${value}`);
        this._settings.set_double('current-brightness', value);
    }

    _sync() {
        this._setSliderValue(this._settings.get_double('current-brightness'));
    }

    _setSliderValue(value) {
        this.slider.block_signal_handler(this._sliderChangedId);
        this.slider.value = value;
        this.slider.unblock_signal_handler(this._sliderChangedId);
    }

    _updateVisibility() {
        this.visible = !this._settings.get_boolean('use-backlight');
    }

    destroy() {
        this._settings.disconnect(this._minBrightnessChangedId);
        this._settings.disconnect(this._brightnessChangedId);
        this._settings.disconnect(this._useBacklightChangedId);
        super.destroy();
    }
});

// Adds the overlay slider next to the system brightness slider, and keeps
// the overlay in sync with the backlight when use-backlight is on.
class IndicatorManager {
    constructor(logger, settings) {
        this._logger = logger;
        this._settings = settings;

        this._enableTimeoutId = null;
        this._indicator = null;
        this._overlayBrightnessItem = null;
        this._hardwareBrightnessChangedId = null;
    }

    getProxy() {
        return this._indicator?._proxy;
    }

    enable() {
        // The brightness indicator is created asynchronously by quickSettings.
        let attempts = 0;
        this._enableTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
            if (Main.panel.statusArea.quickSettings._brightness) {
                this._enableTimeoutId = null;
                this._enable();
                return GLib.SOURCE_REMOVE;
            }
            if (++attempts > 5) {
                this._logger.log('Brightness indicator not found, slider not added');
                this._enableTimeoutId = null;
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    disable() {
        if (this._enableTimeoutId !== null) {
            GLib.source_remove(this._enableTimeoutId);
            this._enableTimeoutId = null;
        }
        if (this._hardwareBrightnessChangedId !== null) {
            this._indicator.slider.disconnect(this._hardwareBrightnessChangedId);
            this._hardwareBrightnessChangedId = null;
        }
        this._overlayBrightnessItem?.destroy();
        this._overlayBrightnessItem = null;
        this._indicator = null;
    }

    _enable() {
        const quickSettings = Main.panel.statusArea.quickSettings;
        this._indicator = quickSettings._brightness.quickSettingsItems[0];

        this._hardwareBrightnessChangedId = this._indicator.slider.connect('notify::value', () => {
            if (this._settings.get_boolean('use-backlight'))
                this._settings.set_double('current-brightness', this._indicator.slider.value);
        });

        this._overlayBrightnessItem = new OverlayBrightnessItem(this._logger, this._settings);
        quickSettings.menu.addItem(this._overlayBrightnessItem, 2);
        this._indicator.get_parent().set_child_above_sibling(
            this._overlayBrightnessItem, this._indicator);
    }
}

// Replaces the system cursor with a clone inside the dimmed content, so
// the cursor is dimmed along with the screen.
export class CursorManager {
    constructor(logger, settings, overlayManager) {
        this._logger = logger;
        this._settings = settings;
        this._overlayManager = overlayManager;

        this._changeHookFn = null;
        this._active = false;
        this._cloned = false;

        this._enableTimeoutId = null;
        this._cloneMouseSetting = null;
        this._cloneMouseSettingChangedConnection = null;

        this._cursorTracker = null;
        this._cursorSprite = null;
        this._cursorActor = null;
        this._cursorWatcher = null;
        this._cursorWatch = null;
        this._cursorInOverlay = false;
        this._cursorChangedConnection = null;
        this._cursorVisibilityChangedConnection = null;
        this._idleMonitor = null;
        this._cursorIdleWatchId = 0;
        this._cursorActiveWatchId = 0;
        this._cursorUnfocusInhibited = false;
        this._cursorHidden = false;
    }

    setChangeHook(fn) {
        this._changeHookFn = fn;
    }

    enable() {
        // On X11, cloning started during a shell restart receives no pointer
        // events; a short delay avoids that.
        this._enableTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            this._enableTimeoutId = null;
            this._enable();
            return GLib.SOURCE_REMOVE;
        });
    }

    _enable() {
        this._cloneMouseSetting = this._settings.get_boolean('clone-mouse');
        this.setActive(true);
        this._cloneMouseSettingChangedConnection = this._settings.connect(
            'changed::clone-mouse', this._on_clone_mouse_change.bind(this));
    }

    setActive(active, suppressChangeHook = false) {
        this._active = active;
        this._update(suppressChangeHook);
    }

    _update(suppressChangeHook = false) {
        const newCloned = !!(this._cloneMouseSetting && this._active);
        if (newCloned === this._cloned) {
            return;
        }

        if (newCloned) {
            this._logger.log_debug('CursorManager: enable mouse cloning');
            this._enableCloningMouse();
        } else {
            this._logger.log_debug('CursorManager: disable mouse cloning');
            this._disableCloningMouse();
        }
        this._cloned = newCloned;

        if (!suppressChangeHook && this._changeHookFn !== null) {
            this._changeHookFn();
        }
    }

    disable() {
        if (this._enableTimeoutId !== null) {
            GLib.source_remove(this._enableTimeoutId);
            this._enableTimeoutId = null;
            return;
        }
        this._changeHookFn = null;

        this._settings.disconnect(this._cloneMouseSettingChangedConnection);
        this._cloneMouseSettingChangedConnection = null;

        this.setActive(false);
    }

    _on_clone_mouse_change() {
        const cloneMouse = this._settings.get_boolean('clone-mouse');
        if (cloneMouse === this._cloneMouseSetting)
            return;
        this._cloneMouseSetting = cloneMouse;
        this._update();
    }

    _enableCloningMouse() {
        // In GS 48, CursorTracker.get_for_display was moved to global.backend.get_cursor_tracker.
        this._cursorTracker = global.backend.get_cursor_tracker !== undefined
          ? global.backend.get_cursor_tracker()
          : Meta.CursorTracker.get_for_display(global.display);

        if (this._cursorWatch == null) {
            this._cursorSprite = new Clutter.Actor({ request_mode: Clutter.RequestMode.CONTENT_SIZE });
            this._cursorSprite.content = new MouseSpriteContent();

            this._cursorActor = new Clutter.Actor();
            this._cursorActor.add_child(this._cursorSprite);
            this._cursorWatcher = PointerWatcher !== null
                ? PointerWatcher.getPointerWatcher()
                : new CursorTrackerPointerWatcher(this._cursorTracker);

            this._overlayManager.addActor(this._cursorActor);
            this._cursorInOverlay = true;
            this._cursorChangedConnection = this._cursorTracker.connect(
                'cursor-changed', this._updateMouseSprite.bind(this));
            this._cursorVisibilityChangedConnection = this._cursorTracker.connect(
                'visibility-changed', this._onCursorVisibilityChanged.bind(this));
            this._startPointerWatch();

            this._idleMonitor = global.backend.get_core_idle_monitor();
            this._setupCursorIdleWatch();
        }

        this._hideSystemCursor();
    }

    _startPointerWatch() {
        this._cursorWatch = this._cursorWatcher.addWatch(
            1000 / 60, this._updateMousePosition.bind(this));
        this._updateMouseSprite();
        this._updateMousePosition();
    }

    _setupCursorIdleWatch() {
        // Stop the pointer watch while idle, otherwise its redraws keep the
        // display from sleeping. The idle watch fires on every idle period
        // until removed; the user-active watch fires once.
        const IDLE_TIMEOUT_MS = 30 * 1000;
        this._cursorIdleWatchId = this._idleMonitor.add_idle_watch(IDLE_TIMEOUT_MS, () => {
            if (this._cursorWatch != null) {
                this._cursorWatch.remove();
                this._cursorWatch = null;
                this._cursorActor.hide();
            }
            if (this._cursorActiveWatchId === 0) {
                this._cursorActiveWatchId = this._idleMonitor.add_user_active_watch(() => {
                    this._cursorActiveWatchId = 0;
                    if (this._cursorWatcher != null && this._cursorWatch == null) {
                        this._cursorActor.show();
                        this._startPointerWatch();
                    }
                });
            }
        });
    }

    _disableCloningMouse() {
        if (this._cursorIdleWatchId) {
            this._idleMonitor.remove_watch(this._cursorIdleWatchId);
            this._cursorIdleWatchId = 0;
        }
        if (this._cursorActiveWatchId) {
            this._idleMonitor.remove_watch(this._cursorActiveWatchId);
            this._cursorActiveWatchId = 0;
        }
        this._idleMonitor = null;

        if (this._cursorInOverlay) {
            if (this._cursorWatch != null) {
                this._cursorWatch.remove();
                this._cursorWatch = null;
            }

            this._cursorTracker.disconnect(this._cursorChangedConnection);
            this._cursorChangedConnection = null;

            this._cursorTracker.disconnect(this._cursorVisibilityChangedConnection);
            this._cursorVisibilityChangedConnection = null;

            this._overlayManager.removeActor(this._cursorActor);
            this._cursorInOverlay = false;
        }

        this._showSystemCursor();

        this._cursorTracker = null;
        this._cursorSprite = null;
        this._cursorActor?.destroy();
        this._cursorActor = null;
        this._cursorWatcher = null;
    }

    _updateMousePosition() {
        const [x, y] = global.get_pointer();
        this._cursorActor.set_position(x, y);
        this._overlayManager.raiseToTop();
    }

    _onCursorVisibilityChanged() {
        this._updateMouseSprite();

        // Mutter shows the system cursor again after grabs, resizes and VT
        // switches; hide it again or it is drawn over the clone.
        if (this._cursorHidden && this._cursorTracker.get_pointer_visible()) {
            this._cursorHidden = false;
            this._hideSystemCursor();
        }
    }

    _updateMouseSprite() {
        const sprite = this._cursorTracker.get_sprite();
        if (sprite) {
            this._cursorSprite.content.texture = sprite;
            this._cursorSprite.show();
        } else {
            this._cursorSprite.hide();
        }

        // The hotspot is in texture pixels; scale it like the sprite.
        const scale = this._cursorSprite.content.spriteScale;
        const [xHot, yHot] = this._cursorTracker.get_hot();
        this._cursorSprite.set({
            translation_x: -xHot / scale,
            translation_y: -yHot / scale,
        });
    }

    _showSystemCursor() {
        const seat = getSeat();

        if (this._cursorUnfocusInhibited) {
            seat.uninhibit_unfocus();
            this._cursorUnfocusInhibited = false;
        }

        if (this._cursorHidden) {
            this._cursorHidden = false;
            // In GS 46, inhibit_cursor_visibility() was removed; it returned in GS 49.
            if (this._cursorTracker.uninhibit_cursor_visibility !== undefined)
                this._cursorTracker.uninhibit_cursor_visibility();
            else
                this._cursorTracker.set_pointer_visible(true);
        }
    }

    _hideSystemCursor() {
        const seat = getSeat();

        if (!this._cursorUnfocusInhibited) {
            seat.inhibit_unfocus();
            this._cursorUnfocusInhibited = true;
        }

        if (!this._cursorHidden) {
            this._cursorHidden = true;
            // In GS 46, inhibit_cursor_visibility() was removed; it returned in GS 49.
            if (this._cursorTracker.inhibit_cursor_visibility !== undefined)
                this._cursorTracker.inhibit_cursor_visibility();
            else
                this._cursorTracker.set_pointer_visible(false);
        }
    }
}

// Dims the screen in one of two modes (the dimming-mode setting):
//
// Overlay: a translucent black actor per dimmed monitor, kept on top of
// the stage.
//
// Shader: a GammaCurveEffect on each stage child and each window actor.
// Neither the stage nor global.window_group can be redirected to an
// offscreen buffer, so the effect can't simply go on one of those.
export class OverlayManager {
    constructor(logger, settings, monitorManager) {
        this._logger = logger;
        this._settings = settings;
        this._monitorManager = monitorManager;

        this._actorGroup = null;
        this._actorAddedConnection = null;
        this._actorRemovedConnection = null;
        this._windowCreatedId = null;
        this._uiGroupChildAddedConnection = null;

        this._shaderTargets = []; // [{actor, effect, destroyId}]
        this._currentBrightness = null; // null when the shader isn't shown
        this._lastShowSig = null;

        this._overlayGroup = null;
        this._overlays = [];
        this._overlaySig = null;
        this._unredirectPrevented = false;
    }

    _mode() {
        return SHADER_SUPPORTED &&
            this._settings.get_string('dimming-mode') === 'shader' ? 'shader' : 'overlay';
    }

    enable() {
        this._actorGroup = new St.Widget({ name: 'soft-brightness-plus-overlays' });
        this.resetSize();
        Shell.util_set_hidden_from_pick(this._actorGroup, true);
        // Inside uiGroup, like the magnifier's cursor, so the clone is dimmed
        // together with uiGroup. A separate stage child would leave trails.
        Main.uiGroup.add_child(this._actorGroup);

        // In GS 45, use of "actor" was renamed to "child".
        const clutterContainer = Clutter.Container !== undefined;
        this._actorAddedConnection = global.stage.connect(
            clutterContainer ? 'actor-added' : 'child-added',
            this._onStageChildAdded.bind(this));
        this._actorRemovedConnection = global.stage.connect(
            clutterContainer ? 'actor-removed' : 'child-removed',
            this._onStageChildRemoved.bind(this));

        this._windowCreatedId = global.display.connect('window-created', (_display, win) => {
            if (this._currentBrightness === null) return;
            const actor = win.get_compositor_private();
            if (actor)
                this._applyShaderToActor(actor);
        });

        // Menus opened from the keyboard would cover the clone until the
        // pointer moves.
        this._uiGroupChildAddedConnection = Main.uiGroup.connect(
            clutterContainer ? 'actor-added' : 'child-added',
            () => this.raiseToTop());
    }

    disable() {
        global.display.disconnect(this._windowCreatedId);
        this._windowCreatedId = null;
        global.stage.disconnect(this._actorAddedConnection);
        global.stage.disconnect(this._actorRemovedConnection);
        Main.uiGroup.disconnect(this._uiGroupChildAddedConnection);
        this._actorAddedConnection = null;
        this._actorRemovedConnection = null;
        this._uiGroupChildAddedConnection = null;

        this.hide();

        this._actorGroup.destroy();
        this._actorGroup = null;
    }

    resetSize() {
        this._actorGroup.set_size(global.screen_width, global.screen_height);
    }

    initialized() {
        return this._shaderTargets.length > 0 || this._overlays.length > 0;
    }

    addActor(actor) {
        this._actorGroup.add_child(actor);
        this.raiseToTop();
    }

    // Menus and dialogs raise themselves above the cursor clone when they
    // open, and no signal reports the reorder, so this is called often.
    raiseToTop() {
        if (Main.uiGroup.get_last_child() !== this._actorGroup)
            Main.uiGroup.set_child_above_sibling(this._actorGroup, null);
    }

    removeActor(actor) {
        this._actorGroup.remove_child(actor);
    }

    _onStageChildAdded(_stage, child) {
        if (this._overlayGroup !== null && child !== this._overlayGroup &&
            global.stage.get_last_child() !== this._overlayGroup)
            global.stage.set_child_above_sibling(this._overlayGroup, null);

        if (child !== global.window_group && child !== this._overlayGroup &&
            this._currentBrightness !== null)
            this._applyShaderToActor(child);
    }

    _onStageChildRemoved(_stage, child) {
        this._removeActorFromTargets(child);
    }

    _removeActorFromTargets(actor) {
        const idx = this._shaderTargets.findIndex(t => t.actor === actor);
        if (idx !== -1)
            this._removeShaderTarget(this._shaderTargets.splice(idx, 1)[0]);
    }

    _addShaderTarget(actor, brightness, monitorRects) {
        const effect = new GammaCurveEffect(brightness, monitorRects);
        actor.add_effect_with_name('soft-brightness-plus-shader', effect);
        const destroyId = actor.connect('destroy', () => this._removeActorFromTargets(actor));
        return {actor, effect, destroyId};
    }

    _removeShaderTarget({actor, effect, destroyId}) {
        actor.disconnect(destroyId);
        actor.remove_effect(effect);
    }

    _applyShaderToActor(actor) {
        const monitorRects = this._getShaderMonitorRects();
        if (monitorRects !== null)
            this._shaderTargets.push(this._addShaderTarget(actor, this._currentBrightness, monitorRects));
    }

    show(brightness) {
        if (this._mode() === 'overlay') {
            this._hideShader();
            this._showOverlay(brightness);
        } else {
            this._hideOverlay();
            this._showShader(brightness);
        }
    }

    hide() {
        this._hideShader();
        this._hideOverlay();
    }

    hideForScreenshot() {
        for (const {effect} of this._shaderTargets)
            effect.enabled = false;
        // Zero opacity rather than hiding keeps the stage composited, which
        // screenshot_stage_to_content() needs on Wayland.
        for (const overlay of this._overlays)
            overlay.opacity = 0;
    }

    _showOverlay(brightness) {
        const monitors = this._monitorManager.getMonitors();
        if (!monitors || monitors.length === 0) {
            this._hideOverlay();
            return;
        }

        if (this._overlayGroup === null) {
            this._overlayGroup = new St.Widget({ name: 'soft-brightness-plus-overlay' });
            Shell.util_set_hidden_from_pick(this._overlayGroup, true);
            global.stage.add_child(this._overlayGroup);
        }
        if (global.stage.get_last_child() !== this._overlayGroup)
            global.stage.set_child_above_sibling(this._overlayGroup, null);

        const sig = JSON.stringify(monitors.map(m => [m.x, m.y, m.width, m.height]));
        if (sig !== this._overlaySig) {
            this._destroyOverlayActors();
            for (const m of monitors) {
                const overlay = new St.Widget({
                    style: 'background-color: rgba(0,0,0,1);',
                });
                overlay.set_position(m.x, m.y);
                overlay.set_size(m.width, m.height);
                this._overlayGroup.add_child(overlay);
                this._overlays.push(overlay);
            }
            this._overlaySig = sig;
            this._logger.log_debug('_showOverlay(): created ' + this._overlays.length + ' overlay(s)');
        }

        const opacity = Math.round((1.0 - brightness) * 255);
        for (const overlay of this._overlays)
            overlay.opacity = opacity;

        // A fullscreen window that is unredirected bypasses the compositor
        // and would not be dimmed.
        this._preventUnredirect();
    }

    _destroyOverlayActors() {
        this._overlays.forEach(overlay => overlay.destroy());
        this._overlays = [];
        this._overlaySig = null;
    }

    _hideOverlay() {
        this._destroyOverlayActors();
        this._overlayGroup?.destroy();
        this._overlayGroup = null;
        this._allowUnredirect();
    }

    _preventUnredirect() {
        if (this._unredirectPrevented)
            return;
        // In GS 48, *_unredirect_for_display functions were moved to global compositor.
        if (global.compositor.disable_unredirect !== undefined)
            global.compositor.disable_unredirect();
        else
            Meta.disable_unredirect_for_display(global.display);
        this._unredirectPrevented = true;
    }

    _allowUnredirect() {
        if (!this._unredirectPrevented)
            return;
        // In GS 48, *_unredirect_for_display functions were moved to global compositor.
        if (global.compositor.enable_unredirect !== undefined)
            global.compositor.enable_unredirect();
        else
            Meta.enable_unredirect_for_display(global.display);
        this._unredirectPrevented = false;
    }

    _showShader(brightness) {
        this._currentBrightness = brightness;

        const monitorRects = this._getShaderMonitorRects();
        if (monitorRects === null) {
            this._hideShader();
            return;
        }

        const targets = [
            ...global.stage.get_children().filter(c =>
                c !== global.window_group && c !== this._overlayGroup),
            ...global.get_window_actors(),
        ];

        // Dragging a prefs slider calls show() many times a second with the
        // same values.
        const sig = brightness + '/' + JSON.stringify(monitorRects);
        if (sig === this._lastShowSig &&
            this._shaderTargets.length === targets.length &&
            this._shaderTargets.every((t, i) => t.actor === targets[i] && t.effect.enabled)) {
            return;
        }
        this._lastShowSig = sig;

        const existing = new Map(this._shaderTargets.map(t => [t.actor, t]));
        for (const target of this._shaderTargets) {
            if (!targets.includes(target.actor))
                this._removeShaderTarget(target);
        }
        this._shaderTargets = targets.map(actor => {
            const target = existing.get(actor);
            if (!target)
                return this._addShaderTarget(actor, brightness, monitorRects);
            target.effect.update(brightness, monitorRects);
            target.effect.enabled = true;
            return target;
        });
    }

    _hideShader() {
        this._currentBrightness = null;
        this._lastShowSig = null;
        this._shaderTargets.forEach(target => this._removeShaderTarget(target));
        this._shaderTargets = [];
    }

    // Returns the dimmed monitors as UV rects of the stage: [] means dim
    // everything, null means dim nothing.
    _getShaderMonitorRects() {
        const enabledMonitors = this._settings.get_string('monitors');
        if (enabledMonitors === 'all') return [];

        const monitors = this._monitorManager.getMonitors();
        if (!monitors || monitors.length === 0) return null;

        const sw = global.stage.width;
        const sh = global.stage.height;
        if (!sw || !sh) return null;

        return monitors.map(m => ({
            x: m.x / sw,
            y: m.y / sh,
            w: m.width / sw,
            h: m.height / sh,
        }));
    }
}

// Tracks which monitors are selected for dimming.
export class MonitorManager {
    constructor(logger, settings) {
        this._logger = logger;
        this._settings = settings;

        this._cancellable = null;
        this._retryTimeoutId = null;
        this._monitorsChangedConnection = null;
        this._displayConfigProxy = null;
        this._backendManager = null;
        this._monitorNames = null;
        this._changeHookFn = null;
    }

    enable() {
        this._cancellable = new Gio.Cancellable();
        this._backendManager = global.backend.get_monitor_manager();
        Utils.newDisplayConfig((proxy, error) => {
            if (error) {
                if (!isCancelled(error))
                    this._logger.log('Cannot get DisplayConfig: ' + error);
                return;
            }
            this._displayConfigProxy = proxy;
            this._on_monitors_change();
        }, this._cancellable);

        this._monitorsChangedConnection = Main.layoutManager.connect('monitors-changed', this._on_monitors_change.bind(this));
    }

    disable() {
        this._cancellable.cancel();
        this._cancellable = null;
        if (this._retryTimeoutId !== null) {
            GLib.source_remove(this._retryTimeoutId);
            this._retryTimeoutId = null;
        }
        Main.layoutManager.disconnect(this._monitorsChangedConnection);
        this._monitorsChangedConnection = null;

        this._displayConfigProxy = null;
        this._backendManager = null;
        this._monitorNames = null;
        this._changeHookFn = null;
    }

    setChangeHook(fn) {
        this._changeHookFn = fn;
    }

    // Returns null until the monitor names are known.
    getMonitors() {
        if (this._monitorNames === null)
            return null;

        const enabledMonitors = this._settings.get_string('monitors');
        if (enabledMonitors === 'all')
            return Main.layoutManager.monitors;

        const builtinMonitorName = this._settings.get_string('builtin-monitor');
        const wantBuiltin = enabledMonitors === 'built-in';
        return Main.layoutManager.monitors.filter((_monitor, i) =>
            (this._monitorNames[i] === builtinMonitorName) === wantBuiltin);
    }

    _on_monitors_change() {
        if (this._displayConfigProxy === null)
            return;
        Utils.getMonitorConfig(this._displayConfigProxy, (result, error) => {
            if (error) {
                if (isCancelled(error))
                    return;
                // Happens at startup in headless sessions, before the virtual
                // monitor is registered.
                this._logger.log('Cannot get monitor config, retrying: ' + error);
                if (this._retryTimeoutId !== null)
                    GLib.source_remove(this._retryTimeoutId);
                this._retryTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2000, () => {
                    this._retryTimeoutId = null;
                    this._on_monitors_change();
                    return GLib.SOURCE_REMOVE;
                });
                return;
            }
            const monitorNames = [];
            for (const [monitorName, connectorName] of result) {
                const monitorIndex = this._backendManager.get_monitor_for_connector(connectorName);
                this._logger.log_debug(`monitor "${monitorName}" on ${connectorName}, index ${monitorIndex}`);
                if (monitorIndex >= 0)
                    monitorNames[monitorIndex] = monitorName;
            }
            this._monitorNames = monitorNames;

            if (this._settings.get_string('builtin-monitor') === '' && monitorNames.length > 0) {
                // The settings callback runs the change hook.
                this._settings.set_string('builtin-monitor', monitorNames[Main.layoutManager.primaryIndex]);
                return;
            }

            if (this._changeHookFn !== null)
                this._changeHookFn();
        }, this._cancellable);
    }
}
