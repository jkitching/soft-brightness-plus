// Mock for gi://Meta
export default {
    // Leave CursorTracker.get_for_display defined (GS < 48 path)
    CursorTracker: {
        get_for_display(_display) {
            return {
                connect(_signal, _fn) { return 1; },
                disconnect(_id) {},
                get_sprite() { return null; },
                get_hot() { return [0, 0]; },
                inhibit_cursor_visibility() {},
                uninhibit_cursor_visibility() {},
            };
        },
    },
    KeyBindingFlags: { NONE: 0 },
    LaterType: { BEFORE_REDRAW: 1 },
    disable_unredirect_for_display(_display) {},
    enable_unredirect_for_display(_display) {},
};
