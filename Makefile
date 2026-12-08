# Versions are year.month.release: 2026.12.0 is the first release of
# December 2026, 2026.12.1 the next. Used for the git tag, the GitHub
# release, the zip names and the version-name e.g.o shows.
VERSION  := 2026.12.0
UUID     := soft-brightness-plus@joelkitching.com
DOMAIN   := soft-brightness-plus

# Two zips are built from one tree; only compat.js (src/compat/gnomeNN.js)
# and shell-version differ. GNOME picks which: 49 (GNOME 49 to 51) or
# 45 (GNOME 45 to 48). `make zips` builds both.
GNOME ?= 49
SHELL_VERSIONS_49 := "49", "50", "51"
SHELL_VERSIONS_45 := "45", "46", "47", "48"
RANGE_49 := 49-51
RANGE_45 := 45-48

INSTALL_DIR := $(HOME)/.local/share/gnome-shell/extensions/$(UUID)
BUILD_DIR   := build
ZIP_NAME    := $(UUID).$(VERSION)-gnome$(RANGE_$(GNOME)).shell-extension.zip

# Source lists
JS_SOURCES := src/cursor.js src/extension.js src/indicator.js src/logger.js src/monitor.js src/overlay.js src/prefs.js src/screenshot.js src/utils.js
SCHEMA_XML := schemas/org.gnome.shell.extensions.soft-brightness-plus.gschema.xml

# Translations
LINGUAS  := $(shell cat po/LINGUAS)
MO_FILES := $(addprefix $(BUILD_DIR)/locale/,$(addsuffix /LC_MESSAGES/$(DOMAIN).mo,$(LINGUAS)))
POT      := po/$(DOMAIN).pot

# Derive VCS tag from git (falls back to "unknown")
VCS_TAG := $(shell git describe --tags --long --always 2>/dev/null || echo unknown)

.PHONY: all zip zips dist install clean check syntax lint hooks test test-e2e test-e2e-gnome49 screenshot shexli pot FORCE

all: $(BUILD_DIR)/metadata.json $(BUILD_DIR)/schemas/gschemas.compiled $(MO_FILES)

# ── metadata.json ─────────────────────────────────────────────────────────────
# Always rebuilt: it depends on GNOME and on the current commit.
$(BUILD_DIR)/metadata.json: src/metadata.json.in FORCE
	@mkdir -p $(BUILD_DIR)
	sed \
	  -e 's|@version_name@|$(VERSION)|g' \
	  -e 's|@shell_versions@|$(SHELL_VERSIONS_$(GNOME))|g' \
	  -e 's|@VCS_TAG@|$(VCS_TAG)|g' \
	  $< > $@

# ── compiled schemas ──────────────────────────────────────────────────────────
$(BUILD_DIR)/schemas/gschemas.compiled: $(SCHEMA_XML)
	@mkdir -p $(BUILD_DIR)/schemas
	cp $(SCHEMA_XML) $(BUILD_DIR)/schemas/
	glib-compile-schemas $(BUILD_DIR)/schemas/

# ── translations ──────────────────────────────────────────────────────────────
$(BUILD_DIR)/locale/%/LC_MESSAGES/$(DOMAIN).mo: po/%.po
	@mkdir -p $(dir $@)
	msgfmt $< -o $@

# Regenerates the template from the sources and merges it into each .po
# (new strings stay untranslated until a translator fills them in).
# The schema's summaries and descriptions are translated too (prefs shows
# them); xgettext reads those with its own gschema rules.
pot:
	xgettext --from-code=UTF-8 --language=JavaScript --keyword=_ \
	  --package-name=$(DOMAIN) --add-comments=Translators \
	  -o $(POT) $(filter %.js,$(shell cat po/POTFILES))
	xgettext --from-code=UTF-8 --join-existing -o $(POT) \
	  $(filter %.xml,$(shell cat po/POTFILES))
	@for lang in $(LINGUAS); do \
	  msgmerge --quiet --update --backup=none po/$$lang.po $(POT) && echo "  merged po/$$lang.po"; \
	done

# ── extension zip ─────────────────────────────────────────────────────────────
zip dist: all
	@rm -f $(ZIP_NAME)
	@TMPDIR=$$(mktemp -d) && \
	  cp $(JS_SOURCES) $(BUILD_DIR)/metadata.json $$TMPDIR/ && \
	  cp src/compat/gnome$(GNOME).js $$TMPDIR/compat.js && \
	  mkdir -p $$TMPDIR/schemas && \
	  cp $(SCHEMA_XML) $$TMPDIR/schemas/ && \
	  cp -r $(BUILD_DIR)/locale $$TMPDIR/ && \
	  (cd $$TMPDIR && zip -qr $(CURDIR)/$(ZIP_NAME) .) && \
	  rm -rf $$TMPDIR
	@cp $(ZIP_NAME) $(BUILD_DIR)/extension.zip
	@echo "Created $(ZIP_NAME) (also at $(BUILD_DIR)/extension.zip)"

