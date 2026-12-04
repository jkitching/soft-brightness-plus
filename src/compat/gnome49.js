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

// GNOME 49 to 51. The build copies this file or gnome45.js into the zip as
// compat.js; everything that differs between the two lives here.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export const STAGE_CHILD_ADDED = 'child-added';
export const STAGE_CHILD_REMOVED = 'child-removed';

export function getCursorTracker() {
    return global.backend.get_cursor_tracker();
}

export function getDefaultSeat() {
    return global.stage.context.get_backend().get_default_seat();
}

export function disableUnredirect() {
    global.compositor.disable_unredirect();
}

export function enableUnredirect() {
    global.compositor.enable_unredirect();
}

// Backlight brightness from 0 to 1, or null when there is no backlight
// (globalScale is null when no monitor has one).
export function getBacklight() {
    return Main.brightnessManager.globalScale?.value ?? null;
}

export function setBacklight(value) {
    const scale = Main.brightnessManager.globalScale;
    if (scale)
        scale.value = value;
}

// Shows the brightness OSD with a level from 0 to 1 on every monitor.
export function showBrightnessOsd(level) {
    const icon = new Gio.ThemedIcon({name: 'display-brightness-symbolic'});
    Main.osdWindowManager.showAll(icon, null, level, 1);
}

// Hides the system cursor while the extension draws its own.
export class CursorHider {
    constructor(cursorTracker) {
        this._cursorTracker = cursorTracker;
    }

    hide() {
        this._cursorTracker.inhibit_cursor_visibility();
    }

    show() {
        this._cursorTracker.uninhibit_cursor_visibility();
    }
}

// Calls fn at most once per frame while the pointer moves. GNOME 51 removed
// ui/pointerWatcher.js; this follows the cursor tracker like the magnifier.
export function addPointerWatch(cursorTracker, fn) {
    const laters = global.compositor.get_laters();
    const owner = {};
    let laterId = 0;
    cursorTracker.connectObject('position-invalidated', () => {
        if (laterId)
            return;
        laterId = laters.add(Meta.LaterType.BEFORE_REDRAW, () => {
            laterId = 0;
            fn();
            return GLib.SOURCE_REMOVE;
        });
    }, owner);
    return {
        remove: () => {
            cursorTracker.disconnectObject(owner);
            if (laterId)
                laters.remove(laterId);
        },
    };
}

// Texture pixels per logical pixel of a theme cursor on a stage view with
// this scale: mutter loads Xcursor images at the scale rounded up, while
// GNOME 51 renders SVG cursors (St.Cursor) at the exact scale.
export function themeCursorScale(viewScale) {
    return svgCursorTheme() ? viewScale : Math.ceil(viewScale);
}

// St.Cursor looks for icons/<theme>/cursors_scalable/<cursor>/metadata.json
// in the data dirs, then in the shell's resources, and otherwise falls back
// to Xcursor (gnome-shell's src/st/st-cursor.c). Cached per theme, since
// cursor-changed fires on every frame of an animated cursor.
let svgTheme = {name: null, svg: false};

function svgCursorTheme() {
    if (St.Cursor === undefined)
        return false;

    const name = Meta.prefs_get_cursor_theme();
    if (name !== svgTheme.name) {
        const path = `icons/${name}/cursors_scalable/default/metadata.json`;
        const svg = [GLib.get_user_data_dir(), ...GLib.get_system_data_dirs()]
            .map(dir => Gio.File.new_for_path(`${dir}/${path}`))
            .concat(Gio.File.new_for_uri(`resource:///org/gnome/shell/cursor-theme/${path}`))
            .some(file => file.query_exists(null));
        svgTheme = {name, svg};
    }
    return svgTheme.svg;
}
