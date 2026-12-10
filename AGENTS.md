# AGENTS.md — 1-Prompt AI Auto-Setup for Umbrella (LocalBridge OS)

If a user hands you this repository in **Antigravity, Claude Code, Gemini CLI, Codex, or Cursor** and says *"Set up Umbrella for me"*, execute these exact steps automatically without asking unnecessary questions:

## Step-by-Step Automated Setup Procedure

1. **Check Node.js (>= 20):**
   ```bash
   node -v
   ```
   If Node.js < 20 is installed, instruct the user to upgrade Node.js first.

2. **Install Dependencies:**
   ```bash
   npm install
   ```

3. **Run Verification Suite:**
   ```bash
   npm test
   ```
   Verify all smoke, OAuth PKCE, localhost-only security, checkpoint restore, and handoff tests pass.

4. **Initialize `.env` (Zero Hardcoded Paths):**
   - If `.env` does not exist, copy `.env.example` to `.env` (or start the server once to auto-generate `MCP_AUTH_TOKEN`).
   - Do **not** hardcode another machine's username; leave `ALLOWED_ROOT=` blank to auto-detect the user's Desktop folder, or set it to their preferred projects folder (e.g. `~/Desktop` or `D:\Projects`).

5. **Detect & Wire Local AI CLIs (Optional Auto-Connect):**
   - Detect installed CLIs: `gemini`, `claude`, `codex`, `cursor`.
   - Offer or wire the local MCP entry using `http://127.0.0.1:4317/mcp` and `Authorization: Bearer <MCP_AUTH_TOKEN>` from `.env`.
   - For **Gemini Web / Claude Web / ChatGPT**, ask the user only for their free `NGROK_AUTHTOKEN` (and optional free static `NGROK_DOMAIN` from ngrok Dashboard -> Domains so the URL never changes on restart), save it to `.env`, or let them paste it into the browser **Setup Wizard**.

6. **Create 1-Click Desktop Shortcut:**
   ```bash
   npm run shortcut
   ```
   - **Windows:** Creates `Umbrella.lnk` on Desktop with system tray + isolated Edge/Chrome app window.
   - **macOS:** Creates executable `Umbrella.command` on Desktop.
   - **Linux:** Creates executable `Umbrella.desktop` launcher.

7. **Start Umbrella & Open Observatory:**
   ```bash
   npm start
   ```
   Confirm `http://127.0.0.1:4317/ui` opens, copy the MCP URL for the user, and remind them:
   - Paste the 3-line prompt from `CLIENT-PROMPT.md` into their Gemini Gem / Claude Project / ChatGPT Custom Instructions to see live **Thoughts & Sayings**.
   - Click **Bridge: ON · Turn OFF (0 MB)** anytime to kill all child processes and return to `0 MB` RAM.
