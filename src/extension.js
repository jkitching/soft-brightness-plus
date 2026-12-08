// soft-brightness-plus - Control the display's brightness via an alpha channel.
// Copyright (C) 2019-2022 Philippe Troin (F-i-f on Github)
// Copyright (C) 2022-2026 Joel Kitching (jkitching on Github)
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

import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Config from 'resource:///org/gnome/shell/misc/config.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import * as Compat from './compat.js';
import * as Logger from './logger.js';
import {CursorManager} from './cursor.js';
import {IndicatorManager} from './indicator.js';
import {MonitorManager} from './monitor.js';
import {OverlayManager} from './overlay.js';
import {ScreenshotManager} from './screenshot.js';

// Keyboard shortcuts move the brightness in 5% steps.
const BRIGHTNESS_STEPS = 20;

export default class SoftBrightnessExtension extends Extension {
    constructor(...args) {
        super(...args);

        // Set/destroyed by enable/disable
        this._settings = null;
        this._logger = null;
        this._monitorManager = null;
        this._overlayManager = null;
        this._cursorManager = null;
        this._indicatorManager = null;
        this._screenshotManager = null;
        this._keybindingsAdded = false;
        this._osdIcon = null;
        this._tintedOsdIcons = new Set();
    }

    // Base functionality: set-up and tear down logger, settings and debug setting monitoring
    enable() {
        this._settings = this.getSettings();
        this._logger = new Logger.Logger('soft-brightness-plus', this.metadata, Config.PACKAGE_VERSION);
        this._logger.set_debug(this._settings.get_boolean('debug'));
        this._logger.log_debug('enable(), session mode = ' + Main.sessionMode.currentMode);
        this._logger.logVersion();

        this._monitorManager = new MonitorManager(this._logger, this._settings);
        this._overlayManager = new OverlayManager(this._logger, this._settings, this._monitorManager);
        this._cursorManager = new CursorManager(this._logger, this._settings, this._overlayManager);
        this._indicatorManager = new IndicatorManager(this._logger, this._settings);
        this._screenshotManager = new ScreenshotManager(this._logger);

        this._monitorManager.setChangeHook(() => {
            this._overlayManager.resetSize();
            this._on_brightness_change(true);
        });

        this._cursorManager.setChangeHook(() => {
            this._on_brightness_change(true);
        });

        this._screenshotManager.setPreCaptureHook(() => {
            // Without notify=false, the change hook re-runs
            // _on_brightness_change(), which toggles unredirection right before
            // the capture; on GNOME 45 and 46 that gives a transparent
            // screenshot (#59).
            this._cursorManager.setActive(false, false);
            this._overlayManager.hideOverlays(false);
        });

        this._screenshotManager.setPostCaptureHook(() => {
            this._cursorManager.setActive(true);
            this._on_brightness_change(false);
        });

        this._monitorManager.enable();
        this._overlayManager.enable();
        this._cursorManager.enable();
        this._indicatorManager.enable();
        this._screenshotManager.enable();

        this._enableSettingsMonitoring();

        Main.sessionMode.connectObject('updated', () => this._syncKeybindings(), this);
        this._syncKeybindings();

        this._logger.log_debug('Extension enabled');
    }

