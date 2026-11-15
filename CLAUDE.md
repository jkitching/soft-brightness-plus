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

The Release workflow fires automatically:
1. **build** job: checks out the tagged commit, builds the zip, extracts the `### Version XX` section from README.md as release notes (fails if not found), creates the GitHub release, attaches the zip.
2. **ego-deploy** job: pauses for required-reviewer approval (you, via the "ego-deploy" GitHub Environment). Once approved, uploads the zip to extensions.gnome.org.

### If the build fails (e.g. missing README section)
Fix the issue, push to master, then retrigger without deleting the tag:
```
GitHub → Actions → Release → Run workflow → enter the tag (e.g. v50)
```
Or via CLI: `gh workflow run release.yaml -f tag=v50`

### One-time setup (ego-deploy environment)
In repo Settings → Environments → ego-deploy:
- Add yourself as a required reviewer
- Add `EGO_USER` and `EGO_PASSWORD` secrets

The environment protection means no workflow — including one pushed by an agent — can access those credentials without your explicit approval click.

## Code Style: Write Like a Human Maintainer

e.g.o rejects code that reads as AI-generated (v54 was rejected for
this, citing unnecessary try/catch). Reviewers follow
https://gjs.guide/extensions/review-guidelines/best-practices.html and
https://gjs.guide/extensions/review-guidelines/review-guidelines.html.
Everything under `src/` ships to e.g.o, so these rules apply to it.

**No defensive code without a concrete reason.**
- No `try`/`catch` around calls that don't throw in normal use:
  `destroy()`, `connect()`, `disconnect()`, `remove_effect()`,
  `GLib.Source.remove()`, etc. Never write an empty `catch {}`.
  Use `try` only around real failure points (D-Bus calls, parsing
  external data), and handle or log the error there.
- No `?.`, `typeof x === 'function'` or `!== undefined` checks on
  methods and objects that always exist on every supported GNOME
  version. Version checks are only for real API differences between
  versions, and each one gets a `// In GS XX, ...` comment (see
  Backward Compatibility Patterns below). Remove them when the old
  version is dropped from `shell-version`.
- No `_destroyed` / `_enabled` flags guarding against double calls.
  Fix the lifecycle instead: after `destroy()`, null the reference.
- No "fallback for environments where X is unavailable" branches for
  environments we don't support.

**Comments explain why, not what.**
- Don't narrate code (`// Remove effects from actors`), restate a
  function name, or explain basic JS.
- Keep comments short. A non-obvious GNOME/Mutter quirk gets one or
  two lines with the reason; a longer story belongs in the commit
  message.
- No changelog-style comments in code (`now`, `previously`, `fixed`,
  `From PR #81 by ...`, `Local additions: ...`). History goes in git.
- No comments addressed to a reader or agent (`NOTE:`, `IMPORTANT:`,
  `Make sure to ...`).

**Structure.**
- Each class cleans up what it creates (signals, sources, effects,
  actors) in its own `disable()`/`destroy()`, in reverse order of
  creation. Keep `enable()` and `disable()` next to each other.
- Remove an existing timeout right before creating its replacement.
- Extract repeated blocks into a helper rather than copy-pasting.
  For example, the "disconnect + remove_effect" pair in the shader
  code should be one helper.
- Prefer smaller single-purpose modules over growing `extension.js`.
  Modules loaded only by prefs go under `prefs/`. Shared modules must
  not import St, Clutter, Gtk, Gdk or Adw.
- Use `constructor()` rather than `_init()` in new GObject subclasses.
- Logging goes through the logger, and debug output stays behind the
  debug setting (e.g.o rejects excessive logging).
- Don't add files the extension doesn't need at runtime to the zip.

**Before submitting to e.g.o:** read the diff as a reviewer would
(`git diff <last-release-tag> -- src/`). Grep for `catch (_e)`, `?.`,
`typeof .* === 'function'`, and long comment blocks, and justify or
delete each one. Also check for what Shexli (the checker on the e.g.o
review page) flags: synchronous file IO, and APIs that were removed in
any GNOME version listed in `shell-version`.
Write e.g.o review replies and GitHub comments briefly and in the
maintainer's own voice; don't paste long generated explanations.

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
