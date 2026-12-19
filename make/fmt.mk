# What `bun lint` and `bun fmt` read and run, shared by the root (make/lint.mk) and the packages (make/project.mk).
#
# The formatter always gets a glob: a bare `bun fmt` also formats Markdown. Code, JSON, YAML, CSS, HTML and Vue are in
# (the same list in IGNIS, ARDOR and VULCAN); Markdown stays out, its table padding is not wanted. Both tools read their
# settings from the files named in make/lint-names.mk; --no-script keeps a package.json script from taking over.
# Paths a project keeps out go in its lint.toml and in LINT_IGNORE; bun skips what git ignores.
REPO_ROOT := $(abspath $(dir $(lastword $(MAKEFILE_LIST)))..)
include $(dir $(lastword $(MAKEFILE_LIST)))lint-names.mk

FMT_GLOB := "**/*.{ts,mts,tsx,js,mjs,json,jsonc,yml,yaml,css,html,vue}"
BUN_LINT := bun --config=$(LINT_CONFIG_FILE) lint --no-script
BUN_FMT := bun --config=$(REPO_ROOT)/$(FMT_CONFIG_FILE) fmt --no-script

# Paths a package must not lint or format, relative to the package: a bundle, a generated file. Set it in the
# package Makefile before the include:  LINT_IGNORE := board.html
LINT_IGNORE ?=
LINT_IGNORE_FLAGS = $(foreach glob,$(LINT_IGNORE),--ignore-pattern "$(glob)")
