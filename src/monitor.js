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

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import Gio from 'gi://Gio';
import * as Utils from './utils.js';

function isCancelled(error) {
    return error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
}

// Monitor change handling
export class MonitorManager {
    constructor(logger, settings) {
        this._logger = logger;
        this._settings = settings;

        this._cancellable = null;
        this._displayConfigProxy = null;
        this._backendManager = null;
        this._monitorNames = null;
        this._changeHookFn = null;
    }

    enable() {
        this._logger.log_debug('_enableMonitor2ing()');
        this._backendManager = global.backend.get_monitor_manager();
        this._cancellable = new Gio.Cancellable();
        Utils.newDisplayConfig((proxy, error) => {
            if (error) {
                if (!isCancelled(error))
                    this._logger.log('newDisplayConfig() callback: Cannot get Display Config: ' + error);
                return;
            }
            this._logger.log_debug('newDisplayConfig() callback');
            this._displayConfigProxy = proxy;
            this._on_monitors_change();
        }, this._cancellable);

        Main.layoutManager.connectObject('monitors-changed', this._on_monitors_change.bind(this), this);
    }

    disable() {
        this._logger.log_debug('_disableMonitor2ing()');

        Main.layoutManager.disconnectObject(this);

        // Pending D-Bus replies call back with a CANCELLED error.
        this._cancellable.cancel();
        this._cancellable = null;

        this._displayConfigProxy = null;
        this._backendManager = null;
        this._monitorNames = null;
        this._changeHookFn = null;
    }

    setChangeHook(fn) {
        this._changeHookFn = fn;
    }

    setPostCallback(callback) {
        this._postCallback = callback;
    }

    getMonitors() {
        if (this._monitorNames == null) {
            this._logger.log_debug('getMonitors(): _monitorNames not ready yet, returning null');
            return null;
        }

        const enabledMonitors = this._settings.get_string('monitors');
        let monitors;
        this._logger.log_debug('_showOverlays(): enabledMonitors="' + enabledMonitors + '"');
        if (enabledMonitors == 'all') {
            monitors = Main.layoutManager.monitors;
        } else if (enabledMonitors == 'built-in' || enabledMonitors == 'external') {
            const builtinMonitorName = this._settings.get_string('builtin-monitor');
            this._logger.log_debug('_showOverlays(): builtinMonitorName="' + builtinMonitorName + '"');
            monitors = [];
            for (let i = 0; i < Main.layoutManager.monitors.length; i++) {
                if ((enabledMonitors == 'built-in' && this._monitorNames[i] == builtinMonitorName) ||
                    (enabledMonitors == 'external' && this._monitorNames[i] != builtinMonitorName)) {
                    monitors.push(Main.layoutManager.monitors[i]);
                }
            }
        } else {
            this._logger.log('_showOverlays(): Unhandled "monitors" setting = ' + enabledMonitors);
            return null;
        }
        return monitors;
    }

    _on_monitors_change() {
        if (this._displayConfigProxy == null) {
            this._logger.log_debug('_on_monitors_change(): skipping run as the proxy hasn\'t been set up yet.');
            return;
        }
        this._logger.log_debug('_on_monitors_change()');
        Utils.getMonitorConfig(this._displayConfigProxy, (result, error) => {
            if (error) {
                if (!isCancelled(error))
                    this._logger.log('_on_monitors_change(): cannot get Monitor Config: ' + error);
                return;
            }
            const monitorNames = [];
            for (let i = 0; i < result.length; i++) {
                const [monitorName, connectorName] = result[i];
                const monitorIndex = this._backendManager.get_monitor_for_connector(connectorName);
                this._logger.log_debug('_on_monitors_change(): monitor="' + monitorName + '", connector="' + connectorName + '", index=' + monitorIndex);
                if (monitorIndex >= 0) {
                    monitorNames[monitorIndex] = monitorName;
                }
            }
            this._monitorNames = monitorNames;

            const builtinMonitorName = this._settings.get_string('builtin-monitor');

            // Older versions took monitor names from GetResources, whose
            // display-name is the connector (e.g. "HDMI-1").
            const renamed = result.find(([, connectorName]) => connectorName === builtinMonitorName);
            if (renamed) {
                this._logger.log('_on_monitors_change(): builtin monitor "' + builtinMonitorName + '" is now "' + renamed[0] + '"');
                this._settings.set_string('builtin-monitor', renamed[0]);
                return;
            }

            // Auto-detect builtin monitor if not set
            if ((builtinMonitorName == '' || builtinMonitorName == null) && monitorNames.length > 0) {
                const detectedBuiltin = monitorNames[Main.layoutManager.primaryIndex];
                this._logger.log_debug('_on_monitors_change(): auto-detecting builtin monitor: ' + detectedBuiltin);
                this._settings.set_string('builtin-monitor', detectedBuiltin);
                // The settings callback will trigger _on_brightness_change, so return early
                return;
            }

            if (this._changeHookFn !== null) {
                this._changeHookFn();
            }
        }, this._cancellable);
    }
}
