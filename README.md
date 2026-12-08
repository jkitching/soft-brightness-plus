# Soft Brightness Plus

![Quick Settings with GNOME's brightness slider and the overlay slider, and the overlay brightness OSD](docs/screenshot.png)

A GNOME Shell extension that dims your screens with an overlay, for
when the backlight can't go low enough or there's no backlight to
control:

- external monitors, which GNOME can't dim;
- laptops whose panel has no working backlight control, such as some
  OLED laptops;
- a backlight that is still too bright at its lowest setting.

It adds an overlay brightness slider to Quick Settings next to GNOME's
own, with Ctrl + brightness keys to step it. Or it can let GNOME's
slider and brightness keys drive the backlight and the overlay
together. It works with Night Light and the Magnifier, and screenshots
taken with GNOME's screenshot tool come out undimmed.

## Install

Install it from [extensions.gnome.org](https://extensions.gnome.org/extension/5943/soft-brightness-plus/).

Or download a zip from the [GitHub releases
page](https://github.com/jkitching/soft-brightness-plus/releases):
`...-gnome45-48.shell-extension.zip` for GNOME 45 to 48, or
`...-gnome49-51.shell-extension.zip` for GNOME 49 to 51. Then run, for
example:

``` shell
gnome-extensions install --force soft-brightness-plus@joelkitching.com.2026.12.1-gnome49-51.shell-extension.zip
```

and log out and back in.

## Settings

Open the preferences from the Extensions app.

![Soft Brightness Plus preferences](docs/preferences.png)

#### Control overlay brightness independently

On (the default): Quick Settings gets a second slider for the overlay,
next to GNOME's backlight slider, and Ctrl + brightness keys step it.
GNOME's slider and brightness keys keep controlling the backlight.

Off: there is no second slider. GNOME's slider and brightness keys
control the backlight and the overlay together. This suits a laptop
whose backlight dims the built-in screen while the overlay dims
external monitors, or a laptop where GNOME finds a backlight that
doesn't actually work.

#### Monitor(s) and Built-in monitor

Which monitors the overlay dims: _All_, only the _Built-in_ monitor,
or only the _External_ ones. _Built-in monitor_ picks which of the
connected monitors counts as built-in; it defaults to the primary
monitor.

#### Full-screen behavior

- _Do not enforce brightness in full-screen_: full-screen windows are
  shown undimmed. They bypass the shell's compositing
  ("unredirection"), as they do without the extension, which can help
  if a full-screen game or video stutters.
- _Brightness enforced in full-screen_ (the default): full-screen
  windows stay dimmed while the brightness is below 100%. They are
  composited by the shell, so they are also tear-free.
- _Brightness enforced in full-screen, always tear-free_: as above,
  and full-screen windows stay composited even at 100%, so they are
  always tear-free. This can replace extensions like _Fix Fullscreen
  Tearing_.

#### Minimum brightness

The lowest brightness the slider and shortcuts go to, from 0 (black)
to 1. The default, 0.1, keeps the screen readable enough to find the
slider again. With _Control overlay brightness independently_ off, it
also applies to the backlight.

#### Mouse cursor brightness control

Dims the mouse cursor with the screen, by hiding the real cursor and
drawing a dimmed copy. Turn it off if the cursor lags or shows the
wrong shape. When another part of GNOME draws its own cursor (the
Magnifier's zoom, for example), there may be two cursors.

#### Debug

Logs extra detail to the journal. If you report a bug, turn it on,
reproduce the problem, and include the output of:

``` shell
journalctl -b 0 /usr/bin/gnome-shell | grep soft-brightness-plus
```

#### Keyboard shortcuts

Ctrl + brightness up/down step the overlay brightness by 5% and show
GNOME's brightness OSD, with the icon in the accent colour so it
isn't mistaken for the backlight. Ctrl rather than Shift because
GNOME 49 and later use Shift + brightness keys for per-monitor
brightness. Click a shortcut to record a new one (Backspace disables
it); the arrow button resets it. The shortcuts only work while
_Control overlay brightness independently_ is on, and not on the lock
screen.

## Common setups

- **Desktop with external monitors:** leave the defaults: _Control
  overlay brightness independently_ on, _Monitor(s)_ _All_.
- **Laptop whose backlight doesn't go low enough:** _Control overlay
  brightness independently_ on, _Monitor(s)_ _Built-in_. Turn the
  backlight down first, then use the overlay slider to go lower.
- **Laptop with external monitors, one slider for everything:**
  _Control overlay brightness independently_ off, _Monitor(s)_
  _External_, and _Built-in monitor_ set to the laptop's panel.
- **Laptop without a working backlight (some OLED panels):** if Quick
  Settings shows no brightness slider of its own, leave the defaults.
  If it shows one that does nothing, turn _Control overlay brightness
  independently_ off and keep _Monitor(s)_ on _All_.

## Power use

The overlay darkens the picture but doesn't lower an LCD's power use;
only the backlight does. On OLED panels darker pixels do use less
power. The overlay and the dimmed cursor add a little GPU work.

## Changelog

See [CHANGELOG.md](CHANGELOG.md). Versions are year.month.release, for
example 2026.12.0.

## Building from source

### Requirements

- `make`, `zip`, `glib-compile-schemas` (GLib) and `msgfmt` (gettext).
- For tests and lint: Node.js 20.6 or later; run `npm ci` once.
- For the end-to-end tests and screenshots: Docker.
- For `make shexli`: [uv](https://docs.astral.sh/uv/).

### Running the build

``` shell
git clone https://github.com/jkitching/soft-brightness-plus
cd soft-brightness-plus
make zips              # both zips: ...-gnome45-48 and ...-gnome49-51
make install           # installs the GNOME 49-51 build
make install GNOME=45  # installs the GNOME 45-48 build
```

After `make install`, log out and back in (Wayland) or restart GNOME
Shell with Alt+F2, `r` (X11).

### Checks

``` shell
make check                      # syntax, eslint, unit tests, Shexli on both zips
make test-e2e GNOME_VERSION=48  # GNOME Shell 45 to 51 in a container
make hooks                      # syntax and lint checks before each commit
```

### Other targets

``` shell
make pot         # update the translation template and .po files
make screenshot  # regenerate docs/*.png in a container
```

## License

Soft Brightness Plus is free software: you can redistribute it and/or
modify it under the terms of the GNU General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful, but
WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
General Public License for more details.

You should have received a copy of the GNU General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.
