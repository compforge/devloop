# devloop marketplace — repo-level Makefile.
# 仓库级工具入口；各 plugin 自身的开发命令在 <plugin>/Makefile（若有）。

PYTHON ?= python3


.PHONY: help format lint test test-dsh check-all typecheck bump-version

help:
	@echo "Targets:"
	@echo "  test (marketplace indexes) / check-all (all Components)"
	@echo "  test-dsh (installed DSH and pnpm, no API key)"
	@echo "  format / lint"
	@echo "  make -C devloop build"
	@echo "  typecheck"
	@echo "  bump-version PLUGIN=<name> [LEVEL=patch|minor|major]"
	@echo "  bump-version PLUGIN=<name> VERSION=<x.y.z>"
	@echo ""
	@echo "Examples:"
	@echo "  make test"
	@echo "  make bump-version PLUGIN=devloop"
	@echo "  make bump-version PLUGIN=devloop LEVEL=minor"
	@echo "  make bump-version PLUGIN=devloop VERSION=0.1.0"

# Root validation owns marketplace assets; child checks run in their Components.
format:
	@true
lint:
	$(PYTHON) scripts/check_marketplace.py
test:
	$(PYTHON) -m unittest discover -s scripts/tests
test-dsh:
	node scripts/tests/dsh-host.mjs
check-all:
	$(MAKE) lint test
	$(MAKE) -C aide lint test
	$(MAKE) -C quality lint test
	$(MAKE) -C devloop lint test

typecheck:
	npm --prefix devloop run typecheck

bump-version:
	@test -n "$(PLUGIN)" || { echo "ERROR: PLUGIN is required, e.g. make bump-version PLUGIN=devloop"; exit 1; }
	@python3 scripts/bump_plugin_version.py \
		--plugin "$(PLUGIN)" \
		$(if $(VERSION),--version "$(VERSION)",--level "$(or $(LEVEL),patch)")
