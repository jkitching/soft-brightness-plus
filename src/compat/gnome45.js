// soft-brightness-plus - Control the display's brightness via an alpha channel.
// Copyright (C) 2026 Joel Kitching (jkitching on Github)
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

// GNOME 45 to 48. The build copies this file or gnome49.js into the zip as
// compat.js; everything that differs between the two lives here.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PointerWatcher from 'resource:///org/gnome/shell/ui/pointerWatcher.js';

// In GS 46, Clutter.Container's actor-added/removed became child-added/removed.
const containerSignals = Clutter.Container !== undefined;
export const STAGE_CHILD_ADDED = containerSignals ? 'actor-added' : 'child-added';
export const STAGE_CHILD_REMOVED = containerSignals ? 'actor-removed' : 'child-removed';

export function getCursorTracker() {
    // In GS 48, CursorTracker.get_for_display was moved to global.backend.get_cursor_tracker.
    return global.backend.get_cursor_tracker !== undefined
        ? global.backend.get_cursor_tracker()
        : Meta.CursorTracker.get_for_display(global.display);
}

export function getDefaultSeat() {
    return Clutter.get_default_backend().get_default_seat();
}

export function disableUnredirect() {
    // In GS 48, *_unredirect_for_display functions were moved to global compositor.
    if (global.compositor.disable_unredirect !== undefined)
        global.compositor.disable_unredirect();
    else
        Meta.disable_unredirect_for_display(global.display);
}

export function enableUnredirect() {
    // In GS 48, *_unredirect_for_display functions were moved to global compositor.
    if (global.compositor.enable_unredirect !== undefined)
        global.compositor.enable_unredirect();
    else
        Meta.enable_unredirect_for_display(global.display);
}

function brightnessProxy() {
    return Main.panel.statusArea.quickSettings._brightness?.quickSettingsItems[0]._proxy;
}

// Backlight brightness from 0 to 1, or null when there is no backlight.
// Brightness is -1 without a backlight and null until gnome-settings-daemon
// owns the name.
function backlightPercent() {
    const percent = brightnessProxy()?.Brightness;
    return typeof percent === 'number' && percent >= 0 ? percent : null;
}

export function getBacklight() {
    const percent = backlightPercent();
    return percent !== null ? percent / 100 : null;
}

export function setBacklight(value) {
    if (backlightPercent() !== null)
        brightnessProxy().Brightness = Math.round(value * 100);
}

// Shows the brightness OSD with a level from 0 to 1 on every monitor
// (monitor index -1).
export function showBrightnessOsd(level) {
    const icon = new Gio.ThemedIcon({name: 'display-brightness-symbolic'});
    Main.osdWindowManager.show(-1, icon, null, level, 1);
}

// Hides the system cursor while the extension draws its own. Mutter shows
// it again on pointer events, so it is hidden again on visibility-changed.
export class CursorHider {
    constructor(cursorTracker) {
        this._cursorTracker = cursorTracker;
    }

    hide() {
        this._cursorTracker.set_pointer_visible(false);
        this._cursorTracker.connectObject('visibility-changed', () => {
            if (this._cursorTracker.get_pointer_visible())
                this._cursorTracker.set_pointer_visible(false);
        }, this);
    }

    show() {
        this._cursorTracker.disconnectObject(this);
        this._cursorTracker.set_pointer_visible(true);
    }
}

export function addPointerWatch(_cursorTracker, fn) {
    return PointerWatcher.getPointerWatcher().addWatch(1000 / 60, fn);
}

// Texture pixels per logical pixel of a theme cursor on a stage view with
// this scale: mutter loads Xcursor images at the scale rounded up.
export function themeCursorScale(viewScale) {
    return Math.ceil(viewScale);
}
