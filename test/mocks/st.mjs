// Mock for gi://St
import Clutter from './clutter.mjs';

class Widget extends Clutter.Actor {
    insert_child_at_index(child, idx) {
        this._children.splice(idx, 0, child);
        child._parent = this;
    }
}

class Label extends Widget {
    constructor(props = {}) {
        super();
        this.style = props.style || '';
        this.text = props.text || '';
    }
    set_position(x, y) { this._position = [x, y]; }
    set_width(w) { this._width = w; }
    set_height(h) { this._height = h; }
}

// St.Icon with gicon notifications, as GObject's connectObject delivers them.
class Icon extends Widget {
    constructor(props = {}) {
        super();
        this.style = null;
        this._gicon = props.gicon ?? null;
        this._objectConnections = [];
    }
    get gicon() { return this._gicon; }
    set gicon(icon) {
        this._gicon = icon;
        this._notify('notify::gicon');
    }
    connectObject(...args) {
        const owner = args.pop();
        for (let i = 0; i < args.length; i += 2)
            this._objectConnections.push({ signal: args[i], fn: args[i + 1], owner });
    }
    disconnectObject(owner) {
        this._objectConnections = this._objectConnections.filter(c => c.owner !== owner);
    }
    destroy() { this._notify('destroy'); }
    _notify(signal) {
        for (const c of [...this._objectConnections]) {
            if (c.signal === signal) c.fn(this);
        }
    }
}

// accent_color is undefined before GNOME 47; tests set it.
const settings = { accent_color: undefined };
const Settings = { get: () => settings };

export default { Widget, Label, Icon, Settings };
