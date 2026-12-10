# Contributing to Umbrella

Thanks for helping make free local AI coding safer and smoother for everyone.

## Quick Local Setup

```bash
git clone https://github.com/Vrund-11/Umbrella.git
cd Umbrella
npm install
npm test
```

## Project Layout

- `bin/cli.mjs` — CLI entrypoint (`start`, `stop`, `status`, `ui`, `setup`, `shortcut`)
- `src/server.mjs` — HTTP server, `/mcp` endpoint, tunnel providers (`ngrok`, `cloudflared`, `none`), localhost-locked `/api/*`
- `src/workspace.mjs` — `ALLOWED_ROOTS` discovery, realpath jail, sensitive-file filter, per-file write locks
- `src/gate.mjs` — Safe Gate (`TURBO_MODE=false`) & pending approval queue
- `src/tools.mjs` — MCP tools (`read_file`, `batch_*`, `git_*`, `run_command`, checkpoints, handoff)
- `src/auth.mjs` — Bearer token & OAuth 2.0 PKCE handler
- `src/ui.html` — Local Live Dashboard
- `tests/` — Smoke & security unit/integration tests (`node --test`)

## Before Opening a PR

1. Keep changes minimal, readable, and dependency-light.
2. Add or update tests under `tests/` for any path-jail, gate, auth, or tool behavior change.
3. Verify everything passes locally:
   ```bash
   npm test
   ```
4. Never commit `.env`, `.localbridge/`, or hardcoded local user paths (`tests/smoke.test.mjs` checks for these).
