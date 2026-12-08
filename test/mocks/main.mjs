// Mock for resource:///org/gnome/shell/ui/main.js
import StMock from './st.mjs';

const layoutManagerListeners = new Map();
let _listenerIdCounter = 1;

const mockStage = new StMock.Widget();
mockStage._parent = mockStage; // stage is its own parent for testing

const mockUiGroup = new StMock.Widget();
mockUiGroup.name = 'uiGroup';

export const _state = {
    monitors: [{ x: 0, y: 0, width: 1920, height: 1080 }],
    primaryIndex: 0,
    brightnessReady: false,
    sessionMode: 'user',
    locked: false,
};

const mockSlider = {
    _connections: [],
    value: 1.0,
    connect(signal, fn) {
        const id = _listenerIdCounter++;
        this._connections.push({ id, signal, fn });
        return id;
    },
    disconnect(id) {
        this._connections = this._connections.filter(c => c.id !== id);
    },
    block_signal_handler(_id) {},
    unblock_signal_handler(_id) {},
};

const mockBrightnessIndicator = {
    slider: mockSlider,
    _proxy: { Brightness: 80 },
    quickSettingsItems: [null], // set up below
};

const mockGridContainer = new StMock.Widget();
mockGridContainer.layout_manager = {
    child_set_property(_container, _child, _prop, _val) {},
};
mockGridContainer._parent = null;
mockGridContainer.get_parent = () => mockGridContainer._parent;

const mockBrightnessQuickSettingsItem = new StMock.Widget();
mockBrightnessQuickSettingsItem.get_parent = () => mockGridContainer;
mockBrightnessIndicator.quickSettingsItems[0] = mockBrightnessQuickSettingsItem;
mockGridContainer._children = [mockBrightnessQuickSettingsItem];

const mockQuickSettings = {
    _brightness: null, // set to { quickSettingsItems: [...] } when ready
    menu: {
        addItem(_item) {},
    },
};

// The real main.js is consumed via `import * as Main`, so everything the
// extension touches must be a NAMED export. The default export mirrors the
// same objects for tests that import the mock directly.
export const layoutManager = {
    get monitors() { return _state.monitors; },
    get primaryIndex() { return _state.primaryIndex; },
    connect(signal, fn) {
        const id = _listenerIdCounter++;
        layoutManagerListeners.set(id, { signal, fn });
        return id;
    },
    disconnect(id) {
        layoutManagerListeners.delete(id);
    },
    _fireMonitorsChanged() {
        for (const { signal, fn } of layoutManagerListeners.values()) {
            if (signal === 'monitors-changed') fn();
        }
    },
};

export const panel = {
    statusArea: {
        quickSettings: mockQuickSettings,
    },
};

export const sessionMode = {
    get currentMode() { return _state.sessionMode; },
    get isLocked() { return _state.locked; },
    connectObject() {},
    disconnectObject() {},
};

// GNOME 49+: globalScale is null when no monitor has a backlight.
export const brightnessManager = { globalScale: null };

// Records keybindings; _press(name) runs the handler like a key press.
export const wm = {
    _bindings: new Map(),
    addKeybinding(name, _settings, _flags, _modes, handler) {
        if (this._bindings.has(name))
            throw new Error(`${name} added twice`);
        this._bindings.set(name, handler);
    },
    removeKeybinding(name) { this._bindings.delete(name); },
    _press(name) { this._bindings.get(name)(); },
};

// Records OSD calls; tests put fake OSD windows in _osdWindows.
export const osdWindowManager = {
    _osdWindows: [],
    _shown: [],
    show(...args) { this._shown.push(args); },
    showAll(...args) { this._shown.push(args); },
};

export { mockUiGroup as uiGroup, mockStage as stage };

function _makeBrightnessReady() {
    mockQuickSettings._brightness = { quickSettingsItems: [mockBrightnessQuickSettingsItem] };
}

function _reset() {
    layoutManagerListeners.clear();
    _state.locked = false;
    brightnessManager.globalScale = null;
    wm._bindings.clear();
    osdWindowManager._osdWindows = [];
    osdWindowManager._shown = [];
    _state.monitors = [{ x: 0, y: 0, width: 1920, height: 1080 }];
    _state.primaryIndex = 0;
    mockQuickSettings._brightness = null;
    mockSlider.value = 1.0;
    mockSlider._connections = [];
    mockUiGroup._children = [];
    mockUiGroup._connections = [];
}

export default {
    uiGroup: mockUiGroup,
    layoutManager,
    panel,
    sessionMode,
    brightnessManager,
    wm,
    osdWindowManager,
    _state,

    // Test helpers
    _mockSlider: mockSlider,
    _mockBrightnessIndicator: mockBrightnessIndicator,
    _mockQuickSettings: mockQuickSettings,
    _mockGridContainer: mockGridContainer,
    _makeBrightnessReady,
    _reset,
};
