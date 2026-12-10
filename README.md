<div align="center">

# ☂️ Umbrella (LocalBridge)

**Code, edit, and run local projects using the free browser AIs you already have (`Gemini Web`, `ChatGPT`, `Claude Web`) — zero API bill, with a Safe Execution Gate, live diffs, 1-click undo, and cross-AI handoff.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20.0.0-22c55e.svg)](https://nodejs.org/)
[![CI](https://github.com/Vrund-11/Umbrella/actions/workflows/ci.yml/badge.svg)](https://github.com/Vrund-11/Umbrella/actions/workflows/ci.yml)
[![Security Policy](https://img.shields.io/badge/Security-Threat%20Model-f59e0b.svg)](SECURITY.md)

[Quick Start](#-quick-start) · [Step-by-Step Demo](#-how-umbrella-works-step-by-step) · [Connect Your AI](#-connect-your-ai-pick-your-client) · [Workflow Recipes](#-interactive-workflow-recipes) · [Security Model](#-security--safety-gate)

<br/>

<img src="assets/umbrella-demo.webp" alt="Umbrella Step-by-Step Live Demo — Free Browser AI Coding, Secret Blocking, Safe Gate Approval, Undo and Cross-AI Handoff" width="100%" />

<sub>🎥 <strong><a href="assets/umbrella-demo.mp4">Watch / download full HD MP4 video (<code>assets/umbrella-demo.mp4</code>)</a></strong> — recorded live against a real local Umbrella server &amp; Chromium dashboard.</sub>

</div>

---

## 🎯 Who This Is For

Ran out of API credits or CLI tokens? Browser AI chats (**Gemini Web, ChatGPT, Claude Web**) already have generous free/subscription tiers — they just cannot touch files or run tests on your computer.

**Umbrella bridges any browser AI to your local project folders** with guardrails built for everyday developers:

- **Use the AI chat you already have** — no API keys or extra subscriptions needed.
- **Safe by default (`TURBO_MODE=false`)** — shell commands and file deletes pause for your 1-click **Approve / Reject** in the local dashboard (or flip **Turbo Mode** on anytime when you want hands-free full shell access).
- **Secrets stay off-limits** — `.env`, `.pem`, `.key`, `id_rsa`, `credentials.json`, and `.localbridge/` are blocked across read, search, glob, and edit tools (`.env.example` stays readable).
- **1-click Turn Undo** — every AI edit batch creates an atomic checkpoint you can roll back instantly.
- **Switch AIs mid-task** — when one free chat hits its message limit, copy the **Handoff Pack** and continue seamlessly in another AI without re-explaining your codebase.

> [!NOTE]
> **Laptop Awake vs. Off:** Browser/phone AIs connect to your local machine over HTTPS while your computer is awake and Umbrella is running. If your laptop is powered off, use GitHub-based connectors directly and `git pull` when back on your PC.

---

## 🎬 How Umbrella Works (Step by Step)

<details open>
<summary><strong>Click to view the 6-step workflow shown in the demo above</strong></summary>

1. **Launch & lock folders:** Start Umbrella (`npm start` or `npx umbrella-localbridge`). It exposes only the folders you allow (`ALLOWED_ROOTS`) and opens the localhost-only Dashboard (`http://127.0.0.1:4317/ui`).
2. **Copy your connector URL:** Pick `ngrok`, free **Cloudflare Quick Tunnel** (`cloudflared`), or **Local-Only** mode, then copy the endpoint with 1 click.
3. **AI inspects & edits code (secrets blocked):** Your browser AI reads code and edits files with live `+ / -` line diffs. Any attempt to read `.env` or SSH keys is blocked automatically.
4. **Safe Gate pauses shell commands:** When `TURBO_MODE=false` (default), `npm test` or any shell command triggers an **Approval Needed** banner in your Dashboard until you click **Approve**.
5. **1-Click Turn Rollback:** Don't like an AI's changes? Click **Restore Turn** to revert an entire multi-file edit batch cleanly.
6. **Hand off when chat limits hit:** Click **Copy Handoff Pack** (`get_project_context` / `update_project_context`) and paste into Claude, Gemini, or ChatGPT to pick up at the exact line you left off.

</details>

```mermaid
flowchart LR
  subgraph Web["Free Browser / Mobile AIs"]
    G["Gemini Web (OAuth 2.0 PKCE)"]
    C["Claude Web / ChatGPT (Bearer or URL+Token)"]
  end

  subgraph CLI["Local AIs (127.0.0.1 Only)"]
    L["Gemini CLI / Claude Code / Codex / Cursor"]
  end

  subgraph Umbrella["Umbrella Bridge · 127.0.0.1:4317"]
    TUN["Tunnel (Cloudflare / ngrok / None)"]
    MCP["/mcp + /oauth/*"]
    GUARD["Path Jail + Secret Guard + Safe Gate"]
    UI["Localhost-Only /ui Dashboard (X-Umbrella-Admin)"]
  end

  subgraph PC["Your Machine"]
    WS["ALLOWED_ROOTS (Project Folders)"]
    CP[".localbridge/ (Checkpoints & Handoff)"]
  end

  G & C -->|HTTPS| TUN --> MCP
  L -->|HTTP| MCP
  MCP --> GUARD --> WS
  GUARD --> UI
  GUARD --> CP
```

---

## 🚀 Quick Start

**Requirements:** [Node.js >= 20](https://nodejs.org/) (`node -v`) and `git`.

<details open>
<summary><strong>Option 1 — Run directly with <code>npx</code> (fastest)</strong></summary>

```bash
npx umbrella-localbridge setup
npx umbrella-localbridge start
```

Config and `.localbridge/` state are stored safely under `~/.umbrella/` when launched via `npx`.

</details>

<details>
<summary><strong>Option 2 — Clone & customize locally</strong></summary>

```bash
git clone https://github.com/Vrund-11/Umbrella.git
cd Umbrella
npm install
npm test        # Verify path jail, Safe Gate, OAuth & batch tools pass
npm start       # Starts server on 127.0.0.1:4317 and opens Dashboard
```

Optional 1-click Desktop launcher (Windows `.lnk`, macOS `.command`, Linux `.desktop`):

```bash
npm run shortcut
```

</details>

<details>
<summary><strong>Option 3 — 1-Prompt setup inside an AI coding tool (<code>AGENTS.md</code>)</strong></summary>

Open this repo in Antigravity, Claude Code, Gemini CLI, Codex, or Cursor and tell it:

> *"Set up Umbrella for me using AGENTS.md."*

</details>

---

## 🔌 Connect Your AI (Pick Your Client)

<details open>
<summary><strong>1. Gemini Web (<code>gemini.google.com</code>) — OAuth 2.0 PKCE</strong></summary>

1. In the Dashboard **Setup Wizard**, choose **Cloudflare Quick Tunnel** (`cloudflared`, no account needed) or **ngrok**.
2. Click **Gemini Web (OAuth URL)** to copy `https://<your-tunnel>/mcp`.
3. In **Gemini Web → Connectors → + Custom MCP Server**, paste the URL and click **Connect**.
4. Enter your `umb_...` token from the Dashboard when prompted.

</details>

<details>
<summary><strong>2. ChatGPT &amp; Claude Web — Bearer or URL+Token</strong></summary>

1. Click **ChatGPT / Claude Web (URL+Token)** in the Dashboard (or use OAuth / `Authorization: Bearer <token>` if your connector supports custom headers/OAuth).
2. Paste into your Custom Connector settings.

> [!WARNING]
> **Treat URL+Token links like your computer password.** `?access_token=umb_...` carries your full auth secret inside the URL and can appear in browser history or screenshots. Never share or screenshot it. To disable query-string tokens completely, set `ALLOW_QUERY_TOKEN=false` in `.env`.

</details>

<details>
<summary><strong>3. Local AI CLIs (Zero Internet Exposure)</strong></summary>

Set Tunnel Mode to **Local-Only (`none`)**, click **Copy CLI mcpServers JSON**, and paste into your CLI config (`~/.gemini/settings.json`, Claude Code, Codex, or Cursor):

```json
{
  "mcpServers": {
    "umbrella": {
      "url": "http://127.0.0.1:4317/mcp",
      "headers": {
        "Authorization": "Bearer umb_your_generated_token"
      }
    }
  }
}
```

</details>

<details>
<summary><strong>4. Companion Prompt — Paste into Gem / Project Instructions (<code>CLIENT-PROMPT.md</code>)</strong></summary>

```text
You are connected to Umbrella (LocalBridge Multi-Workspace MCP).
Call `list_workspaces` first when needed, and pass exact `workspace` (e.g. "my-app") + short `note` ("why") on tool calls.
Prefer `batch_read`, `batch_write`, and `batch_edit` for multi-file operations (faster and fewer approval prompts than single-file or shell loops).
Before major steps and after key findings, call `report_progress(workspace, thought, saying, step, totalSteps)` so the user can follow your live progress in the Dashboard.
```

</details>

---

## 🧩 Interactive Workflow Recipes

<details>
<summary><strong>Recipe A — Build a feature for free in Gemini / ChatGPT Web</strong></summary>

Paste into your browser AI after connecting Umbrella:

```text
List my workspaces with `list_workspaces`, inspect `<my-project>`, and propose a plan before editing.
Use `batch_read` to inspect related files, then apply changes with `batch_edit` or `batch_write`.
Finally run tests with `run_command` and wait for my approval in the Dashboard.
```

</details>

<details>
<summary><strong>Recipe B — Switch AIs when your free chat hits its limit</strong></summary>

1. Before closing the first chat (or right from the Dashboard), save state:
   ```text
   Call `update_project_context` on workspace "<my-project>" with a short summary, key notes, and next todos.
   ```
2. Open your second AI (e.g., Claude Web or ChatGPT), click **Copy Handoff Pack** in the Dashboard, and paste it — or tell the new AI:
   ```text
   Call `get_project_context` for workspace "<my-project>" and continue from the next todo.
   ```

</details>

<details>
<summary><strong>Recipe C — Roll back an entire AI edit turn</strong></summary>

1. Open **Time-Travel Turn Checkpoints** in the Dashboard (`http://127.0.0.1:4317/ui`).
2. Click **Restore Turn** on the turn you want to revert — every file created or modified in that batch snaps back to its exact previous bytes.

</details>

---

## 🖥️ Live Dashboard Preview

<p align="center">
  <img src="assets/observatory-hero.png" alt="Umbrella Live MCP Dashboard showing Agent Card, Blocked Secret Read, Waterfall and Live Diffs" width="100%" />
</p>

<details>
<summary><strong>Expand full Dashboard tour (all panels &amp; controls)</strong></summary>

<br/>
<img src="assets/observatory-full.png" alt="Umbrella Full Dashboard Tour" width="100%" />

- **Header & Safety Switch:** Toggle between **Safety Gate: ON** (`TURBO_MODE=false`, pauses shell commands & deletes for approval) and **Turbo Mode** (hands-free full shell access), inspect token, or stop cleanly.
- **Live Agent Cards & Waterfall:** Watch per-client Thoughts, Sayings, latency bars, `+ / -` line diffs, terminal stdout/stderr, and blocked security calls.
- **Setup Wizard:** Configure `ALLOWED_ROOTS`, choose `ngrok`, `cloudflared`, or `Local-Only`, and detect installed CLIs (`gemini`, `claude`, `codex`, `git`, `code`, `node`, `cloudflared`, `tailscale`).

</details>

---

## 🔒 Security & Safety Gate

Read [SECURITY.md](SECURITY.md) for the complete threat model. Summary:

- **Localhost-locked admin routes:** `/ui`, `/events`, and `/api/*` reject non-loopback IPs, bad `Host`/`Origin` headers, and forwarded proxy headers. Mutating `/api/*` endpoints also require a per-process `X-Umbrella-Admin` secret, and `http_request` is blocked from calling Umbrella's own control port.
- **Realpath path jail:** `WorkspaceManager` resolves symlinks/junctions before validating `ALLOWED_ROOTS` containment.
- **Sensitive-file guard across all tools:** `.env*` (except `.env.example`/`.sample`/`.template`), keys (`*.pem`, `*.key`, `id_rsa`, `id_ed25519`), `credentials.json`, `secrets.*`, and `.localbridge/` are blocked on `read_file`, `batch_read`, `write_file`, `edit_file`, `create_file`, `delete_file`, `batch_*`, `glob_files`, and `search_file` unless `ALLOW_SENSITIVE_FILES=true`.
- **Safe default root & gate:** `TURBO_MODE=false` by default, and unset `ALLOWED_ROOTS` falls back to `~/umbrella-projects` rather than exposing `~` (`~/.ssh`).

---

## 🛠️ Configuration & Reference

<details>
<summary><strong>Environment variables (<code>.env</code>)</strong></summary>

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `MCP_PORT` | `4317` | Local HTTP port on `127.0.0.1` |
| `ALLOWED_ROOTS` | Auto (`Desktop` / `~/umbrella-projects`) | Comma-separated parent directories exposed as workspaces |
| `MCP_AUTH_TOKEN` | Auto (`umb_...`) | Secret token for OAuth / Bearer / optional query auth |
| `TURBO_MODE` | `false` | `false` gates shell commands & deletes; `true` allows hands-free execution |
| `TUNNEL_PROVIDER` | `ngrok` | `ngrok` \| `cloudflared` \| `none` |
| `NGROK_AUTHTOKEN` | `""` | Free token from ngrok Dashboard |
| `NGROK_DOMAIN` | `""` | Optional static ngrok domain |
| `ALLOW_QUERY_TOKEN` | `true` | Set `false` to disable `?access_token=` links and require OAuth/Bearer headers |
| `ALLOW_SENSITIVE_FILES` | `false` | Set `true` only if you intentionally want AI to read/edit `.env` or key files |
| `AGY_FAST_PATH` | `""` | Optional path to local `agy-fast` CLI (tool registers only when found) |

</details>

<details>
<summary><strong>MCP Tools (28 core + optional <code>agy_fast</code>)</strong></summary>

- **Workspaces & Progress:** `list_workspaces`, `use_workspace`, `get_workspace_info`, `report_progress`
- **Files & Batch Ops:** `read_file`, `batch_read`, `write_file`, `edit_file`, `create_file`, `delete_file`, `batch_write`, `batch_edit`, `glob_files`, `search_file`
- **Git:** `git_status`, `git_branch`, `git_diff`, `git_log`, `git_show`
- **Execution & Local Verification:** `run_command`, `start_process`, `read_process_output`, `send_process_input`, `stop_process`, `list_processes`, `http_request`
- **Cross-AI Handoff:** `get_project_context`, `update_project_context`
- **Optional:** `agy_fast` (registered only if `AGY_FAST_PATH` or local plugin exists)

</details>

<details>
<summary><strong>CLI commands &amp; troubleshooting</strong></summary>

```bash
umbrella start       # Start daemon and open Dashboard
umbrella status      # Show local/public URLs and allowed roots
umbrella stop        # Stop daemon and all child processes cleanly
umbrella setup       # Interactive .env setup (roots + ngrok / cloudflared / none)
umbrella ui          # Reopen Dashboard window
umbrella shortcut    # Create Desktop launcher
```

- **Tunnel not connecting?** Install `cloudflared` and pick **Cloudflare Quick Tunnel** in Setup Wizard (no account needed), or paste your free `NGROK_AUTHTOKEN`.
- **Too many browser approval popups?** Use `batch_write` / `batch_edit` (up to 25 files per call) via `CLIENT-PROMPT.md`.

</details>

---

## 🤝 Contributing & License

Contributions welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

MIT © [Vrund Upadhyay](https://github.com/Vrund-11)
