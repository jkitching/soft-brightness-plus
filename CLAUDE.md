# Development Notes

## Build Process

The build is a plain `Makefile` (the meson/meson-gse setup is gone; ignore
any stale `build/meson-*` leftovers).

**For creating the release packages:**
```bash
make zips
```
Creates `soft-brightness-plus@joelkitching.com.<VERSION>-gnome45-48.shell-extension.zip`
and `...-gnome49-51...` in the repo root. `make zip GNOME=45|49` builds
one (default 49). The version comes from `VERSION` at the top of the
Makefile.

**For local testing:**
```bash
make install           # GNOME 49-51 build
make install GNOME=45  # GNOME 45-48 build
```
Installs to `~/.local/share/gnome-shell/extensions/`. Then restart GNOME
Shell (Alt+F2, `r` on X11; logout/login on Wayland)

## Testing

**Unit tests** (Node.js >= 20.6; imports the real `src/*.js` through the
`gi://` mock loader in `test/hooks.mjs` + `test/mocks/`; `./compat.js`
resolves to `src/compat/gnome$SBP_COMPAT.js`, and `make test` runs the
suite against both):
```bash
make test
```

**E2e tests** (containerized GNOME Shell; see `test/e2e.sh`):
```bash
make test-e2e                   # GNOME 51
make test-e2e GNOME_VERSION=46  # any of 45 to 51; builds the matching zip
```

**Static checks:** `make check` runs syntax, eslint, unit tests and
Shexli on both zips. `make hooks` installs `.githooks/pre-commit` (syntax + lint).

**Running GNOME Shell safely:**
- Never start `gnome-shell` or `mutter` directly on a machine with a
  running desktop session. On GNOME 49+, `gnome-shell --wayland` is no
  longer nested: it starts a full display server and takes over the
  session. Use the Docker e2e tests, or `gnome-shell --headless
  --virtual-monitor 1920x1080` inside `dbus-run-session`. A visible
  nested window needs the separate `mutter-devkit` package (`--devkit`).
- E2e images are named `sbp-e2e-gnome*`. When cleaning up, stop only
  those containers (`docker ps -q --filter ancestor=sbp-e2e-gnome51`);
  the Docker daemon may be running unrelated containers.
- Don't `pgrep -f`/`pkill -f` with a pattern that also matches the
  command line doing the matching.

## Checking Logs and Debugging

**View recent GNOME Shell logs:**
```bash
journalctl -b 0 /usr/bin/gnome-shell | tail -100
```

**Follow logs in real-time:**
```bash
journalctl -b 0 -f /usr/bin/gnome-shell
```

**Search for extension-specific errors:**
```bash
journalctl -b 0 /usr/bin/gnome-shell | grep -i "soft-brightness"
```

**Check extension state:**
```bash
gnome-extensions info soft-brightness-plus@joelkitching.com
```

## Versions

Versions are year.month.release: `2026.12.0` is the first release of
December 2026, `2026.12.1` the next, `2027.1.0` the first of January
(month not zero-padded; the last number restarts at 0 each month). The
same string is the git tag, the GitHub release title, the zip names and
the `version-name` e.g.o shows. e.g.o's version-name allows only
letters, digits, spaces and dots, up to 16 characters.

## Version Bump Process

When releasing a new version, create a **separate commit** after all
feature commits with the title "Bump to version YYYY.M.N".

**Files to update:**

1. **Makefile**: the `VERSION` variable.
2. **CHANGELOG.md**: a `### YYYY.M.N` section with a `#### Month D, YYYY`
   date line, above the previous version. Keep lines wrapped at ~66
   characters.
3. **README.md**: the zip name in the install example.

## GitHub Release Process

### Before releasing
Commit the version bump and push to master. CI must be green.

### Triggering the release
Push the version tag:
```bash
git tag 2026.12.0
git push origin 2026.12.0
```

The Release workflow fires on tags that look like a year.month.release
version. It checks out the tagged commit, checks that the Makefile
`VERSION` matches the tag, builds and Shexli-checks both zips, takes the
`### YYYY.M.N` section of CHANGELOG.md as the release notes (fails if
it's missing), and creates the GitHub release with both zips.

### If the build fails (e.g. missing changelog section)
Fix the issue, push to master, then retrigger without deleting the tag:
```
GitHub → Actions → Release → Run workflow → enter the tag (e.g. 2026.12.0)
```
Or via CLI: `gh workflow run release.yaml -f tag=2026.12.0`

## extensions.gnome.org (e.g.o)

Uploads are currently done by hand on extensions.gnome.org. The
`ego-deploy` GitHub environment (required reviewer + e.g.o login) is kept
for when automatic uploads return; the release workflow has no job using
it for now. Upload messages are short plain text (the comment box
doesn't render Markdown) saying what changed and why, with plain hyphens
for version ranges ("45-48").

**Before every upload:** `make check` (includes Shexli, the analyzer
e.g.o runs on uploads, on both zips) and the e2e matrix for every listed
shell version. Shexli 0.2.1
reports EGO-M-004 for shell-version "51"; that one is a known false
positive.

**Page text:** every upload replaces the extension's name, description
and URL on e.g.o with those in `metadata.json` (`src/metadata.json.in`),
so edit them there, not on the page. The screenshot is uploaded on the
page; `make screenshot` regenerates it as `docs/screenshot.png`.

**Checking review status:** `tools/ego-status` lists recent uploads from
the public API. `tools/ego-status --pending 49,50,51` exits 1 while an
upload for exactly those shell versions is waiting.

**How e.g.o treats uploads:**
- A new upload auto-rejects a pending one only when both list exactly the
  same shell versions.
- The review page diffs a new upload against the newest upload with a
  lower e.g.o upload number that is Active or Inactive (pending and
  rejected ones are skipped). Shell versions are ignored. See
  `get_old_version()` in `sweettooth/review/views.py` of
  Infrastructure/extensions-web on gitlab.gnome.org.

**Two zips (45-48 and 49-51):** since e.g.o version 27.6, both are built
from one tree (`make zips`, or `make zip GNOME=45|49`); only
`compat.js` (copied from `src/compat/gnomeNN.js`) and `shell-version`
differ. Upload the second zip only after the first is approved, so its
review diff shows just those differences. One zip with both compat files
doesn't work: Shexli follows static and dynamic imports and flags APIs
removed in the newest listed shell version (EGO-C49-005), even behind a
version check.

Upload progress notes live in `.ego-work/`, which is local and untracked;
on another machine, use `tools/ego-status` and the version list on the
extension's e.g.o page instead.

## Backward Compatibility Patterns

To maintain compatibility with older GNOME Shell versions, check for API existence before using:

**Pattern 1: When capturing return value**
```javascript
// In GS XX, old_api was moved to new_location.
const result = object.new_method !== undefined
  ? object.new_method()
  : OldObject.old_method(args);
```

**Pattern 2: When NOT capturing return value**
```javascript
// In GS XX, old_api was replaced by new_api.
if (object.new_method !== undefined) {
    object.new_method();
} else {
    object.old_method();
}
```

**Pattern 3: Property/object existence**
```javascript
// In GS XX, use of "old_name" was renamed to "new_name".
const useNewAPI = NewObject.NewProperty !== undefined;
object.connect(
    useNewAPI ? 'new-signal' : 'old-signal',
    callback
);
```

See `src/extension.js` for examples (search for `// In GS`).

**Migration guide:** https://gjs.guide/extensions/upgrading/
