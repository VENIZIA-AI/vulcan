# One command for what CI runs. The list is read from .github/workflows/ci.yml (scripts/checks/gates.ts), so it cannot drift from CI.
.PHONY: gates parity-check

gates:
	@bun scripts/checks/gates.ts $(ARGS)

# The replay of recorded payloads into the hooks sync installs for Claude Code, omp and Antigravity: no model. SPEND=yes runs the live sessions (calls models; never from CI).
parity-check:
	@bun scripts/parity/parity.ts $(if $(SPEND),--live)
