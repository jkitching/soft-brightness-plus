// Screenshot-only helper for test/screenshots.sh.
//
// Once Soft Brightness Plus is enabled:
// 1. opens Quick Settings with GNOME's brightness slider at 80% and the
//    overlay slider at 50% and captures the screen to /out/menu.png;
// 2. shows the extension's shortcut OSD at 50% and captures /out/osd.png;
// 3. opens the preferences window and captures it to /out/prefs.png.
// The geometry of the menu and OSD (in screenshot pixels) goes to
// /out/geometry.env for the host to cut them out. /out/done or /out/error
// marks the end.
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
// Logical height of the preferences window in the README image.
const PREFS_HEIGHT = 1080;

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
async function shootStage(path) {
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

// Captures a window as its actor draws it, with the client-side shadow
// and transparent rounded corners. (Shell.Screenshot.screenshot_window
// does the same but refuses to run here on GNOME 51.)
async function shootWindow(win, path) {
    const content = win.get_compositor_private().paint_to_content(null);
    const stream = Gio.MemoryOutputStream.new_resizable();
    await Shell.Screenshot.composite_to_stream(
        content.get_texture(), 0, 0, -1, -1, 1, null, 0, 0, 1, stream);
    stream.close(null);
    GLib.file_set_contents(path, stream.steal_as_bytes().toArray());
}

// PREFIX_X=.. lines for geometry.env, in screenshot pixels.
function envLines(prefix, m, scale) {
    return Object.entries(m)
        .map(([k, n]) => `${prefix}_${k.toUpperCase()}=${Math.round(n * scale)}\n`).join('');
}

export default class EgoStager extends Extension {
    enable() {
        this._run().then(() => write('done', '')).catch(e => {
            console.error(`sbp-screenshot-stager: ${e}\n${e.stack}`);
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

        const {scale, panelHeight, menu} = await this._quickSettings();
        const osd = await this._osd(ext);
        write('geometry.env', `SCALE=${scale}\nPANEL_H=${panelHeight}\n` +
            envLines('MENU', menu, scale) + envLines('OSD', osd, scale));
        await this._prefs();
    }

    async _quickSettings() {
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
        const scale = await shootStage(`${OUT}/menu.png`);
        qs.menu.close();
        await sleep(500);
        return {scale, panelHeight: Math.round(Main.panel.height * scale), menu};
    }

    async _osd(ext) {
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
        await shootStage(`${OUT}/osd.png`);
        Main.osdWindowManager.hideAll();
        return osd;
    }

    async _prefs() {
        // What the Extensions app does through org.gnome.Shell.Extensions.
        Main.extensionManager.openExtensionPrefs(UUID, '', {});
        let win = null;
        for (let i = 0; i < 60 && !win; i++) {
            await sleep(500);
            win = global.get_window_actors().map(a => a.meta_window)
                .find(w => w.get_title()?.includes('Soft Brightness'));
        }
        if (!win)
            throw new Error('the preferences window did not open');
        Main.overview.hide();
        Main.activateWindow(win);
        // Wait until it is placed; a resize before that is ignored.
        for (let i = 0; i < 40 && win.get_frame_rect().width === 0; i++)
            await sleep(250);
        // Tall enough to show every group without scrolling (the default
        // height shows about half).
        const area = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex);
        const frame = win.get_frame_rect();
        const height = Math.min(PREFS_HEIGHT, area.height);
        win.move_resize_frame(true, frame.x, area.y + Math.floor((area.height - height) / 2),
            frame.width, height);
        // Let it lay out and draw.
        await sleep(2000);
        await shootWindow(win, `${OUT}/prefs.png`);
    }
}
