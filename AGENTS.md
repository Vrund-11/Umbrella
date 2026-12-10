# AGENTS.md — 1-Prompt AI Auto-Setup for Umbrella

If a user hands you this repository in **Antigravity, Claude Code, Gemini CLI, Codex, or Cursor** and says *"Set up Umbrella for me"*, execute these steps:

1. **Check Node.js (>= 20):**
   ```bash
   node -v
   ```
2. **Install Dependencies:**
   ```bash
   npm install
   ```
3. **Run Verification Suite:**
   ```bash
   npm test
   ```
   Verify all path-jail, Safe Gate, OAuth PKCE, checkpoint restore, and handoff tests pass.
4. **Initialize `.env`:**
   - Copy `.env.example` to `.env` if absent (or start the server once to auto-generate `MCP_AUTH_TOKEN`).
   - Leave `ALLOWED_ROOTS=` set to the user's explicit project parent folder (never expose `~` unless explicitly requested), and keep `TURBO_MODE=false` as the safe default unless the user asks for hands-free Turbo Mode.
5. **Configure Tunnel (if connecting Web AIs):**
   - **Cloudflare Quick Tunnel:** set `TUNNEL_PROVIDER=cloudflared` (free, no account required if `cloudflared` is installed).
   - **ngrok:** ask the user for `NGROK_AUTHTOKEN` (and optional static `NGROK_DOMAIN`) and set `TUNNEL_PROVIDER=ngrok`.
   - **Local CLIs only:** set `TUNNEL_PROVIDER=none`.
6. **Optional Desktop Shortcut & Start:**
   ```bash
   npm run shortcut
   npm start
   ```
   Confirm `http://127.0.0.1:4317/ui` opens and share `CLIENT-PROMPT.md` so their AI reports live progress and uses batch file tools.
