// Mock for gi://Gio
export const _displayConfigCallbacks = [];

const mockProxyInstance = {
    GetResourcesRemote: null, // set per-test
};

// Gio.ThemedIcon: equal() compares names and the fallback flag, which is
// what tells GNOME's own brightness icon apart from the extension's.
class ThemedIcon {
    constructor({ name, use_default_fallbacks = false }) {
        this.name = name;
        this.use_default_fallbacks = use_default_fallbacks;
    }
    equal(other) {
        return other instanceof ThemedIcon && other.name === this.name &&
            other.use_default_fallbacks === this.use_default_fallbacks;
    }
}

export default {
    DBus: { session: {} },
    ThemedIcon,
    Icon: { new_for_string: name => new ThemedIcon({ name }) },

    DBusProxy: {
        makeProxyWrapper(_xml) {
            return function ProxyClass(_bus, _name, _path, callback) {
                _displayConfigCallbacks.push({ callback, proxy: mockProxyInstance });
                // Don't call callback immediately; tests control timing
            };
        },
    },

    _mockProxy: mockProxyInstance,

    _fireDisplayConfigCallback(error = null) {
        for (const { callback, proxy } of _displayConfigCallbacks) {
            callback(error ? null : proxy, error);
        }
    },

    _reset() {
        _displayConfigCallbacks.length = 0;
        mockProxyInstance.GetResourcesRemote = null;
    },
};
