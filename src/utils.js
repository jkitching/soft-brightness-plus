// soft-brightness-plus - Control the display's brightness via an alpha channel.
// Copyright (C) 2019, 2021 Philippe Troin (F-i-f on Github)
// Copyright (C) 2023 Joel Kitching (jkitching on Github)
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

// The part of org.gnome.Mutter.DisplayConfig that is used.
const DisplayConfigInterface = `
<node>
  <interface name="org.gnome.Mutter.DisplayConfig">
    <method name="GetCurrentState">
      <arg name="serial" direction="out" type="u" />
      <arg name="monitors" direction="out" type="a((ssss)a(siiddada{sv})a{sv})" />
      <arg name="logical_monitors" direction="out" type="a(iiduba(ssss)a{sv})" />
      <arg name="properties" direction="out" type="a{sv}" />
    </method>
    <signal name="MonitorsChanged" />
  </interface>
</node>`;

const DisplayConfigProxy = Gio.DBusProxy.makeProxyWrapper(DisplayConfigInterface);

export function newDisplayConfig(callback, cancellable = null) {
    new DisplayConfigProxy(
        Gio.DBus.session,
        'org.gnome.Mutter.DisplayConfig',
        '/org/gnome/Mutter/DisplayConfig',
        callback,
        cancellable
    );
}

// Calls back with [[displayName, connector], ...] for the physical monitors.
export function getMonitorConfig(displayConfigProxy, callback, cancellable = null) {
    // GetResources is deprecated and crashes mutter on cold boot (GNOME 46+).
    displayConfigProxy.GetCurrentStateRemote((result, error) => {
        if (error) {
            callback(null, error);
            return;
        }
        const monitors = result[1].map(([[connector], _modes, props]) => {
            const displayName = props['display-name']?.unpack() || `Monitor on output ${connector}`;
            return [displayName, connector];
        });
        callback(monitors, null);
    }, cancellable);
}

// Wraps object[fname] so that preHook runs before it and postHook after it,
// and returns a function that restores the original.
//
// If preHook returns a Promise, the original runs once it resolves. If the
// original returns a Promise, postHook runs once it settles: since GS 46,
// Gio._promisify keeps its own reference to the _finish method, so the end
// of an async call can't be hooked by patching _finish.
export function patchFunction(object, fname, preHook, postHook) {
    const saved = object[fname];
    object[fname] = function (...args) {
        const runSaved = () => {
            const result = saved.apply(this, args);
            if (result instanceof Promise)
                return result.finally(() => postHook(fname));
            postHook(fname);
            return result;
        };
        const preResult = preHook(fname);
        if (preResult instanceof Promise)
            return preResult.then(runSaved, e => {
                postHook(fname);
                throw e;
            });
        return runSaved();
    };
    return () => {
        object[fname] = saved;
    };
}
