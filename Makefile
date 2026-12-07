VERSION  := 55
# Shown to users as the version (e.g.o assigns its own "version" number).
VERSION_NAME := 2026.12.0
# Which compat file goes into the zip as compat.js: 49 (GNOME 49 to 51) or
# 45 (GNOME 45 to 48). `make zips` builds both.
GNOME ?= 49
SHELL_VERSIONS_49 := "49", "50", "51"
SHELL_VERSIONS_45 := "45", "46", "47", "48"
UUID     := soft-brightness-plus@joelkitching.com
DOMAIN   := soft-brightness-plus

INSTALL_DIR := $(HOME)/.local/share/gnome-shell/extensions/$(UUID)
BUILD_DIR   := build
ZIP_NAME    := $(UUID).v$(VERSION)-gnome$(GNOME).shell-extension.zip

# Source lists
JS_SOURCES := src/cursor.js src/extension.js src/indicator.js src/logger.js src/monitor.js src/overlay.js src/prefs.js src/screenshot.js src/utils.js
SCHEMA_XML := schemas/org.gnome.shell.extensions.soft-brightness-plus.gschema.xml

# Translations
LINGUAS  := $(shell cat po/LINGUAS)
MO_FILES := $(addprefix $(BUILD_DIR)/locale/,$(addsuffix /LC_MESSAGES/$(DOMAIN).mo,$(LINGUAS)))

# Derive VCS tag from git (falls back to "unknown")
VCS_TAG := $(shell git describe --tags --long --always 2>/dev/null || echo unknown)

.PHONY: all zip zips dist install clean test test-e2e test-e2e-gnome49 screenshot shexli

all: $(BUILD_DIR)/metadata.json $(BUILD_DIR)/schemas/gschemas.compiled $(MO_FILES)

# ── metadata.json ─────────────────────────────────────────────────────────────
# Always rebuilt: it depends on GNOME and on the current commit.
$(BUILD_DIR)/metadata.json: src/metadata.json.in FORCE
	@mkdir -p $(BUILD_DIR)
	sed \
	  -e 's|@version_name@|$(VERSION_NAME)|g' \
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

# ── extension zip ─────────────────────────────────────────────────────────────
zip dist: all
	@rm -f $(ZIP_NAME)
	@TMPDIR=$$(mktemp -d) && \
	  cp $(JS_SOURCES) $(BUILD_DIR)/metadata.json $$TMPDIR/ && \
	  cp src/compat/gnome$(GNOME).js $$TMPDIR/compat.js && \
	  mkdir -p $$TMPDIR/schemas && \
	  cp $(SCHEMA_XML) $$TMPDIR/schemas/ && \
	  cp -r $(BUILD_DIR)/locale $$TMPDIR/ && \
	  (cd $$TMPDIR && zip -r $(CURDIR)/$(ZIP_NAME) .) && \
	  rm -rf $$TMPDIR
	@cp $(ZIP_NAME) $(BUILD_DIR)/extension.zip
	@echo "Created $(ZIP_NAME) (also at $(BUILD_DIR)/extension.zip)"

zips:
	$(MAKE) zip GNOME=45
	$(MAKE) zip GNOME=49

FORCE:

# ── install ───────────────────────────────────────────────────────────────────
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
	node --import ./test/register.mjs --test test/*.test.mjs
	@if command -v gjs >/dev/null 2>&1; then \
	  gjs -m test/gjs-schema.gjs; \
	else \
	  echo "gjs not found — skipping schema validation test"; \
	fi

# ── e2e (container) tests ─────────────────────────────────────────────────────
test-e2e: zip
	test/e2e.sh

# GNOME 49 (wayland-only: GNOME 49+ has no X11 session)
test-e2e-gnome49: zip
	GNOME_VERSION=49 test/e2e.sh

# ── screenshot (container) ────────────────────────────────────────────────────
screenshot: zip
	test/screenshots.sh

# ── clean ─────────────────────────────────────────────────────────────────────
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

clean:
	rm -rf $(BUILD_DIR)