    disable() {
        // "unlock-dialog" is in session-modes so the brightness stays the same
        // on the lock screen; the extension stays enabled while it is shown.
        this._logger.log_debug('disable(), session mode = ' + Main.sessionMode.currentMode);

        this._monitorManager.disable();
        this._cursorManager.disable();
        this._overlayManager.disable();
        this._indicatorManager.disable();
        this._screenshotManager.disable();

        this._disableSettingsMonitoring();

        Main.sessionMode.disconnectObject(this);
        this._removeKeybindings();
        this._untintOsdIcons();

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

    // Settings monitoring
    _enableSettingsMonitoring() {
        this._logger.log_debug('_enableSettingsMonitoring()');

        this._settings.connectObject(
            'changed::min-brightness', () => this._on_brightness_change(false),
            'changed::current-brightness', () => this._on_brightness_change(false),
            'changed::monitors', () => this._on_brightness_change(true),
            'changed::builtin-monitor', () => this._on_brightness_change(true),
            'changed::use-backlight', () => {
                this._syncKeybindings();
                this._on_brightness_change(true);
            },
            'changed::prevent-unredirect', () => this._on_brightness_change(true),
            'changed::debug', () => this._on_debug_change(),
            this);
    }

    _disableSettingsMonitoring() {
        this._logger.log_debug('_disableSettingsMonitoring()');
        this._settings.disconnectObject(this);
    }

    // The shortcuts adjust the overlay brightness, so they are only added
    // while it is controlled independently (use-backlight off). They are
    // removed while the screen is locked and added back on unlock.
    _syncKeybindings() {
        if (Main.sessionMode.isLocked || this._settings.get_boolean('use-backlight')) {
            this._removeKeybindings();
            return;
        }
        if (this._keybindingsAdded)
            return;

        const add = (name, steps) => Main.wm.addKeybinding(name, this._settings,
            Meta.KeyBindingFlags.NONE,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP,
            () => this._adjustBrightness(steps / BRIGHTNESS_STEPS));
        add('brightness-up', 1);
        add('brightness-down', -1);
        this._keybindingsAdded = true;
    }

    _removeKeybindings() {
        if (!this._keybindingsAdded)
            return;
        Main.wm.removeKeybinding('brightness-up');
        Main.wm.removeKeybinding('brightness-down');
        this._keybindingsAdded = false;
    }

    // Moves by one step and rounds to a multiple of the step, within
    // [min-brightness, 1].
    _adjustBrightness(delta) {
        const current = this._getBrightnessLevel();
        const stepped = Math.round((current + delta) * BRIGHTNESS_STEPS) / BRIGHTNESS_STEPS;
        const value = Math.max(this._settings.get_double('min-brightness'), Math.min(1, stepped));
        this._logger.log_debug(`_adjustBrightness(${delta}): ${current} -> ${value}`);
        this._storeBrightnessLevel(value);
        this._showOsd(value);
    }

    // Shows GNOME's brightness OSD with the icon tinted like the overlay
    // slider in Quick Settings, so it isn't mistaken for the backlight OSD.
    // GNOME has no API to style the OSD, so this styles the icon of each OSD
    // window and clears it as soon as the window shows a different icon.
    _showOsd(level) {
        // With fallbacks, this never equals GNOME's own brightness icon, so
        // St.Icon notifies gicon when one replaces the other.
        this._osdIcon ??= new Gio.ThemedIcon({
            name: 'display-brightness-symbolic',
            use_default_fallbacks: true,
        });
        Compat.showBrightnessOsd(this._osdIcon, level);
        for (const osdWindow of Main.osdWindowManager._osdWindows ?? []) {
            const icon = osdWindow?._icon;
            if (!(icon instanceof St.Icon) || this._tintedOsdIcons.has(icon))
                continue;
            this._tintedOsdIcons.add(icon);
            icon.connectObject(
                'notify::gicon', () => this._tintOsdIcon(icon),
                'destroy', () => this._tintedOsdIcons.delete(icon),
                this);
            this._tintOsdIcon(icon);
        }
    }

    _tintOsdIcon(icon) {
        // In GS 47, St gained the system accent colour.
        const color = St.Settings.get().accent_color !== undefined
            ? '-st-accent-color' : '#3584e4';
        icon.style = icon.gicon?.equal(this._osdIcon) ? `color: ${color};` : null;
    }

    _untintOsdIcons() {
        for (const icon of this._tintedOsdIcons) {
            icon.disconnectObject(this);
            icon.style = null;
        }
        this._tintedOsdIcons.clear();
        this._osdIcon = null;
    }

    _on_brightness_change(force) {
        let curBrightness = this._getBrightnessLevel();
        const minBrightness = this._settings.get_double('min-brightness');

        this._logger.log_debug('_on_brightness_change: current-brightness=' + curBrightness + ', min-brightness=' + minBrightness);
        if (curBrightness < minBrightness) {
            curBrightness = minBrightness;
            this._storeBrightnessLevel(minBrightness);
            return;
        }
        if (curBrightness >= 1) {
            this._overlayManager.hideOverlays(false);
            this._cursorManager.setActive(false);
        } else {
            this._overlayManager.showOverlays(curBrightness, force);
            // Only activate cursor if overlays were successfully created
            this._cursorManager.setActive(this._overlayManager.initialized());
        }
    }

    // With use-backlight, the backlight (0 to 1) is the brightness value
    // store; otherwise, or without a backlight, the extension setting.
    _storeBrightnessLevel(value) {
        if (this._settings.get_boolean('use-backlight')) {
            const scale = Math.min(100, Math.round(value * 100.0)) / 100.0;
            this._logger.log_debug('_storeBrightnessLevel(' + value + ') by backlight -> ' + scale);
            Compat.setBacklight(scale);
        }

        // Always store current-brightness value so that when use-backlight is
        // disabled, there is no jarring shift in the overlay brightness.
        this._logger.log_debug('_storeBrightnessLevel(' + value + ') by setting');
        this._settings.set_double('current-brightness', value);
    }

    _getBrightnessLevel() {
        const backlight = this._settings.get_boolean('use-backlight') ? Compat.getBacklight() : null;
        if (backlight !== null) {
            this._logger.log_debug('_getBrightnessLevel() by backlight = ' + backlight);
            return backlight;
        }
        const brightness = this._settings.get_double('current-brightness');
        this._logger.log_debug('_getBrightnessLevel() by setting = ' + brightness);
        return brightness;
    }
}
