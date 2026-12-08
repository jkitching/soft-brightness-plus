import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const m = (f) => pathToFileURL(path.join(__dirname, 'mocks', f)).href;

const MAP = {
    'gi://GLib':    m('glib.mjs'),
    'gi://Gio':     m('gio.mjs'),
    'gi://Cogl':    m('cogl.mjs'),
    'gi://GObject': m('gobject.mjs'),
    'gi://Clutter': m('clutter.mjs'),
    'gi://Meta':    m('meta.mjs'),
    'gi://Shell':   m('shell.mjs'),
    'gi://St':      m('st.mjs'),
    'system':       m('system.mjs'),
    'resource:///org/gnome/shell/misc/config.js':          m('config.mjs'),
    'resource:///org/gnome/shell/ui/main.js':              m('main.mjs'),
    'resource:///org/gnome/shell/ui/pointerWatcher.js':    m('pointer-watcher.mjs'),
    'resource:///org/gnome/shell/ui/quickSettings.js':     m('quick-settings.mjs'),
    'resource:///org/gnome/shell/extensions/extension.js': m('extension-base.mjs'),
};

// src/ has no compat.js: the build copies src/compat/gnome45.js or
// gnome49.js into the zip under that name. Tests pick one with
// SBP_COMPAT=45|49 (default 49).
const SRC = pathToFileURL(path.join(__dirname, '..', 'src') + path.sep).href;
const COMPAT = pathToFileURL(path.join(__dirname, '..', 'src', 'compat',
    `gnome${process.env.SBP_COMPAT ?? '49'}.js`)).href;

export async function resolve(specifier, context, nextResolve) {
    if (MAP[specifier]) {
        return { shortCircuit: true, url: MAP[specifier] };
    }
    if (specifier === './compat.js' && context.parentURL?.startsWith(SRC)) {
        return { shortCircuit: true, url: COMPAT };
    }
    return nextResolve(specifier, context);
}
