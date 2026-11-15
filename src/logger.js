// soft-brightness-plus - Control the display's brightness via an alpha channel.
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

import GLib from 'gi://GLib';
import System from 'system';

export class Logger {
    constructor(title, metadata, packageVersion) {
        this._title = title;
        this._metadata = metadata;
        this._packageVersion = packageVersion;

        this._firstLog = true;
        this._debug = false;
    }

    log(text) {
        if (this._firstLog) {
            this._firstLog = false;
            const gjsVersion = [
                Math.floor(System.version / 10000),
                Math.floor(System.version / 100) % 100,
                System.version % 100,
            ].join('.');
            this.log(`version ${this._metadata['version']} / git ${this._metadata['vcs_revision']}` +
                ` on GNOME Shell ${this._packageVersion} / gjs ${gjsVersion}` +
                ` / ${GLib.getenv('XDG_SESSION_TYPE')}`);
        }
        console.log(`${this._title}: ${text}`);
    }

    log_debug(text) {
        if (this._debug)
            this.log(text);
    }

    set_debug(debug) {
        this._debug = debug;
    }

    get_debug() {
        return this._debug;
    }
}
