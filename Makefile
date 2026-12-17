# Key-free, offline targets. Same commands as the npm scripts.
.PHONY: install test bench check ui verify-bench

install:
	npm ci

test:
	npm test

bench:
	npm run bench

verify-bench:
	npm run bench:verify

ui:
	npm run check:ui

check:
	npm run check
