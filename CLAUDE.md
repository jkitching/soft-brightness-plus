# Development Notes

## Build Process

The build is a plain `Makefile` (the meson/meson-gse setup is gone; ignore
any stale `build/meson-*` leftovers).

**For creating a release package:**
```bash
make zip
```
Creates `soft-brightness-plus@joelkitching.com.vXX.shell-extension.zip` in
the repo root (version comes from the `VERSION` variable at the top of the
Makefile).

**For local testing:**
```bash
make install
```
Installs to `~/.local/share/gnome-shell/extensions/`. Then restart GNOME
Shell (Alt+F2, `r` on X11; logout/login on Wayland)

## Testing

**Unit tests** (Node.js >= 20.6; imports the real `src/*.js` through the
`gi://` mock loader in `test/hooks.mjs` + `test/mocks/`):
```bash
make test
```

**E2e tests** (containerized GNOME Shell; see `test/e2e.sh` for the
version matrix):
```bash
make test-e2e            # full matrix
make test-e2e-gnome49    # GNOME 49 only (wayland-only)
```

**Static checks:** `make check` runs syntax, eslint, unit tests and
Shexli. `make hooks` installs `.githooks/pre-commit` (syntax + lint).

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

## Version Bump Process

When releasing a new version, create a **separate commit** after all feature commits with the title "Bump to version XX".

**Files to update:**

1. **Makefile** - Update the `VERSION` variable (line 1)
2. **README.md** - Add changelog entry and update download links (~line 215 for download link, top of Changelog section)

**README changelog format:**
- New section goes above the previous version
- Keep lines wrapped at ~66 characters
- Also update the zip filename in the "Download / Install" section

## GitHub Release Process

### Before releasing
1. Update `README.md`: add a `### Version XX` changelog section above the previous version, and update the download link (~line 216) to the new zip filename. **The workflow will fail if this section is missing.**
2. Commit the version bump (Makefile, README.md) and push to master. CI must be green.

### Triggering the release
Push a version tag:
```bash
git tag v50
git push origin v50
```

The Release workflow fires automatically: it checks out the tagged commit, builds the zip, extracts the `### Version XX` section from README.md as release notes (fails if not found), creates the GitHub release and attaches the zip.

### If the build fails (e.g. missing README section)
Fix the issue, push to master, then retrigger without deleting the tag:
```
GitHub → Actions → Release → Run workflow → enter the tag (e.g. v50)
```
Or via CLI: `gh workflow run release.yaml -f tag=v50`

## extensions.gnome.org (e.g.o)

Uploads are currently done by hand on extensions.gnome.org. The
`ego-deploy` GitHub environment (required reviewer + e.g.o login) is kept
for when automatic uploads return; the release workflow has no job using
it for now. Upload messages are short plain text (the comment box
doesn't render Markdown) saying what changed and why, with plain hyphens
for version ranges ("45-48").

**Before every upload:** `make shexli` (the analyzer e.g.o runs on
uploads) and the e2e matrix for every listed shell version. Shexli 0.2.1
reports EGO-M-004 for shell-version "51"; that one is a known false
positive.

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
