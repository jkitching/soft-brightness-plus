// Test-only Wayland client for the perf bench (perf-bench.sh, CLIENT=1):
// an 800x600 window that redraws every frame, so the bench also measures
// what the dimming costs while an application keeps updating under it.
import Gtk from 'gi://Gtk?version=4.0';

const app = new Gtk.Application({application_id: 'org.example.SbpPerfClient'});
app.connect('activate', () => {
    const area = new Gtk.DrawingArea();
    let frame = 0;
    area.set_draw_func((_area, cr) => {
        const t = (frame++ % 120) / 120;
        cr.setSourceRGB(t, 1 - t, 0.5);
        cr.paint();
    });
    area.add_tick_callback(() => {
        area.queue_draw();
        return true;
    });
    const win = new Gtk.ApplicationWindow({application: app, default_width: 800, default_height: 600});
    win.set_child(area);
    win.present();
});
app.run([]);
