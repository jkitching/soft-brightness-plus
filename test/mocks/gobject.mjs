// Mock for gi://GObject
//
// GJS runs both constructor(...args) and _init(...args) on construction,
// so classes may do their setup in either. Wrap the class to match.
function wireInit(klass) {
    if (typeof klass.prototype._init !== 'function') return klass;
    return class extends klass {
        constructor(...args) {
            super(...args);
            this._init(...args);
        }
    };
}

export default {
    registerClass(classInfo, klass) {
        if (typeof classInfo === 'function') return wireInit(classInfo); // single-arg form
        return wireInit(klass);
    },
    Object: class GObject {
        constructor() {}
        // GJS-style classes chain up with super._init()
        _init() {}
    },
};