zips:
	$(MAKE) zip GNOME=45
	$(MAKE) zip GNOME=49

FORCE:

# ── install ───────────────────────────────────────────────────────────────────
# GNOME=45 for GNOME 45 to 48.
install: all
	@mkdir -p $(INSTALL_DIR)/schemas
	cp $(JS_SOURCES) $(BUILD_DIR)/metadata.json $(INSTALL_DIR)/
	cp src/compat/gnome$(GNOME).js $(INSTALL_DIR)/compat.js
	cp $(BUILD_DIR)/schemas/gschemas.compiled $(SCHEMA_XML) $(INSTALL_DIR)/schemas/
	cp -r $(BUILD_DIR)/locale $(INSTALL_DIR)/
	@echo "Installed to $(INSTALL_DIR)"

# ── test ──────────────────────────────────────────────────────────────────────
# Requires Node.js >= 20.6 for the module loader register() API.
NODE_MAJOR := $(shell node -e 'process.stdout.write(process.versions.node.split(".")[0])' 2>/dev/null || echo 0)
NODE_MINOR := $(shell node -e 'process.stdout.write(process.versions.node.split(".")[1])' 2>/dev/null || echo 0)

test: all
	@if [ "$(NODE_MAJOR)" -lt 20 ] || \
	    ( [ "$(NODE_MAJOR)" -eq 20 ] && [ "$(NODE_MINOR)" -lt 6 ] ); then \
	  echo "ERROR: Node.js >= 20.6 required (have $$(node --version 2>/dev/null || echo 'none'))"; \
	  echo "       Install via nvm: nvm install 20"; \
	  exit 1; \
	fi
	@# src/ has a compat file per GNOME line; run the tests against each.
	SBP_COMPAT=45 node --import ./test/register.mjs --test test/*.test.mjs
	SBP_COMPAT=49 node --import ./test/register.mjs --test test/*.test.mjs
	@if command -v gjs >/dev/null 2>&1; then \
	  gjs -m test/gjs-schema.gjs; \
	else \
	  echo "gjs not found — skipping schema validation test"; \
	fi

# ── e2e (container) tests ─────────────────────────────────────────────────────
# Tests the zip for GNOME_VERSION's line: GNOME_VERSION=46 needs GNOME=45.
test-e2e: zip
	test/e2e.sh

# GNOME 49 (wayland-only: GNOME 49+ has no X11 session)
test-e2e-gnome49:
	$(MAKE) zip GNOME=49
	GNOME_VERSION=49 test/e2e.sh

# ── screenshots (container) ───────────────────────────────────────────────────
# Regenerates docs/*.png: the README images and the e.g.o screenshot.
screenshot:
	$(MAKE) zip GNOME=49
	test/screenshots.sh

# ── shexli (the checker e.g.o runs on uploads) ───────────────────────────────
# Runs a pinned shexli through uv, so it doesn't depend on the system Python.
# Fails on shexli errors. EGO-M-004 is ignored because shexli 0.2.1 treats
# GNOME 51 as a future release; the copy e.g.o runs accepts it.
SHEXLI_VERSION := 0.2.1
SHEXLI_PYTHON  := 3.13
SHEXLI_IGNORE  := EGO-M-004
SHEXLI         := uvx --quiet --python $(SHEXLI_PYTHON) shexli@$(SHEXLI_VERSION)

shexli: zip
	python3 test/shexli-check.py --shexli "$(SHEXLI)" \
	  $(addprefix --ignore ,$(SHEXLI_IGNORE)) $(BUILD_DIR)/extension.zip

# ── checks ────────────────────────────────────────────────────────────────────
# Quick checks, also run by the pre-commit hook (make hooks installs it).
syntax:
	@for f in src/*.js src/compat/*.js; do \
	  [ -f "$$f" ] || continue; \
	  node --check --input-type=module < "$$f" || { echo "syntax error in $$f"; exit 1; }; \
	done

lint:
	npx --no-install eslint src

# Shexli runs on both zips, since each has its own compat.js.
check: syntax lint test
	$(MAKE) shexli GNOME=45
	$(MAKE) shexli GNOME=49

hooks:
	git config core.hooksPath .githooks
	@echo "Installed .githooks (runs make syntax lint before each commit)"

clean:
	rm -rf $(BUILD_DIR)
