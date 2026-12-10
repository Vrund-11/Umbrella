# Security Model & Threat Boundaries

Umbrella connects browser AI chats (Gemini Web, ChatGPT, Claude Web) and local CLIs to folders on your machine over MCP. Read what is protected — and what you opt into — before exposing a tunnel.

## What Umbrella Protects

1. **Path Jail (`src/workspace.mjs`):**
   All file paths resolve symlinks/junctions via `fs.realpathSync` before checking containment inside `ALLOWED_ROOTS`. `..` traversal and symlink escapes are blocked.
2. **Sensitive File Blocking (`read_file`, `batch_read`, `write_file`, `edit_file`, `glob_files`, `search_file`):**
   `.env*` (except `.env.example` / `.env.sample` / `.env.template`), `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa`, `id_ed25519`, `credentials.json`, `secrets.*`, and `.localbridge/` are blocked unless `ALLOW_SENSITIVE_FILES=true` is explicitly set.
3. **Loopback Admin Plane (`src/server.mjs`):**
   `/ui`, `/events`, and `/api/*` reject non-loopback sockets, non-localhost `Host`/`Origin` headers, and forwarded proxy headers (`X-Forwarded-*`, `Forwarded`). Mutating `/api/*` calls also require the per-process `X-Umbrella-Admin` secret, and `http_request` cannot target Umbrella's own control port.
4. **Safe Default Execution Gate (`TURBO_MODE=false`):**
   By default, `run_command`, `start_process`, and `delete_file` pause and require explicit 1-click **Approve** in the local Dashboard (`http://127.0.0.1:4317/ui`).
5. **Safe Fallback Root:**
   If `ALLOWED_ROOTS` is unset and no Desktop/Projects directory exists, Umbrella creates and scopes to `~/umbrella-projects` rather than exposing `~` (`~/.ssh`).

## What You Opt Into (Important)

- **Turbo Mode (`TURBO_MODE=true` or Dashboard toggle):**
  Turning Turbo ON grants connected AI sessions **full unprompted shell access** inside your workspaces. Anyone holding your auth token or controlling a prompt-injected workspace can run commands as your user account.
- **`MCP_AUTH_TOKEN` & `?access_token=` Links:**
  Umbrella uses one persistent `MCP_AUTH_TOKEN` (`umb_...`). Treat your token and any copied `?access_token=` URL like your computer password — never share, commit, or screenshot them. If you prefer OAuth/Bearer headers only, set `ALLOW_QUERY_TOKEN=false` in `.env`.
- **Single-User Design:**
  OAuth tokens map to your personal `MCP_AUTH_TOKEN`; Umbrella is built for one developer bridging their own local machine, not multi-tenant team hosting.

## Reporting Vulnerabilities

Please open a private security advisory on GitHub (`Vrund-11/Umbrella`) rather than posting live exploits publicly.
