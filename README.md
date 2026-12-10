<div align="center">

# ☂️ Umbrella (LocalBridge OS)

**Zero-config, `0 MB` idle MCP bridge connecting Gemini Web, ChatGPT, Claude Web, and local AI CLIs to your local project roots — with a live Forensic Mission Observatory.**

`MIT License` · `Node.js >= 20` · `0 MB Idle RAM` · `23 Multi-Workspace Tools` · `Streamable HTTP + OAuth 2.0 PKCE`

<br/>

<img src="assets/observatory-hero.png" alt="Umbrella Forensic Mission Observatory" width="100%" />

</div>

---

## ✨ Why Umbrella?

Browser AI assistants (**Gemini Web, Claude Web, ChatGPT**) are trapped inside the browser tab — they cannot read your local repositories, edit files, run tests, or inspect git diffs. Meanwhile, heavy background daemons drain laptop battery even when you are not coding.

**Umbrella** solves both:
- **`0 MB` RAM When Stopped:** Starts on demand from a single Desktop shortcut (`Umbrella.lnk` / `.command` / `.desktop`) and shuts down its entire process tree (`Node` + `ngrok` + spawned dev servers) with one click.
- **Multi-Root Workspace Discovery (`ALLOWED_ROOTS`):** Expose multiple parent directories at once (e.g., `~/Desktop, C:\Projects`) without repetitive folder-permission dialogs, complete with **per-file write locks** so parallel AI chats can edit different files simultaneously.
- **Forensic Mission Observatory (`127.0.0.1:4317/ui`):** Watch live **AI Thoughts & Sayings**, a real-time **MCP Execution Waterfall** (with automatic cross-repo target inference), inline **line-numbered diffs**, live terminal stdout/stdin, and token/KB budgets across multiple concurrent AI chats.
- **High-Speed Batched File Operations:** Includes `batch_read`, `batch_write`, and `batch_edit` (up to 25 files concurrently per MCP round-trip) for dramatically faster multi-file edits and fewer approval prompts.
- **Time-Travel Turn Checkpoints:** Every single-file or batched edit made by an AI is automatically grouped into a restorable turn checkpoint — roll back multi-file edits in 1 click.
- **Cross-AI Handoff Pack:** Switch mid-task from **Gemini → Claude → ChatGPT** without re-explaining your codebase.
- **Strict Localhost-Only Control Plane:** The Observatory UI, `/api/setup`, undo/checkpoint endpoints, and process controls reject all reverse-proxy (`X-Forwarded-*`), non-loopback `Host`, and cross-origin traffic, locking administration strictly to `127.0.0.1`.

---

## 🎬 How It Works (Animated Workflow Walkthrough)

<p align="center">
  <img src="assets/umbrella-demo.svg" alt="Umbrella 60-Second Workflow Demo" width="100%" />
</p>

---

## 🤖 Option A: 1-Prompt AI Auto-Setup (Antigravity / Claude Code / Gemini CLI / Cursor)

This repository ships with **[`AGENTS.md`](AGENTS.md)** so your AI coding agent can install, verify, configure, and create your Desktop shortcut automatically.

1. Clone or open this repository in **Antigravity, Claude Code, Gemini CLI, Codex, or Cursor**.
2. Paste this single prompt:

```text
Follow AGENTS.md to set up Umbrella on my machine, run tests, create my Desktop shortcut, and start the Observatory.
```

Your AI agent will automatically run `npm install`, verify `npm test`, initialize `.env`, run `npm run shortcut`, and launch the Observatory UI.

---

## ⚡ Option B: 60-Second Manual Setup (Step-by-Step)

### Step 1 — Clone & Install
```bash
git clone https://github.com/Vrund-11/Umbrella.git
cd Umbrella
npm install
```

### Step 2 — Create Your 1-Click Desktop Shortcut
```bash
npm run shortcut
```
- **Windows:** Creates `Umbrella.lnk` on your Desktop with a system tray menu and an isolated Edge/Chrome app window.
- **macOS:** Creates an executable `Umbrella.command` launcher on your Desktop.
- **Linux:** Creates an executable `Umbrella.desktop` launcher on your Desktop.

### Step 3 — Launch Umbrella Observatory
```bash
npm start
```
This starts the local MCP server on `http://127.0.0.1:4317`, auto-generates a secret `umb_...` auth token in `.env`, and opens **Umbrella · Forensic Mission Observatory**.

### Step 4 — Configure Root Folders & Tunnel in the Setup Wizard
Scroll down to **Setup Wizard & Tunnel Config** inside the Observatory UI:
1. **Root Project Folders (`ALLOWED_ROOTS`):** Defaults automatically to your `Desktop` folder, or enter comma-separated directories (e.g., `~/Desktop, C:\Projects`). Every subfolder across those roots is instantly discoverable as a workspace.
2. **ngrok Authtoken:** Paste your free `NGROK_AUTHTOKEN` so browser AIs (Gemini Web, Claude Web, ChatGPT) can reach your machine over HTTPS. *(Or choose **Local-Only** mode if you only use local CLIs.)*
3. **Free Static ngrok Domain (Recommended):** Claim your 1 free static domain in the ngrok Dashboard (**Domains**) and paste it into **Free Static ngrok Domain**.
   - **With a static domain:** Your `/mcp` URL stays **identical forever** — even after clicking **Turn OFF (0 MB)** and restarting!
   - **Without a static domain:** Observatory displays an amber **`Temporary URL · Changes on Restart`** badge so you know to re-copy the URL after a reboot.

