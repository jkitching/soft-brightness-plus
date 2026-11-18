// Test-only extension, installed only inside the e2e container.
//
// When /tmp/sbp-shot-trigger appears, takes a screenshot through
// Shell.Screenshot.screenshot_stage_to_content(), the call Print Screen's
// screenshot UI makes, and writes it to /tmp/sbp-shot.png. The extension
// under test patches that same method to hide its dimming, so this goes
// through the same path as a user's screenshot (issue #59).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const TRIGGER = '/tmp/sbp-shot-trigger';
const OUTPUT = '/tmp/sbp-shot.png';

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
            return GLib.SOURCE_CONTINUE;
        });
    }

    disable() {
        GLib.source_remove(this._pollId);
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
