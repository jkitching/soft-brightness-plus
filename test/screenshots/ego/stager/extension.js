// Screenshot-only helper for test/screenshots-ego.sh.
//
// Once Soft Brightness Plus is enabled, opens Quick Settings with GNOME's
// brightness slider at 80% and the overlay slider at 50%, captures the
// screen to /out/menu.png, then shows the extension's shortcut OSD at 50%
// and captures /out/osd.png. The geometry of both (in screenshot pixels)
// goes to /out/geometry.env for the host to cut them out. /out/done or
// /out/error marks the end.
//
// The container has no backlight, so GNOME hides its own slider; it is
// forced visible here to show it as it looks on a laptop.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const UUID = 'soft-brightness-plus@joelkitching.com';
const OUT = '/out';

const sleep = ms => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    resolve();
    return GLib.SOURCE_REMOVE;
}));

function findByClass(actor, name) {
    for (const child of actor.get_children()) {
        if (child.constructor.name === name)
            return child;
        const found = findByClass(child, name);
        if (found)
            return found;
    }
    return null;
}

function write(name, text) {
    GLib.file_set_contents(`${OUT}/${name}`, text);
}

// Captures the stage the way Print Screen does and returns the ratio of
// screenshot pixels to stage coordinates.
async function shoot(path) {
    const shooter = new Shell.Screenshot();
    const [content, scale] = await shooter.screenshot_stage_to_content();
    const stream = Gio.MemoryOutputStream.new_resizable();
    await Shell.Screenshot.composite_to_stream(
        content.get_texture(), 0, 0, -1, -1, scale, null, 0, 0, 1, stream);
    stream.close(null);
    GLib.file_set_contents(path, stream.steal_as_bytes().toArray());
    return scale;
}

// Stage position, size and top-left corner radius of an actor.
function measure(actor) {
    const [x, y] = actor.get_transformed_position();
    const [w, h] = actor.get_transformed_size();
    // Theme lengths are already multiplied by St's own scale factor.
    const stScale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
    const r = actor.get_theme_node().get_border_radius(St.Corner.TOPLEFT) / stScale;
    return {x, y, w, h, r};
}

// PREFIX_X=.. lines for geometry.env, in screenshot pixels.
function envLines(prefix, m, scale) {
    return Object.entries(m)
        .map(([k, n]) => `${prefix}_${k.toUpperCase()}=${Math.round(n * scale)}\n`).join('');
}

export default class EgoStager extends Extension {
    enable() {
        this._run().then(() => write('done', '')).catch(e => {
            console.error(`sbp-ego-stager: ${e}\n${e.stack}`);
            write('error', `${e}\n${e.stack}`);
        });
    }

    disable() {
    }

    async _run() {
        let ext = null;
        for (let i = 0; i < 120 && !ext?._settings; i++) {
            ext = Main.extensionManager.lookup(UUID)?.stateObj;
            await sleep(500);
        }
        if (!ext?._settings)
            throw new Error(`${UUID} did not enable`);
        if (typeof ext._showOsd !== 'function')
            throw new Error('this build has no shortcut OSD (_showOsd)');
        // The overlay slider is added after a short delay.
        await sleep(3000);

        Main.overview.hide();
        Main.messageTray.bannerBlocked = true;
        for (const source of Main.messageTray.getSources())
            source.destroy();
        ext._settings.set_double('current-brightness', 0.5);

        const qs = Main.panel.statusArea.quickSettings;
        const gnomeItem = findByClass(qs.menu.box, 'BrightnessItem');
        if (!gnomeItem)
            throw new Error("GNOME's BrightnessItem not found in Quick Settings");
        const showGnomeSlider = () => {
            gnomeItem.visible = true;
            gnomeItem.slider.value = 0.8;
        };
        showGnomeSlider();
        qs.menu.open();
        await sleep(1500);
        // GNOME re-syncs the item on open; set it again.
        showGnomeSlider();
        await sleep(500);
        const menu = measure(qs.menu.box);
        const scale = await shoot(`${OUT}/menu.png`);
        const panelHeight = Math.round(Main.panel.height * scale);

        qs.menu.close();
        await sleep(500);
        ext._showOsd(0.5);
        const osdWindow = Main.osdWindowManager._osdWindows[0];
        for (const w of Main.osdWindowManager._osdWindows) {
            // Keep it on screen while capturing.
            if (w._hideTimeoutId) {
                GLib.source_remove(w._hideTimeoutId);
                w._hideTimeoutId = 0;
            }
        }
        await sleep(800);
        const osd = measure(osdWindow._hbox);
        await shoot(`${OUT}/osd.png`);

        write('geometry.env', `SCALE=${scale}\nPANEL_H=${panelHeight}\n` +
            envLines('MENU', menu, scale) + envLines('OSD', osd, scale));
    }
}
