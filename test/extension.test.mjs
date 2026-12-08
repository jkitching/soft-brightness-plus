// SoftBrightnessExtension: keyboard shortcuts and the shortcut OSD.
// Runs against compat/gnome49.js by default (SBP_COMPAT=45 for the other).
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import Gio from './mocks/gio.mjs';
import Main from './mocks/main.mjs';
import St from './mocks/st.mjs';
import { makeSettings } from './mocks/settings-factory.mjs';
import SoftBrightnessExtension from '../src/extension.js';

const quietLogger = { log() {}, log_debug() {} };

// Only what the shortcut code touches; enable() needs the whole shell.
function makeExtension(settings = {}) {
    const ext = new SoftBrightnessExtension({ uuid: 'soft-brightness-plus@joelkitching.com' });
    ext._settings = makeSettings({ 'min-brightness': 0.1, ...settings });
    ext._logger = quietLogger;
    return ext;
}

const brightness = ext => ext._settings.get_double('current-brightness');

describe('keyboard shortcuts', () => {
    beforeEach(() => Main._reset());

    test('added while the overlay brightness is independent', () => {
        const ext = makeExtension();
        ext._syncKeybindings();
        assert.deepEqual([...Main.wm._bindings.keys()].sort(), ['brightness-down', 'brightness-up']);
        // A second sync doesn't add them twice (the mock throws if it does).
        ext._syncKeybindings();
    });

    test('not added while use-backlight is on', () => {
        const ext = makeExtension({ 'use-backlight': true });
        ext._syncKeybindings();
        assert.equal(Main.wm._bindings.size, 0);
    });

    test('removed while the screen is locked and added back on unlock', () => {
        const ext = makeExtension();
        ext._syncKeybindings();
        Main._state.locked = true;
        ext._syncKeybindings();
        assert.equal(Main.wm._bindings.size, 0);
        Main._state.locked = false;
        ext._syncKeybindings();
        assert.equal(Main.wm._bindings.size, 2);
    });

    test('removed when use-backlight is turned on', () => {
        const ext = makeExtension();
        ext._syncKeybindings();
        ext._settings.set_boolean('use-backlight', true);
        ext._syncKeybindings();
        assert.equal(Main.wm._bindings.size, 0);
    });
});

describe('brightness steps', () => {
    beforeEach(() => Main._reset());

    function press(ext, name) {
        ext._syncKeybindings();
        Main.wm._press(name);
    }

    test('steps by 5% and rounds onto the 5% grid', () => {
        const ext = makeExtension({ 'current-brightness': 0.83 });
        press(ext, 'brightness-up');
        assert.ok(Math.abs(brightness(ext) - 0.9) < 1e-9, `got ${brightness(ext)}`);
    });

    test('stops at 100%', () => {
        const ext = makeExtension({ 'current-brightness': 0.98 });
        press(ext, 'brightness-up');
        assert.equal(brightness(ext), 1);
    });

    test('stops at the minimum brightness', () => {
        const ext = makeExtension({ 'current-brightness': 0.12 });
        press(ext, 'brightness-down');
        assert.equal(brightness(ext), 0.1);
    });

    test('shows the OSD at the new level', () => {
        const ext = makeExtension({ 'current-brightness': 0.5 });
        press(ext, 'brightness-down');
        // Both lines end the call with (..., level, maxLevel).
        const level = Main.osdWindowManager._shown.at(-1).at(-2);
        assert.ok(Math.abs(level - 0.45) < 1e-9, `got ${level}`);
    });
});

describe('OSD tint', () => {
    let ext, icon;

    beforeEach(() => {
        Main._reset();
        St.Settings.get().accent_color = 'blue';
        icon = new St.Icon();
        Main.osdWindowManager._osdWindows = [{ _icon: icon }];
        ext = makeExtension({ 'current-brightness': 0.5 });
    });

    function showOurs() {
        ext._showOsd(0.5);
        // GNOME's OSD window sets the icon it was given.
        icon.gicon = Main.osdWindowManager._shown.at(-1).find(a => a instanceof Gio.ThemedIcon);
    }

    test("tints the extension's OSD icon with the accent colour", () => {
        showOurs();
        assert.equal(icon.style, 'color: -st-accent-color;');
    });

    test("clears the tint when GNOME shows its own brightness OSD", () => {
        showOurs();
        icon.gicon = Gio.Icon.new_for_string('display-brightness-symbolic');
        assert.equal(icon.style, null);
        showOurs();
        assert.equal(icon.style, 'color: -st-accent-color;');
    });

    test('falls back to the default blue before GNOME 47', () => {
        St.Settings.get().accent_color = undefined;
        showOurs();
        assert.equal(icon.style, 'color: #3584e4;');
    });

    test('disable() leaves the OSD icon unstyled and unwatched', () => {
        showOurs();
        ext._untintOsdIcons();
        assert.equal(icon.style, null);
        icon.gicon = new Gio.ThemedIcon({ name: 'display-brightness-symbolic', use_default_fallbacks: true });
        assert.equal(icon.style, null);
    });
});
