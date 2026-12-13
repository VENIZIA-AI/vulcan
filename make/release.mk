# The dependency catalog gate and the release dispatch.

.PHONY: catalog-check release-plan release pin-guard

# Every catalogued dependency is referenced as "catalog:" (root workspaces.catalog), none unused. The check is
# dev-configs's (`devz check catalog`): the root manifest beside packages/*, the wiki pinned to the catalog's versions.
catalog-check:
	@bun run devz check catalog --glob package.json --pinned docs/wiki/package.json

# One dispatch of .github/workflows/package-release.yml releases okf, atlas, cli and board as one train.
release-plan:
	@bun scripts/release/release.ts --dry-run $(ARGS)

release:
	@bun scripts/release/release.ts $(ARGS)

# Moves the released VULCAN the hooks of this repository run from; never silent, never in CI (releasing.md).
pin-guard:
	@bun scripts/release/pin-guard.ts --version $(VERSION)
