// Test-only extension, installed only inside the perf bench container
// (test/e2e/perf-bench.sh).
//
// When /tmp/sbp-perf-trigger appears, reads "<motion|idle> <seconds>" from
// it, moves a virtual pointer in a circle (motion) or leaves it alone
// (idle) for that long; clip and still are motion and idle that also
// measure the redraw clips, which costs CPU, and writes what the stage did meanwhile to
// /tmp/sbp-perf.out as one JSON object:
//   frames         stage views painted (one per view per frame)
//   paintedPx      stage pixels inside the redraw clips, summed (16 px tiles)
//   fullFrames     view paints whose clip covered the whole view
//   cpuMs          gnome-shell CPU time (all threads, so llvmpipe too)
//   paintMs        main-thread time between before-paint and after-paint
//   cloneFrames    frames painted while the extension's cursor clone exists
//   cloneLagFrames those of them that showed the clone away from the pointer
//   cloneLagPx     the clone's distance from the pointer, summed over them
//   motions        virtual pointer events sent
//   posInvalidated / visChanged / cursorChanged  cursor tracker signals

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Mtk from 'gi://Mtk';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const TRIGGER = '/tmp/sbp-perf-trigger';
const OUTPUT = '/tmp/sbp-perf.out';
const MOTION_INTERVAL_MS = 4;

function cpuMs() {
    const [, bytes] = GLib.file_get_contents('/proc/self/stat');
    const stat = new TextDecoder().decode(bytes);
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    // utime and stime, fields 14 and 15 of stat(5), in clock ticks.
    return (Number(fields[11]) + Number(fields[12])) * 10;
}

// Mtk.Region's get_rectangle() and get_extents() return structs that GJS
// can't read (null or a crash), but contains_rectangle() works. Returns the
// clip's area within the view, rounded up to TILE-pixel tiles, or null
// without Mtk.Region (GNOME 45's clip is a cairo region).
const TILE = 16;

function regionArea(region, layout) {
    if (!region || typeof region.contains_rectangle !== 'function')
        return null;
    const rect = (x, y, w, h) => new Mtk.Rectangle({x, y, width: w, height: h});
    const OUT = Mtk.RegionOverlap.OUT, IN = Mtk.RegionOverlap.IN;
    const {x, y, width, height} = layout;
    const whole = region.contains_rectangle(rect(x, y, width, height));
    if (whole === OUT)
        return 0;
    if (whole === IN)
        return width * height;
    let area = 0;
    for (let ty = y; ty < y + height; ty += TILE) {
        const h = Math.min(TILE, y + height - ty);
        if (region.contains_rectangle(rect(x, ty, width, h)) === OUT)
            continue;
        for (let tx = x; tx < x + width; tx += TILE) {
            const w = Math.min(TILE, x + width - tx);
            if (region.contains_rectangle(rect(tx, ty, w, h)) !== OUT)
                area += w * h;
        }
    }
    return area;
}

export default class PerfHelper extends Extension {
    enable() {
        this._pollId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
            const trigger = Gio.File.new_for_path(TRIGGER);
            if (trigger.query_exists(null) && !this._running) {
                const [, bytes] = trigger.load_contents(null);
                trigger.delete(null);
                const [kind, seconds] = new TextDecoder().decode(bytes).trim().split(' ');
                this._run(kind, Number(seconds));
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    disable() {
        GLib.source_remove(this._pollId);
        this._pointer = null;
    }

    _run(kind, seconds) {
        this._running = true;
        const backend = global.stage.context?.get_backend?.() ?? Clutter.get_default_backend();
        this._pointer ??= backend.get_default_seat().create_virtual_device(
            Clutter.InputDeviceType.POINTER_DEVICE);
        const tracker = global.backend.get_cursor_tracker?.() ??
            Meta.CursorTracker.get_for_display(global.display);

        const stats = {
            kind, seconds, frames: 0, paintedPx: 0, fullFrames: 0, unknownClips: 0,
            paintMs: 0, cloneFrames: 0, cloneLagFrames: 0, cloneLagPx: 0, motions: 0, posInvalidated: 0, visChanged: 0, cursorChanged: 0,
        };
        const group = global.stage.get_children().find(a => a.name === 'soft-brightness-plus-overlays');
        this._clone = () => group?.get_children().find(a => a.constructor.name === 'Clutter_Actor' || a.constructor === Clutter.Actor);
        const owner = {};
        let paintStart = 0;
        global.stage.connectObject(
            'before-paint', () => {
                paintStart = GLib.get_monotonic_time();
            },
            'after-paint', () => {
                if (paintStart)
                    stats.paintMs += (GLib.get_monotonic_time() - paintStart) / 1000;
                paintStart = 0;
            },
            'paint-view', (_stage, view, clip) => {
                stats.frames++;
                this._measureCloneLag(stats);
                if (kind !== 'clip' && kind !== 'still')
                    return;
                const layout = view.layout;
                const viewPx = layout.width * layout.height;
                const area = regionArea(clip, layout);
                if (area === null) {
                    stats.unknownClips++;
                    return;
                }
                stats.paintedPx += area;
                if (area >= viewPx)
                    stats.fullFrames++;
            },
            owner);
        tracker.connectObject(
            'position-invalidated', () => stats.posInvalidated++,
            'visibility-changed', () => stats.visChanged++,
            'cursor-changed', () => stats.cursorChanged++,
            owner);

        const monitor = global.display.get_monitor_geometry(global.display.get_primary_monitor());
        const cx = monitor.x + monitor.width / 2, cy = monitor.y + monitor.height / 2;
        const start = GLib.get_monotonic_time();
        const cpuStart = cpuMs();
        let step = 0;
        this._motionId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, MOTION_INTERVAL_MS, () => {
            const elapsed = (GLib.get_monotonic_time() - start) / 1e6;
            if (elapsed >= seconds) {
                stats.cpuMs = cpuMs() - cpuStart;
                stats.wallMs = Math.round(elapsed * 1000);
                global.stage.disconnectObject(owner);
                tracker.disconnectObject(owner);
                stats.paintMs = Math.round(stats.paintMs);
                GLib.file_set_contents(OUTPUT, JSON.stringify(stats));
                this._running = false;
                this._motionId = 0;
                return GLib.SOURCE_REMOVE;
            }
            if (kind === 'motion' || kind === 'clip') {
                const a = step++ * 0.02;
                this._pointer.notify_absolute_motion(GLib.get_monotonic_time(),
                    cx + 300 * Math.cos(a), cy + 300 * Math.sin(a));
                stats.motions++;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    // The clone is the overlay group's plain Clutter.Actor child; its
    // position is the hotspot. Compared with where the pointer is now,
    // i.e. what a hardware cursor would show in this frame.
    _measureCloneLag(stats) {
        const clone = this._clone();
        if (!clone || !clone.visible)
            return;
        stats.cloneFrames++;
        const [px, py] = global.get_pointer();
        const [cx, cy] = clone.get_position();
        const d = Math.hypot(px - cx, py - cy);
        if (d >= 1) {
            stats.cloneLagFrames++;
            stats.cloneLagPx += d;
        }
    }
}
