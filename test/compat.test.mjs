// compat/gnome45.js and gnome49.js: reading and setting the backlight, and
// showing the brightness OSD, on each GNOME line.
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import Main from './mocks/main.mjs';
import * as Compat45 from '../src/compat/gnome45.js';
import * as Compat49 from '../src/compat/gnome49.js';

// GNOME 45-48 read the backlight from the brightness indicator's D-Bus proxy.
function setProxyBrightness(value) {
    Main._mockQuickSettings._brightness = {
        quickSettingsItems: [{ _proxy: { Brightness: value } }],
    };
}

describe('compat/gnome45.js backlight', () => {
    beforeEach(() => Main._reset());

    test('no brightness indicator yet: no backlight', () => {
        assert.equal(Compat45.getBacklight(), null);
    });

    test('Brightness is -1 without a backlight', () => {
        setProxyBrightness(-1);
        assert.equal(Compat45.getBacklight(), null);
    });

    test('Brightness is null until gnome-settings-daemon is up, not 0%', () => {
        setProxyBrightness(null);
        assert.equal(Compat45.getBacklight(), null);
    });

    test('reads the percentage as 0 to 1', () => {
        setProxyBrightness(80);
        assert.equal(Compat45.getBacklight(), 0.8);
    });

    test('sets a rounded percentage', () => {
        setProxyBrightness(80);
        Compat45.setBacklight(0.554);
        assert.equal(Main._mockQuickSettings._brightness.quickSettingsItems[0]._proxy.Brightness, 55);
    });

    test('leaves the proxy alone while Brightness is null', () => {
        setProxyBrightness(null);
        Compat45.setBacklight(0.5);
        assert.equal(Main._mockQuickSettings._brightness.quickSettingsItems[0]._proxy.Brightness, null);
    });

    test('OSD goes to every monitor through show(-1, ...)', () => {
        Compat45.showBrightnessOsd('icon', 0.4);
        assert.deepEqual(Main.osdWindowManager._shown, [[-1, 'icon', null, 0.4, 1]]);
    });
});

describe('compat/gnome49.js backlight', () => {
    beforeEach(() => Main._reset());

    test('globalScale is null when no monitor has a backlight', () => {
        assert.equal(Compat49.getBacklight(), null);
        assert.doesNotThrow(() => Compat49.setBacklight(0.5));
    });

    test('reads and sets globalScale', () => {
        Main.brightnessManager.globalScale = { value: 0.4 };
        assert.equal(Compat49.getBacklight(), 0.4);
        Compat49.setBacklight(0.7);
        assert.equal(Main.brightnessManager.globalScale.value, 0.7);
    });

    test('OSD goes to every monitor through showAll()', () => {
        Compat49.showBrightnessOsd('icon', 0.4);
        assert.deepEqual(Main.osdWindowManager._shown, [['icon', null, 0.4, 1]]);
    });
});
