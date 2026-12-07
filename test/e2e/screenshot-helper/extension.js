// Test-only extension, installed only inside the e2e container.
//
// When /tmp/sbp-shot-trigger appears, takes a screenshot through
// Shell.Screenshot.screenshot_stage_to_content(), the call Print Screen's
// screenshot UI makes, and writes it to /tmp/sbp-shot.png. The extension
// under test patches that same method to hide its dimming, so this goes
// through the same path as a user's screenshot (issue #59).
//
// When /tmp/sbp-probe-trigger appears, runs the command written in it and
// writes the OSD state to /tmp/sbp-probe.out as "<icon colour> <level>
// <visible>":
//   key-down       press Ctrl+BrightnessDown (the extension's shortcut)
//   gnome-osd <l>  show GNOME's own brightness OSD at level l, the way the
//                  shell does for hardware brightness changes

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const TRIGGER = '/tmp/sbp-shot-trigger';
const OUTPUT = '/tmp/sbp-shot.png';
const PROBE_TRIGGER = '/tmp/sbp-probe-trigger';
const PROBE_OUTPUT = '/tmp/sbp-probe.out';
const BRIGHTNESS_DOWN = 0x1008ff03;

export default class ScreenshotHelper extends Extension {
    enable() {
        this._pollId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            const trigger = Gio.File.new_for_path(TRIGGER);
            if (trigger.query_exists(null)) {
                trigger.delete(null);
                this._shoot().catch(e => {
                    console.error(`sbp-screenshot-helper: ${e}`);
                    GLib.file_set_contents(`${OUTPUT}.err`, String(e));
                });
            }
            const probe = Gio.File.new_for_path(PROBE_TRIGGER);
            if (probe.query_exists(null)) {
                const [, bytes] = probe.load_contents(null);
                probe.delete(null);
                this._probe(new TextDecoder().decode(bytes).trim()).catch(e => {
                    console.error(`sbp-screenshot-helper: ${e}`);
                    GLib.file_set_contents(PROBE_OUTPUT, `error ${e}`);
                });
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    disable() {
        GLib.source_remove(this._pollId);
        this._keyboard = null;
    }

    async _probe(command) {
        const [name, arg] = command.split(' ');
        if (name === 'key-down') {
            this._pressCtrl(BRIGHTNESS_DOWN);
        } else if (name === 'gnome-osd') {
            const icon = Gio.Icon.new_for_string('display-brightness-symbolic');
            const level = Number(arg);
            const osd = Main.osdWindowManager;
            if (Main.brightnessManager) {
                // GNOME 49+: misc/brightnessManager.js
                const levels = {};
                Main.layoutManager.monitors.forEach((_m, i) => (levels[i] = {level}));
                osd.show(icon, null, levels);
            } else {
                // GNOME 45-48: gnome-settings-daemon's ShowOSD D-Bus call
                osd.show(-1, icon, null, level, 1);
            }
        } else {
            throw new Error(`unknown probe command: ${command}`);
        }
        await new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
            resolve();
            return GLib.SOURCE_REMOVE;
        }));
        const w = Main.osdWindowManager._osdWindows[0];
        const color = w._icon.get_theme_node().get_foreground_color().to_string();
        const level = Math.round(w._level.value * 100) / 100;
        GLib.file_set_contents(PROBE_OUTPUT, `${color} ${level} ${w.visible}`);
    }

    _pressCtrl(keyval) {
        const backend = global.stage.context?.get_backend?.() ?? Clutter.get_default_backend();
        this._keyboard ??= backend.get_default_seat().create_virtual_device(
            Clutter.InputDeviceType.KEYBOARD_DEVICE);
        const time = () => global.get_current_time() * 1000;
        for (const [key, state] of [
            [Clutter.KEY_Control_L, Clutter.KeyState.PRESSED],
            [keyval, Clutter.KeyState.PRESSED],
            [keyval, Clutter.KeyState.RELEASED],
            [Clutter.KEY_Control_L, Clutter.KeyState.RELEASED],
        ])
            this._keyboard.notify_keyval(time(), key, state);
    }

    async _shoot() {
        // Both calls are promisified by the shell's ui/screenshot.js.
        const shooter = new Shell.Screenshot();
        const [content, scale] = await shooter.screenshot_stage_to_content();
        const stream = Gio.MemoryOutputStream.new_resizable();
        await Shell.Screenshot.composite_to_stream(
            content.get_texture(), 0, 0, -1, -1, scale, null, 0, 0, 1, stream);
        stream.close(null);
        GLib.file_set_contents(OUTPUT, stream.steal_as_bytes().toArray());
    }
}
