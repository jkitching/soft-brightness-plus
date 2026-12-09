// soft-brightness-plus - Control the display's brightness via an alpha channel.
// Copyright (C) 2023-2026 Joel Kitching (jkitching on Github)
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

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';

import * as Compat from './compat.js';

// Calls fn at most once per frame while the pointer moves, before that
// frame is painted, so the clone is drawn where the pointer is in the same
// frame (like the magnifier in GNOME 51, which removed ui/pointerWatcher.js).
// ui/pointerWatcher.js polled on a 16 ms timer instead: the clone was a
// frame behind the pointer and moved at no more than 62.5 Hz (#26).
function addPointerWatch(cursorTracker, fn) {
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

// Texture pixels per logical pixel of the cursor sprite (#36). Client
// cursors report it through get_scale(). Theme cursors are loaded at
// compat.js's scale once mutter shows them, but stay at scale 1 when created
// while the real cursor is hidden; pick whichever fits the cursor size.
function spriteScale(cursorTracker, sprite) {
    const clientScale = cursorTracker.get_scale();
    if (clientScale !== 1)
        return 1 / clientScale;

    const [x, y] = global.get_pointer();
    const view = global.stage.peek_stage_views().find(v =>
        x >= v.layout.x && x < v.layout.x + v.layout.width &&
        y >= v.layout.y && y < v.layout.y + v.layout.height);
    const scale = Compat.themeCursorScale(view?.get_scale() ?? 1);
    const size = Meta.prefs_get_cursor_size();
    const width = sprite.get_width();
    return Math.abs(width / scale - size) < Math.abs(width - size) ? scale : 1;
}

// Based on ui/magnifier.js; draws the sprite at its logical size.
export const MouseSpriteContent = GObject.registerClass({
    Implements: [Clutter.Content],
}, class MouseSpriteContent extends GObject.Object {
    _init() {
        super._init();
        this._texture = null;
        this._scale = 1;
    }

    get scale() {
        return this._scale;
    }

    vfunc_get_preferred_size() {
        if (!this._texture)
            return [false, 0, 0];

        return [true,
            this._texture.get_width() / this._scale,
            this._texture.get_height() / this._scale];
    }

    vfunc_paint_content(actor, node, _paintContext) {
        if (!this._texture)
            return;

        let [minFilter, magFilter] = actor.get_content_scaling_filters();
        let textureNode = new Clutter.TextureNode(this._texture,
            null, minFilter, magFilter);
        textureNode.set_name('SoftBrightnessPlusMouseSpriteContent');
        node.add_child(textureNode);

        textureNode.add_rectangle(actor.get_content_box());
    }

    get texture() {
        return this._texture;
    }

    setSprite(coglTexture, scale) {
        if (this._texture === coglTexture && this._scale === scale)
            return;

        const resized = !this._texture || !coglTexture || this._scale !== scale ||
            this._texture.get_width() !== coglTexture.get_width() ||
            this._texture.get_height() !== coglTexture.get_height();
        this._texture = coglTexture;
        this._scale = scale;
        this.invalidate();
        if (resized)
            this.invalidate_size();
    }
});

// Cursor handling
export class CursorManager {
    constructor(logger, settings, overlayManager) {
        this._logger = logger;
        this._settings = settings;
        this._overlayManager = overlayManager;

        // Set by setChangeHook
        this._changeHookFn = null;

        // State trackers
        this._active = false;
        this._cloned = false;

        // Set/destroyed by enable/disable
        this._enableTimeoutId = null;
        this._cloneMouseSetting = null;

        // Set/destroyed by _enableCloningMouse/_disableCloningMouse
        this._cursorTracker = null;
        this._cursorSprite = null;
        this._cursorActor = null;
        this._cursorHider = null;
        this._cursorWatch = null;
        this._spriteLater = 0;
        this._lastSprite = undefined;
        this._lastSpriteKey = null;

        // Set/destroyed by _hideSystemCursor/_showSystemCursor
        this._cursorUnfocusInhibited = false;
        this._cursorHidden = false;
    }

    setChangeHook(fn) {
        this._changeHookFn = fn;
    }

    enable() {
        // First 500ms: For some reason, starting the mouse cloning at this
        // stage fails when gnome-shell is restarting on x11 and the mouse
        // listener doesn't receive any events.  Adding a small delay before
        // starting the whole mouse cloning business helps.
        this._enableTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            this._enableTimeoutId = null;
            this._enable();
            return GLib.SOURCE_REMOVE;
        });
    }

    _enable() {
        this._cloneMouseSetting = this._settings.get_boolean('clone-mouse');
        this.setActive(true);
        this._settings.connectObject(
            'changed::clone-mouse', this._on_clone_mouse_change.bind(this), this);
    }

    setActive(active, notify = true) {
        this._active = active;
        this._update(notify);
    }

    _update(notify = true) {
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

        if (notify && this._changeHookFn !== null) {
            this._changeHookFn();
        }
    }

    disable() {
        if (this._enableTimeoutId !== null) {
            GLib.source_remove(this._enableTimeoutId);
            this._enableTimeoutId = null;
        }
        this._changeHookFn = null;
        this._settings.disconnectObject(this);
        this.setActive(false);
    }


    _on_clone_mouse_change() {
        const cloneMouse = this._settings.get_boolean('clone-mouse');
        if (cloneMouse === this._cloneMouseSetting) {
            this._logger.log_debug('_on_clone_mouse_change(): no setting change, no change');
            return;
        }
        if (cloneMouse) {
            // Starting to clone mouse
            this._logger.log_debug('_on_clone_mouse_change(): starting mouse cloning');
            this._cloneMouseSetting = true;
            this._update();
        } else {
            this._logger.log_debug('_on_clone_mouse_change(): stopping mouse cloning');
            this._cloneMouseSetting = false;
            this._update();
        }
    }

    _enableCloningMouse() {
        this._logger.log_debug('_enableCloningMouse()');

        this._cursorTracker = Compat.getCursorTracker();
        this._cursorHider = new Compat.CursorHider(this._cursorTracker);

        this._cursorSprite = new Clutter.Actor({ request_mode: Clutter.RequestMode.CONTENT_SIZE });
        this._cursorSprite.content = new MouseSpriteContent();

        this._cursorActor = new Clutter.Actor();
        this._cursorActor.add_child(this._cursorSprite);
        this._lastSprite = undefined;
        this._lastSpriteKey = null;

        if (this._cursorWatch == null) {
            this._overlayManager.addActor(this._cursorActor);
            this._cursorTracker.connectObject(
                'cursor-changed', () => this._updateMouseSprite(true),
                'visibility-changed', () => this._updateMouseSprite(false),
                this);
            this._cursorWatch = addPointerWatch(this._cursorTracker, this._updateMousePosition.bind(this));

            this._updateMouseSprite();
            this._updateMousePosition();

            // get_sprite() can be null until mutter has prepared the cursor,
            // with no cursor-changed after that; retry for up to 60 frames.
            if (!this._cursorSprite.content.texture) {
                let frames = 60;
                const laters = global.compositor.get_laters();
                this._spriteLater = laters.add(Meta.LaterType.BEFORE_REDRAW, () => {
                    this._updateMouseSprite();
                    if (this._cursorSprite.content.texture || --frames === 0) {
                        this._spriteLater = 0;
                        return GLib.SOURCE_REMOVE;
                    }
                    return GLib.SOURCE_CONTINUE;
                });
            }
        }

        this._hideSystemCursor();
    }

    _disableCloningMouse() {
        if (this._cursorWatch != null) {
            this._logger.log_debug('_stopCloningMouse()');

            this._cursorWatch.remove();
            this._cursorWatch = null;

            if (this._spriteLater) {
                global.compositor.get_laters().remove(this._spriteLater);
                this._spriteLater = 0;
            }

            this._cursorTracker.disconnectObject(this);

            this._overlayManager.removeActor(this._cursorActor);
        }

        this._showSystemCursor();

        this._logger.log_debug('_disableCloningMouse()');

        this._cursorTracker = null;
        this._cursorSprite.destroy();
        this._cursorSprite = null;
        this._cursorActor.destroy();
        this._cursorActor = null;
        this._cursorHider = null;
    }

    _updateMousePosition() {
        const [x, y] = global.get_pointer();
        this._cursorActor.set_position(x, y);
    }

    // On GNOME 45 to 48, mutter shows the real cursor again on every pointer
    // motion and Compat.CursorHider hides it, so visibility-changed fires on
    // each move; it skips the update while the sprite looks the same.
    // cursor-changed always updates: the texture may be reused with new
    // contents (animated cursors).
    _updateMouseSprite(changed = true) {
        const sprite = this._cursorTracker.get_sprite();
        const [xHot, yHot] = this._cursorTracker.get_hot();
        const key = `${xHot},${yHot},${this._cursorTracker.get_scale()}`;
        if (!changed && sprite === this._lastSprite && key === this._lastSpriteKey)
            return;
        this._lastSprite = sprite;
        this._lastSpriteKey = key;

        if (sprite) {
            this._cursorSprite.content.setSprite(sprite, spriteScale(this._cursorTracker, sprite));
            this._cursorSprite.show();
        } else {
            this._cursorSprite.hide();
        }

        // The hotspot is in texture pixels too.
        const scale = this._cursorSprite.content.scale;
        this._cursorSprite.set({
            translation_x: -xHot / scale,
            translation_y: -yHot / scale,
        });
    }

    _showSystemCursor() {
        const seat = Compat.getDefaultSeat();

        if (this._cursorUnfocusInhibited) {
            seat.uninhibit_unfocus();
            this._cursorUnfocusInhibited = false;
        }

        if (this._cursorHidden) {
            this._cursorHidden = false;
            this._cursorHider.show();
        }
    }

    _hideSystemCursor() {
        const seat = Compat.getDefaultSeat();

        if (!this._cursorUnfocusInhibited) {
            seat.inhibit_unfocus();
            this._cursorUnfocusInhibited = true;
        }

        if (!this._cursorHidden) {
            this._cursorHidden = true;
            this._cursorHider.hide();
        }
    }
}
