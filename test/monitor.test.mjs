// MonitorManager: monitor names from DisplayConfig.GetCurrentState and the
// built-in monitor setting.
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import Main from './mocks/main.mjs';
import { makeSettings } from './mocks/settings-factory.mjs';
import { MonitorManager } from '../src/monitor.js';
import { getMonitorConfig } from '../src/utils.js';

const quietLogger = { log() {}, log_debug() {} };

// GetCurrentState's physical monitors: [[connector, vendor, product,
// serial], modes, props]; display-name is a GVariant.
function monitor(connector, displayName) {
    const props = displayName === undefined ? {} : { 'display-name': { unpack: () => displayName } };
    return [[connector, 'VND', 'Product', '0'], [], props];
}

// Like gjs, rejects anything after the callback that isn't a cancellable
// (null included).
function proxyWith(monitors) {
    return {
        GetCurrentStateRemote(callback, ...rest) {
            if (rest.some(arg => !(arg instanceof FakeCancellable)))
                throw new Error('Argument 1 of method GetCurrentState is object');
            callback([0, monitors, [], {}], null);
        },
    };
}

class FakeCancellable {}

describe('getMonitorConfig', () => {
    test('pairs display names with connectors', () => {
        let got;
        getMonitorConfig(proxyWith([monitor('eDP-1', 'Built-in display'), monitor('HDMI-1', 'Dell U2720Q')]), m => (got = m));
        assert.deepEqual(got, [['Built-in display', 'eDP-1'], ['Dell U2720Q', 'HDMI-1']]);
    });

    test('names a monitor after its connector when it has no display-name', () => {
        let got;
        getMonitorConfig(proxyWith([monitor('DP-2')]), m => (got = m));
        assert.deepEqual(got, [['Monitor on output DP-2', 'DP-2']]);
    });

    test('works without a cancellable, as the preferences call it', () => {
        let got;
        assert.doesNotThrow(() => getMonitorConfig(proxyWith([monitor('eDP-1', 'Built-in display')]), m => (got = m)));
        assert.deepEqual(got, [['Built-in display', 'eDP-1']]);
    });

    test('passes a cancellable on', () => {
        let got;
        getMonitorConfig(proxyWith([monitor('eDP-1', 'Built-in display')]), m => (got = m), new FakeCancellable());
        assert.deepEqual(got, [['Built-in display', 'eDP-1']]);
    });

    test('passes D-Bus errors on', () => {
        const proxy = { GetCurrentStateRemote: cb => cb(null, new Error('no mutter')) };
        let got;
        getMonitorConfig(proxy, (m, e) => (got = [m, e?.message]));
        assert.deepEqual(got, [null, 'no mutter']);
    });
});

describe('built-in monitor setting', () => {
    const connectors = { 'eDP-1': 0, 'HDMI-1': 1 };

    function managerWith(builtin) {
        const settings = makeSettings({ 'builtin-monitor': builtin });
        const manager = new MonitorManager(quietLogger, settings);
        manager._displayConfigProxy = proxyWith([monitor('eDP-1', 'Built-in display'), monitor('HDMI-1', 'Dell U2720Q')]);
        manager._backendManager = { get_monitor_for_connector: c => connectors[c] ?? -1 };
        manager._cancellable = new FakeCancellable();
        return { manager, settings };
    }

    beforeEach(() => Main._reset());

    test('a name saved by older versions (the connector) becomes the display name', () => {
        const { manager, settings } = managerWith('eDP-1');
        manager._on_monitors_change();
        assert.equal(settings.get_string('builtin-monitor'), 'Built-in display');
    });

    test('an unset built-in monitor defaults to the primary monitor', () => {
        const { manager, settings } = managerWith('');
        manager._on_monitors_change();
        assert.equal(settings.get_string('builtin-monitor'), 'Built-in display');
    });

    test('a current name is kept and the change hook runs', () => {
        const { manager, settings } = managerWith('Dell U2720Q');
        let hooked = false;
        manager.setChangeHook(() => (hooked = true));
        manager._on_monitors_change();
        assert.equal(settings.get_string('builtin-monitor'), 'Dell U2720Q');
        assert.ok(hooked);
        assert.deepEqual(manager._monitorNames, ['Built-in display', 'Dell U2720Q']);
    });
});
