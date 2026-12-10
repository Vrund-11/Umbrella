<div align="center">

# ☂️ Umbrella (LocalBridge OS)

**Zero-config, `0 MB` idle MCP bridge connecting Gemini Web, ChatGPT, Claude Web, and local AI CLIs to your local project roots — with a live Forensic Mission Observatory.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20.0.0-22c55e.svg)](https://nodejs.org/)
[![Tools](https://img.shields.io/badge/MCP%20Tools-29%20Multi--Workspace-38bdf8.svg)](#-complete-mcp-tool-reference-29-tools)
[![Idle Footprint](https://img.shields.io/badge/Idle%20RAM-0%20MB-a78bfa.svg)](#-security--0-mb-idle-architecture)

<br/>

<img src="assets/observatory-hero.png" alt="Umbrella Forensic Mission Observatory Live Multi-Agent View" width="100%" />

</div>

---

## 📖 Table of Contents

- [Why Umbrella?](#-why-umbrella)
- [How It Works](#-how-it-works)
- [Architecture Overview](#-architecture-overview)
- [Quick Start (Pick Option A or Option B)](#-quick-start)
- [Connecting AI Clients](#-connecting-ai-clients)
- [Observatory & Open-Source Suite Tour](#-observatory--open-source-suite-tour)
- [Complete MCP Tool Reference (29 Tools)](#-complete-mcp-tool-reference-29-tools)
- [Configuration Reference (`.env`)](#-configuration-reference-env)
- [CLI & Desktop Shortcut Reference](#-cli--desktop-shortcut-reference)
- [Security & `0 MB` Idle Architecture](#-security--0-mb-idle-architecture)
- [Troubleshooting & FAQ](#-troubleshooting--faq)
- [Repository Layout](#-repository-layout)

---

## ✨ Why Umbrella?

Browser AI assistants (**Gemini Web, Claude Web, ChatGPT**) are trapped inside a browser tab — they cannot inspect your local folders, batch-edit files, run tests, or track git diffs. Meanwhile, traditional always-on IDE extensions or background daemons lock you into a single open folder and silently consume RAM even when you are not coding.

| Challenge | Traditional Bridge / IDE Extension | ☂️ Umbrella (LocalBridge OS) |
| :--- | :--- | :--- |
| **Idle Resource Usage** | Stays running in background draining RAM | **`0 MB` RAM when OFF** — launch in 1 click, stop everything cleanly |
| **Workspace Scope** | Locked to one open IDE workspace | **Multi-Root (`ALLOWED_ROOTS`)** — expose `~/Desktop, C:\Projects` together |
| **Multi-File Speed** | Serial 1-file calls & constant approval popups | **`batch_read`, `batch_write`, `batch_edit`** (25 files/call) + **`agy_fast`** CLI |
| **Concurrent AI Chats** | Repo-wide locks block parallel sessions | **Per-file write locks** — Gemini, Claude & ChatGPT edit separate files at once |
| **Visibility & Safety** | Blind `"connecting..."` spinner, scary multi-file edits | **Live Thoughts/Sayings, inline diffs & 1-Click Turn Checkpoints** |
| **Switching AIs** | Re-explain codebase & progress from scratch | **Cross-AI Handoff Pack** persisted in `.localbridge/handoff.json` |

---

## 🎬 How It Works

<p align="center">
  <img src="assets/umbrella-demo.svg" alt="Umbrella 60-Second Workflow Demo" width="100%" />
</p>

1. **Launch on demand (`npm start` or Desktop shortcut):** Starts Node MCP server on `127.0.0.1:4317`, opens **Umbrella · Forensic Mission Observatory**, and auto-generates a persistent `umb_...` token.
2. **Connect any AI (Web or CLI):** Point Gemini Web (OAuth 2.0 PKCE), ChatGPT, Claude Web, or local CLIs (`gemini`, `claude`, `codex`, `cursor`) to `/mcp`.
3. **Watch & control every byte:** Inspect live Thoughts, Sayings, Waterfall latency, `+ / -` line diffs, and terminal logs — roll back an entire multi-file turn in 1 click, or shut everything down to **`0 MB` RAM**.

---

## 🏗️ Architecture Overview

```mermaid
flowchart LR
  subgraph Cloud["Browser AIs (External)"]
    G["Gemini Web (OAuth 2.0 PKCE)"]
    C["Claude Web / ChatGPT (Bearer)"]
  end

  subgraph LocalCLI["Local AIs (127.0.0.1 Only)"]
    CLI["Gemini CLI / Claude Code / Cursor"]
  end

  subgraph Bridge["Umbrella Daemon · 127.0.0.1:4317"]
    NG["ngrok Tunnel + Built-in IPv4 Proxy"]
    MCP["/mcp Streamable HTTP + /oauth/*"]
    TOOLS["29 Tools · Per-File Write Locks · Path Jail"]
    TEL["TelemetryHub · SSE + Turn Checkpoints"]
    UI["Localhost-Only /ui · /api/* Observatory"]
  end

  subgraph Disk["Local Machine"]
    ROOTS["ALLOWED_ROOTS (~/Desktop, ~/Projects, ...)"]
    STATE[".localbridge/ (auth-state, handoff, logs)"]
  end

  G & C -->|HTTPS| NG --> MCP
  CLI -->|HTTP| MCP
  MCP --> TOOLS --> ROOTS
  TOOLS --> TEL -->|Live SSE| UI
  TEL --> STATE
```

> [!IMPORTANT]
> **Strict Localhost Isolation:** Reverse-proxied tunnel traffic from ngrok can **only** reach `/mcp` (with valid Bearer/OAuth credentials) and OAuth discovery/authorization endpoints. `/ui`, `/events`, `/api/setup`, `/api/undo`, `/api/checkpoint/restore`, and process endpoints enforce loopback IP, `Host`, and `Origin` checks and reject any request carrying proxy headers (`X-Forwarded-*`, `Forwarded`).

---

## 🚀 Quick Start

**Requirements:** [Node.js >= 20](https://nodejs.org/) (`node -v`) and `git`.

### Option A — 1-Prompt AI Auto-Setup (Antigravity / Claude Code / Gemini CLI / Cursor)

Umbrella ships with [`AGENTS.md`](AGENTS.md) containing the exact setup runbook.

1. Open this repository in **Antigravity, Claude Code, Gemini CLI, Codex, or Cursor**.
2. Send this single prompt:

```text
Follow AGENTS.md to set up Umbrella on my machine, run tests, create my Desktop shortcut, and start the Observatory.
```

Your coding agent will install dependencies, run `npm test`, initialize `.env` with `MCP_AUTH_TOKEN`, create your OS Desktop shortcut, and launch the Observatory UI.

---

### Option B — 60-Second Manual Setup (Step-by-Step)

#### Step 1 — Clone & Install
```bash
git clone https://github.com/Vrund-11/Umbrella.git
cd Umbrella
npm install
```

#### Step 2 — Run Interactive Terminal Setup *(Optional)*
```bash
npm run setup
```
Configure:
- **Root Project Folders (`ALLOWED_ROOTS`):** Comma-separated paths (e.g., `~/Desktop, C:\Projects`). Leave blank to auto-detect `~/OneDrive/Desktop`, `~/Desktop`, or `~`.
- **ngrok Authtoken:** Free token from [ngrok Dashboard](https://dashboard.ngrok.com/get-started/your-authtoken) for browser AIs (or press Enter for **Local-Only Mode**).
- **Free Static ngrok Domain:** Claim 1 free static domain in your ngrok Dashboard (**Domains**) so your `/mcp` URL never resets across restarts.

#### Step 3 — Create Your 1-Click Desktop Shortcut
```bash
npm run shortcut
```
| OS | Created Launcher | Features |
| :--- | :--- | :--- |
| **Windows** | `Desktop\Umbrella.lnk` | Opens Observatory in isolated Edge/Chrome app window + system tray menu (`Copy URL`, `Edit .env`, `Stop Daemon 0 MB`) |
| **macOS** | `Desktop/Umbrella.command` | Executable launcher starting daemon & opening `/ui` |
| **Linux** | `Desktop/Umbrella.desktop` | Desktop entry launching daemon & opening `/ui` |

#### Step 4 — Start Umbrella & Verify Health
```bash
npm start   # Launches daemon on 127.0.0.1:4317 and opens Observatory UI
npm test    # Optional: runs security, multi-root, batch, OAuth PKCE & checkpoint suite
```

---

## 🔌 Connecting AI Clients

Inside **Umbrella · Forensic Mission Observatory** (`http://127.0.0.1:4317/ui`), the **Setup Wizard** and **1-Click AI Connector Presets** auto-generate ready-to-paste endpoints and configs.

### 1. Gemini Web (`gemini.google.com`) — OAuth 2.0 PKCE
1. Ensure ngrok is configured in the **Setup Wizard** (bottom left of Observatory) and tunnel status is **ONLINE**.
2. Click **Gemini Web (OAuth URL)** to copy `https://<your-domain>/mcp`.
3. In **Gemini Web → Connectors → + Custom MCP Server**, paste the `/mcp` URL and click **Connect**.
4. Gemini automatically discovers `/.well-known/oauth-protected-resource`, opens Umbrella's local consent page, and completes OAuth 2.0 PKCE using your auto-generated `umb_...` token (persisted in `.localbridge/auth-state.json`).

> [!TIP]
> **Fewer Approval Popups in Gemini Web:** Gemini Web asks for approval on mutating tools (`readOnlyHint: false`). Click **Always allow** for a tool name once per session instead of *Allow once*, and use the Companion Prompt below so Gemini batches up to 25 writes/edits into **1 `batch_write` / `batch_edit` call**.

### 2. Claude Web & ChatGPT
1. Click **ChatGPT / Claude Web (URL+Token)** in Observatory.
2. Paste into your Custom Connector / MCP settings (supports `Authorization: Bearer <token>`, `X-LocalBridge-Token`, or `?access_token=<token>`).

### 3. Local AI CLIs (Zero Internet Exposure)
Choose **Tunnel Mode → Local-Only** in Setup Wizard, click **Copy CLI mcpServers JSON**, and paste into your CLI config (`~/.gemini/settings.json`, Claude Code, Codex, or Cursor):

```json
{
  "mcpServers": {
    "umbrella": {
      "url": "http://127.0.0.1:4317/mcp",
      "headers": {
        "Authorization": "Bearer umb_your_auto_generated_token"
      }
    }
  }
}
```

### 4. Enable Live Thoughts & Batch-First Speed ([`CLIENT-PROMPT.md`](CLIENT-PROMPT.md))
Click **Copy Companion Prompt** in Observatory (or copy [`CLIENT-PROMPT.md`](CLIENT-PROMPT.md)) into your **Gemini Gem / Claude Project / ChatGPT Custom Instructions**:

```text
You are connected to Umbrella (LocalBridge Multi-Workspace MCP).
Call `list_workspaces` first when needed, and pass exact `workspace` (e.g. "my-app") + short `note` ("why") on tool calls.
Prefer `batch_read`, `batch_write`, `batch_edit`, and `agy_fast` for multi-file operations (faster and fewer approval prompts than single-file or shell loops).
Before major steps and after key findings, call `report_progress(workspace, thought, saying, step, totalSteps)` so the user can follow your live progress in the Observatory.
```

---

## 🖥️ Observatory & Open-Source Suite Tour

<p align="center">
  <img src="assets/observatory-full.png" alt="Umbrella Full Observatory and Suite Controls" width="100%" />
</p>

| Panel | What You See & Control |
| :--- | :--- |
| **Header & KPI Strip** | Live chat count, active `ALLOWED_ROOTS`, static vs temporary domain badge, `Daemon RAM`, running `Child PIDs`, `Data Returned` (KB + est. tokens), `Files R / W` (`+added / -removed` lines), `Avg Latency`, and `Security Blocks`. |
| **Live Agent Cards** | Per-session card per connected AI (`Gemini`, `Claude`, `ChatGPT`) showing session ID, active workspace + git branch, rolling step pills, live **Thought**, live **Saying**, and current tool target. |
| **MCP Execution Waterfall** | Filterable call timeline (`all` / per-client) with latency bar, payload size, green/amber/red status, and **automatic target workspace inference** (so cross-repo shell commands label the actual target workspace, not a dummy `cwd`). |
| **4 Forensic Subtabs** | **1. Files, Line Ranges & Diffs** (`+ / -` line diffs + per-file **Undo**), **2. Live Terminals & PIDs** (stream stdout/stderr, send `stdin`, **Kill PID**), **3. Tool & KB Breakdown**, **4. Raw JSON-RPC & Security Log**. |
| **1-Click AI Connector Presets** | Instant copy buttons for Gemini Web OAuth URL, Claude/ChatGPT URL+Token, CLI `mcpServers` JSON, and Companion Prompt. |
| **Time-Travel Turn Checkpoints** | Groups file edits by AI turn/session — click **Restore Turn** to roll back an entire multi-file edit batch atomically. |
| **Setup Wizard & Tunnel Config** | Localhost-only editor for comma-separated `ALLOWED_ROOTS`, `ngrok` vs `Local-Only` mode, `NGROK_AUTHTOKEN`, `NGROK_DOMAIN`, plus auto-detection of installed CLIs (`gemini`, `claude`, `codex`, `git`, `code`, `node`). |
| **Cross-AI Handoff Pack** | Save or auto-capture (`update_project_context`) workspace summaries, notes, and next-step todos, then click **Copy Handoff Pack** to continue cleanly in another AI. |

---

## 🛠️ Complete MCP Tool Reference (29 Tools)

### 1. Workspace Discovery & Live Narration
| Tool | Annotation | Description |
| :--- | :--- | :--- |
| `list_workspaces` | Read-only | Scan top-level git/Node folders across all configured `ALLOWED_ROOTS`. |
| `use_workspace` | Read-only | Bind default active workspace (name, `RootName/Repo`, or full path) + git branch to session. |
| `get_workspace_info` | Read-only | Inspect git branch, dirty file count, and `package.json` scripts for a workspace. |
| `report_progress` | Read-only | Broadcast live `thought`, `saying`, `step`, and `totalSteps` to Observatory agent cards. |

### 2. Files, Concurrent Batch Ops & Turn Checkpoints
| Tool | Annotation | Description |
| :--- | :--- | :--- |
| `read_file` | Read-only | Line-numbered file read with optional 1-based `startLine`/`endLine` slicing (or auto-resolved absolute path). |
| `batch_read` | Read-only | Read up to **25 files concurrently** in one MCP round-trip with line ranges. |
| `create_file` | Mutating | Create a new file (optional `overwrite`) with path-jail check + Turn Checkpoint snapshot. |
| `write_file` | Mutating | Overwrite an existing file with inline `+ / -` diff + Turn Checkpoint snapshot. |
| `edit_file` | Mutating | Surgical `oldText` → `newText` replacement (`replaceAll` optional) + Turn Checkpoint snapshot. |
| `batch_write` | Mutating | Create/overwrite up to **25 files concurrently** using per-file locks + Turn Checkpoints. |
| `batch_edit` | Mutating | Apply up to **25 surgical edits concurrently** across files in one MCP call + Turn Checkpoints. |
| `delete_file` | Destructive | Delete a file inside a workspace while preserving pre-delete Turn Checkpoint rollback. |
| `glob_files` | Read-only | Match workspace files by glob pattern (`node_modules` and `.git` skipped). |
| `search_file` | Read-only | Literal/regex search across workspace files (automatically skips sensitive `.env` / key files). |

### 3. Git Inspection
| Tool | Annotation | Description |
| :--- | :--- | :--- |
| `git_status` | Read-only | Run `git status --short -b` in target workspace. |
| `git_branch` | Read-only | Run `git branch -vv` in target workspace. |
| `git_diff` | Read-only | Run `git diff` (optionally scoped to `target`). |
| `git_log` | Read-only | Run `git log --oneline` (up to `50` commits). |
| `git_show` | Read-only | Run `git show --stat` for `HEAD` or specified `rev`. |

### 4. Execution, Managed PIDs & Localhost Verification
| Tool | Annotation | Description |
| :--- | :--- | :--- |
| `run_command` | Mutating | Execute finite shell commands with timeout, output capture, and target workspace inference. |
| `start_process` | Mutating | Launch tracked dev servers/watchers (auto-detects listening localhost port; killed on daemon stop). |
| `read_process_output` | Read-only | Tail buffered stdout/stderr lines from a managed PID. |
| `send_process_input` | Mutating | Write interactive input to a managed PID's `stdin`. |
| `stop_process` | Mutating | Terminate a managed PID and its entire child process tree. |
| `list_processes` | Read-only | List all currently managed background processes with ports & uptime. |
| `http_request` | Mutating | Send HTTP requests strictly to `127.0.0.1` / `localhost` / `::1` for local app verification. |

### 5. Cross-AI Handoff & CLI Bridge
| Tool | Annotation | Description |
| :--- | :--- | :--- |
| `get_project_context` | Read-only | Load persisted `summary`, `notes`, and `todos` for a workspace. |
| `update_project_context` | Mutating | Save shared workspace handoff state to `.localbridge/handoff.json` + broadcast live via SSE. |
| `agy_fast` | Mutating | Run batched `agy-fast --cli` (`search`, `outline`, `slice`, `check`, `edit`) inside a workspace. |

---

## ⚙️ Configuration Reference (`.env`)

Umbrella reads `.env` from the repository root (see [`.env.example`](.env.example); auto-created on first run):

| Variable | Default | Description |
| :--- | :--- | :--- |
| `MCP_PORT` | `4317` | Local HTTP port for Observatory `/ui` and `/mcp`. |
| `ALLOWED_ROOTS` | Auto-detected | Comma- or semicolon-separated workspace roots (e.g. `~/Desktop, C:\Projects`). |
| `ALLOWED_ROOT` | First root | Single-root fallback when `ALLOWED_ROOTS` is unset. |
| `MCP_AUTH_TOKEN` | Auto (`umb_...`) | Secret Bearer / OAuth token auto-generated on first boot. |
| `TUNNEL_PROVIDER` | `ngrok` | `ngrok` for Web AIs, or `none` for Local-Only CLI mode. |
| `NGROK_AUTHTOKEN` | *(empty)* | Your ngrok authtoken for HTTPS tunneling. |
| `NGROK_DOMAIN` | *(empty)* | Optional free static ngrok domain so your `/mcp` URL never changes on restart. |
| `TURBO_MODE` | `true` | Auto-executes tool calls (`false` triggers Observatory Approval Gate for deletions & risky commands). |
| `MAX_FILE_BYTES` | `5242880` | Max single file read/write size in bytes (`5 MB`). |
| `COMMAND_TIMEOUT_MS` | `120000` | Timeout in ms for finite `run_command` executions (`120s`). |

---

## 📜 CLI & Desktop Shortcut Reference

`package.json` exposes both `umbrella` and `localbridge` binaries (`bin/cli.mjs`):

```bash
npm start            # Start daemon detached in background + open Observatory app window
npm run status       # Check ONLINE / OFF (0 MB RAM), URLs, domain mode, and active roots
npm stop             # Stop daemon, ngrok tunnel & entire child PID tree (0 MB RAM)
npm run ui           # Open Observatory window (Edge/Chrome --app on Windows, open/xdg-open on macOS/Linux)
npm run setup        # Interactive CLI setup wizard (ALLOWED_ROOTS, ngrok token, static domain)
npm run shortcut     # Create Desktop shortcut (Umbrella.lnk / Umbrella.command / Umbrella.desktop)
npm test             # Run security, multi-root, batch ops, OAuth PKCE, checkpoint & UI JS checks
```

---

## 🔒 Security & `0 MB` Idle Architecture

- **Loopback-Locked Admin Plane:** `isLocalOnlyRequest` rejects non-loopback sockets, non-localhost `Host`/`Origin` headers, and any request containing `X-Forwarded-For`, `X-Forwarded-Host`, `X-Forwarded-Proto`, or `Forwarded`.
- **Canonical Realpath Jail:** `WorkspaceManager` resolves deepest existing ancestors via `fs.realpathSync` so `..` traversal and symlinks cannot escape `ALLOWED_ROOTS`.
- **Sensitive File Filtering:** `search_file` filters out `.env*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa`, `id_ed25519`, `credentials.json`, and `secrets.*`.
- **Per-File Concurrency Locks:** Mutating operations lock strictly on `<workspace>/<relPath>`, letting parallel AI chats edit different files concurrently without race conditions.
- **Built-in IPv4 `CONNECT` Proxy:** Eliminates `@ngrok/ngrok` hang/timeout issues on networks with broken IPv6 DNS/routing.
- **Deterministic Shutdown (`0 MB`):** Stopping Umbrella kills tracked child PIDs (`taskkill /T /F` on Windows, process group signals on Unix), closes MCP transports and the ngrok listener, cleans up `.localbridge/daemon.pid`, and exits cleanly.

---

## 🩹 Troubleshooting & FAQ

<details>
<summary><strong>Tunnel stalls or times out on startup</strong></summary>
Umbrella automatically routes `@ngrok/ngrok` through a local IPv4 `CONNECT` proxy (`127.0.0.1`) and enforces a 35s non-blocking tunnel timeout so local `/ui` and `http://127.0.0.1:4317/mcp` always start within `<1s`. Verify `NGROK_AUTHTOKEN` in `.env` or switch to `TUNNEL_PROVIDER=none` for local CLI usage.
</details>

<details>
<summary><strong>Gemini Web shows "URL changed" or asks to re-authorize after restart</strong></summary>
Claim 1 free static domain in your ngrok Dashboard (<strong>Domains</strong>) and set <code>NGROK_DOMAIN</code> in the Setup Wizard. Umbrella persists OAuth client registrations and refresh tokens in <code>.localbridge/auth-state.json</code> so your connector survives restarts cleanly.
</details>

<details>
<summary><strong>"Path traversal blocked" or workspace not listed</strong></summary>
Confirm the parent directory of your repository is listed in <code>ALLOWED_ROOTS</code> (Setup Wizard -> comma-separated roots, e.g. <code>~/Desktop, C:\Projects</code>). Umbrella treats immediate subfolders under each root as workspaces.
</details>

<details>
<summary><strong>Why do multiple files still prompt once in Gemini Web?</strong></summary>
Gemini Web enforces browser-side approval for tools marked <code>readOnlyHint: false</code>. Paste <a href="CLIENT-PROMPT.md"><code>CLIENT-PROMPT.md</code></a> into your Gem instructions so Gemini uses <code>batch_write</code> / <code>batch_edit</code> (up to 25 files per prompt) and <code>batch_read</code> (read-only, zero prompt).
</details>

---

## 📂 Repository Layout

```text
Umbrella/
├── bin/cli.mjs             # Cross-platform CLI (`start`, `stop`, `status`, `ui`, `setup`, `shortcut`)
├── scripts/control.ps1     # Windows system tray & Observatory launcher
├── src/
│   ├── server.mjs          # HTTP server, IPv4 tunnel proxy, SSE & localhost-locked /api/*
│   ├── auth.mjs            # Bearer token + full OAuth 2.0 PKCE & dynamic client registration
│   ├── config.mjs          # Zero-hardcoded-path .env & multi-root ALLOWED_ROOTS loader
│   ├── workspace.mjs       # Multi-root workspace scan, canonical path jail & per-file locks
│   ├── tools.mjs           # 29 MCP tools (batch_read/write/edit, git, agy_fast, checkpoints)
│   ├── telemetry.mjs       # Live session state, waterfall events, Turn Checkpoints & audit logs
│   ├── processes.mjs       # Tracked command runner & managed background PID trees
│   ├── gate.mjs            # Turbo Mode vs Approval Gate for destructive operations
│   ├── ui.mjs              # Observatory HTML loader
│   └── ui.html             # Self-contained Forensic Mission Observatory & Setup Suite
├── tests/smoke.test.mjs    # Automated security, multi-root, batch ops, OAuth & UI test suite
├── assets/                 # Observatory screenshots, animated demo SVG & Windows icon
├── AGENTS.md               # 1-prompt AI auto-setup instructions
├── CLIENT-PROMPT.md        # Companion prompt for live Thoughts & batch-first speed
├── .env.example            # Clean configuration template
└── LICENSE                 # MIT License
```

---

## 📄 License

MIT © [Vrund Upadhyay](https://github.com/Vrund-11)
