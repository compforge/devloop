.PHONY: lint test
lint:
	node --check core/input.mjs
	node --check adapters/codex.mts
	node --check adapters/dsh.mjs
test:
	node --test tests/*.test.mjs