---

## 🔌 Connecting AI Clients

### 1. Gemini Web (OAuth 2.0 PKCE — Zero Manual Headers)
1. In Observatory, click **Copy URL (Gemini)** (copies `https://<your-domain>/mcp`).
2. Open **Gemini Web → Settings / Connectors → Add Custom MCP Server** and paste the URL.
3. Gemini automatically discovers `/.well-known/oauth-protected-resource`, opens Umbrella's local authorization screen, and completes OAuth 2.0 PKCE using your `umb_...` token.

### 2. Claude Web & ChatGPT
1. Click **Copy URL+Token (Claude/GPT)** in Observatory.
2. Paste the URL into your MCP connector settings (or pass `Authorization: Bearer <MCP_AUTH_TOKEN>`).

### 3. Gemini CLI / Claude Code / Codex / Cursor (Local Mode)
Click **Copy CLI mcpServers JSON** in Observatory and paste it into your CLI's MCP config:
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

### 4. Enable Live "Thoughts & Sayings" (Companion Prompt)
Copy the prompt from [`CLIENT-PROMPT.md`](CLIENT-PROMPT.md) (or click **Copy Companion Prompt** in the UI) and paste it into your Gemini Gem / Claude Project / ChatGPT Custom Instructions.

---

## 🖥️ Full Observatory & Open-Source Suite Preview

<p align="center">
  <img src="assets/observatory-full.png" alt="Umbrella Full Observatory and Open-Source Suite" width="100%" />
</p>

---

## 🛠️ Available MCP Tools (23 Multi-Workspace Tools)

| Category | Tools | What They Do |
| :--- | :--- | :--- |
| **Workspace & Live Narration** | `list_workspaces`, `use_workspace`, `get_workspace_info`, `report_progress` | Discover project folders across `ALLOWED_ROOTS`, switch active repos, and stream live `thought` + `saying` progress cards. |
| **Files, Batch Ops & Checkpoints** | `read_file`, `batch_read`, `write_file`, `batch_write`, `edit_file`, `batch_edit`, `create_file`, `delete_file`, `glob_files`, `search_file` | Ranged line reads, surgical edits with inline diff rendering, 25-file concurrent batch reads/writes/edits, and automatic pre-edit snapshots for 1-click Turn Checkpoints. |
| **Git Inspection** | `git_status`, `git_branch`, `git_diff`, `git_log`, `git_show` | Read-only repository inspection per workspace. |
| **Process & Localhost** | `run_command`, `start_process`, `read_process_output`, `send_process_input`, `stop_process`, `list_processes`, `http_request` | Run tests and background dev servers with live log streaming, stdin input, localhost-only HTTP checks, and full tree-kill cleanup. |
| **Cross-AI Memory** | `get_project_context`, `update_project_context` | Persist shared summaries, notes, and next-step todos across Gemini, Claude, and ChatGPT. |

---

## 🔒 Security & `0 MB` Idle Architecture

- **Localhost-Only Control Plane:** `/ui`, `/events`, and all `/api/*` routes verify loopback socket IP, `Host`, `Origin`, and reject any request carrying `X-Forwarded-For`, `X-Forwarded-Host`, `X-Forwarded-Proto`, or `Forwarded` headers. External tunnel visitors can **only** reach `/mcp` (with valid Bearer/OAuth credentials) and OAuth discovery endpoints.
- **Secret File Protection:** `search_file` automatically skips `.env`, `*.pem`, `*.key`, `id_rsa`, `id_ed25519`, `credentials.json`, and `auth-state.json`.
- **Per-File Write Locks:** Concurrent AI sessions can safely edit different files inside the same repository without blocking one another, while conflicting writes to the same file are queued cleanly.
- **IPv4 Tunnel Stability:** Includes a built-in local IPv4 `CONNECT` proxy so `@ngrok/ngrok` connects reliably even on networks with broken IPv6 routing.
- **True `0 MB` Shutdown:** Clicking **Bridge: ON · Turn OFF (0 MB)** (or running `npm stop`) kills all child processes, closes the tunnel, deletes `.localbridge/daemon.pid`, and exits cleanly with a 2.5s hard-exit guard.

---

## 📜 CLI Commands

```bash
npm start            # Start daemon in background + open Observatory app window
npm run status       # Check if Umbrella is ONLINE or OFF (0 MB RAM)
npm stop             # Stop daemon, ngrok tunnel & all child processes (0 MB RAM)
npm run ui           # Re-open the Observatory window
npm run setup        # Interactive terminal setup wizard (multi-root + ngrok)
npm run shortcut     # Create 1-click Desktop shortcut (Windows / macOS / Linux)
npm test             # Run automated verification & security test suite
```

---

## 📄 License

MIT © [Vrund Upadhyay](https://github.com/Vrund-11)
