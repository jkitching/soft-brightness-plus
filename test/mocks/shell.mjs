// Mock for gi://Shell
export const _mockScreenshotProto = {
    screenshot: function(..._args) { return Promise.resolve(); },
    screenshot_area: function(..._args) { return Promise.resolve(); },
    screenshot_finish: function(..._args) {},
    screenshot_area_finish: function(..._args) {},
    // screenshot_stage_to_content intentionally absent to test conditional
};

function Screenshot() {}
Screenshot.prototype = _mockScreenshotProto;

export default {
    Screenshot,
    ActionMode: { NORMAL: 1, OVERVIEW: 2, POPUP: 4 },
    util_set_hidden_from_pick(_actor, _hidden) {},
};
