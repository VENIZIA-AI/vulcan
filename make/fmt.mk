# What `bun lint` and `bun fmt` read and run, shared by the root (make/lint.mk) and the packages (make/project.mk).
#
# Both tools read their settings from the files named in make/lint-names.mk; --no-script keeps a package.json script
# from taking over. What a tool keeps out is in its config: `ignorePatterns` in fmt.toml (Markdown, board.html, the
# packages from the root) and in each lint.toml; bun skips what git ignores.
REPO_ROOT := $(abspath $(dir $(lastword $(MAKEFILE_LIST)))..)
include $(dir $(lastword $(MAKEFILE_LIST)))lint-names.mk

BUN_LINT := bun --config=$(LINT_CONFIG_FILE) lint --no-script
BUN_FMT := bun --config=$(REPO_ROOT)/$(FMT_CONFIG_FILE) fmt --no-script

