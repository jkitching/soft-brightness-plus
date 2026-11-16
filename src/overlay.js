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

import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

// Core functions to show & hide overlays
export class OverlayManager {
    constructor(logger, settings, monitorManager) {
        this._logger = logger;
        this._settings = settings;
        this._monitorManager = monitorManager;

        this._overlays = null;
        this._actorGroup = null;
        this._actorAddedConnection = null;
        this._actorRemovedConnection = null;
    }

    enable() {
        this._actorGroup = new St.Widget({ name: 'soft-brightness-plus-overlays' });
        this.resetSize();
        Shell.util_set_hidden_from_pick(this._actorGroup, true);
        global.stage.add_child(this._actorGroup);

        // In GS 45, use of "actor" was renamed to "child".
        const clutterContainer = Clutter.Container !== undefined;
        this._actorAddedConnection = global.stage.connect(
            clutterContainer ? 'actor-added' : 'child-added',
            this._restackOverlays.bind(this),
        );
        this._actorRemovedConnection = global.stage.connect(
            clutterContainer ? 'actor-removed' : 'child-removed',
            this._restackOverlays.bind(this),
        );
    }

    disable() {
        global.stage.disconnect(this._actorAddedConnection);
        global.stage.disconnect(this._actorRemovedConnection);

        this._actorAddedConnection = null;
        this._actorRemovedConnection = null;

        this.hideOverlays(true);
        this._overlays = null;

        global.stage.remove_child(this._actorGroup);
        this._actorGroup.destroy();
        this._actorGroup = null;
    }

    resetSize() {
        this._actorGroup.set_size(global.screen_width, global.screen_height);
    }

    initialized() {
        return this._overlays !== null && this._overlays.length > 0;
    }

    addActor(actor) {
        this._actorGroup.add_child(actor);
    }

    removeActor(actor) {
        // If we have already destroyed the actor group, its child actors
        // are already gone too.
        if (this._actorGroup) {
            this._actorGroup.remove_child(actor);
        }
    }

    _restackOverlays() {
        this._logger.log_debug('_restackOverlays()');
        this._actorGroup.get_parent().set_child_above_sibling(this._actorGroup, null);
        if (this._overlays !== null) {
            for (let i = 0; i < this._overlays.length; i++) {
                this._actorGroup.set_child_above_sibling(this._overlays[i], null);
            }
        }
    }

    showOverlays(brightness, force) {
        this._logger.log_debug('_showOverlays(' + brightness + ', ' + force + ')');
        if (this._overlays == null || force) {
            const monitors = this._monitorManager.getMonitors();
            if (monitors == null) {
                this._logger.log_debug('_showOverlays(): monitors not ready yet, skipping');
                return;
            }
            if (force) {
                this.hideOverlays(false);
            }
            const preventUnredirect = this._settings.get_string('prevent-unredirect');
            switch (preventUnredirect) {
                case 'always':
                case 'when-correcting':
                    this._preventUnredirect();
                    break;
                case 'never':
                    this._allowUnredirect();
                    break;
                default:
                    this._logger.log('_showOverlays(): Unexpected prevent-unredirect="' + preventUnredirect + '"');
                    break;
            }

            this._overlays = [];
            for (let i = 0; i < monitors.length; i++) {
                const monitor = monitors[i];
                this._logger.log_debug('Create overlay #' + i + ': ' + monitor.width + 'x' + monitor.height + '@' + monitor.x + ',' + monitor.y);
                const overlay = new St.Label({
                    style: 'border-radius: 0px; background-color: rgba(0,0,0,1);',
                    text: '',
                });
                overlay.set_position(monitor.x, monitor.y);
                overlay.set_width(monitor.width);
                overlay.set_height(monitor.height);

                this._actorGroup.add_child(overlay);
                this._overlays.push(overlay);
            }
        }

        const opacity = (1.0 - brightness) * 255;
        for (let i = 0; i < this._overlays.length; i++) {
            this._logger.log_debug('_showOverlay(): set opacity ' + opacity + ' on overlay #' + i);
            this._overlays[i].opacity = opacity;
        }
    }

    hideOverlays(forceUnpreventUnredirect) {
        if (this._overlays != null) {
            this._logger.log_debug('_hideOverlays(): drop overlays, count=' + this._overlays.length);
            for (let i = 0; i < this._overlays.length; i++) {
                this._actorGroup.remove_child(this._overlays[i]);
            }
            this._overlays = null;
        }

        let preventUnredirect = this._settings.get_string('prevent-unredirect');
        if (forceUnpreventUnredirect) {
            preventUnredirect = 'never';
        }
        switch (preventUnredirect) {
            case 'always':
                this._preventUnredirect();
                break;
            case 'when-correcting':
            case 'never':
                this._allowUnredirect();
                break;
            default:
                this._logger.log('_hideOverlays(): Unexpected prevent-unredirect="' + preventUnredirect + '"');
                break;
        }
    }

    _preventUnredirect() {
        if (!this._unredirectPrevented) {
            this._logger.log_debug('_preventUnredirect(): disabling unredirects, prevent-unredirect=' + this._settings.get_string('prevent-unredirect'));
            // In GS 48, *_unredirect_for_display functions were moved to global compositor.
            global.compositor.disable_unredirect !== undefined
              ? global.compositor.disable_unredirect()
              : Meta.disable_unredirect_for_display(global.display);
            this._unredirectPrevented = true;
        }
    }

    _allowUnredirect() {
        if (this._unredirectPrevented) {
            this._logger.log_debug('_allowUnredirect(): enabling unredirects, prevent-unredirect=' + this._settings.get_string('prevent-unredirect'));
            // In GS 48, *_unredirect_for_display functions were moved to global compositor.
            global.compositor.enable_unredirect !== undefined
              ? global.compositor.enable_unredirect()
              : Meta.enable_unredirect_for_display(global.display);
            this._unredirectPrevented = false;
        }
    }
}
