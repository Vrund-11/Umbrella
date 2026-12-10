import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DAEMON_ROOT = path.resolve(__dirname, '..');
const IS_LOCAL_CLONE = fs.existsSync(path.join(DAEMON_ROOT, '.git'));
export const DATA_ROOT = process.env.UMBRELLA_HOME
  ? path.resolve(process.env.UMBRELLA_HOME)
  : (IS_LOCAL_CLONE ? DAEMON_ROOT : path.join(os.homedir(), '.umbrella'));
export const ENV_PATH = path.join(DATA_ROOT, '.env');
export const EXAMPLE_ENV_PATH = path.join(DAEMON_ROOT, '.env.example');
export const STATE_DIR = path.join(DATA_ROOT, '.localbridge');
export const AUDIT_LOG_PATH = path.join(STATE_DIR, 'logs', 'audit.jsonl');
export const CONTEXT_DIR = path.join(STATE_DIR, 'context');
export const HANDOFF_PATH = path.join(STATE_DIR, 'handoff.json');
export const AUTH_STATE_PATH = path.join(STATE_DIR, 'auth-state.json');
export const PID_PATH = path.join(STATE_DIR, 'daemon.pid');
export const ADMIN_TOKEN_PATH = path.join(STATE_DIR, 'admin.token');
export const TRAY_PID_PATH = path.join(STATE_DIR, 'tray.pid');
export const UI_PROFILE_DIR = path.join(STATE_DIR, 'ui-profile');

export function getDefaultAllowedRoot() {
  const home = os.homedir();
  const candidates = [
    path.join(home, 'OneDrive', 'Desktop'),
    path.join(home, 'Desktop'),
    path.join(home, 'Projects')
  ];
  for (const dir of candidates) {
    try {
      if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
        return path.resolve(dir);
      }
    } catch {}
  }
  const safeFallback = path.join(home, 'umbrella-projects');
  fs.mkdirSync(safeFallback, { recursive: true });
  return path.resolve(safeFallback);
}

export function expandUserPath(input) {
  const trimmed = String(input || '').trim();
  if (!trimmed) return getDefaultAllowedRoot();
  if (trimmed === '~') return os.homedir();
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.resolve(os.homedir(), trimmed.slice(2));
  }
  return path.resolve(trimmed);
}

export function parseEnvText(text) {
  const out = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const k = line.slice(0, eq).trim();
    let v = line.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    out[k] = v;
  }
  return out;
}

export function writeEnvUpdates(updates, envPath = ENV_PATH) {
  let envText = fs.existsSync(envPath)
    ? fs.readFileSync(envPath, 'utf8')
    : (fs.existsSync(EXAMPLE_ENV_PATH) ? fs.readFileSync(EXAMPLE_ENV_PATH, 'utf8') : '');
  for (const [key, rawVal] of Object.entries(updates)) {
    if (rawVal === undefined) continue;
    const val = String(rawVal).replace(/[\r\n]/g, '').trim();
    const rx = new RegExp('^' + key + '=.*$', 'm');
    if (rx.test(envText)) {
      envText = envText.replace(rx, key + '=' + val);
    } else {
      envText = envText.replace(/\s*$/, '') + '\n' + key + '=' + val + '\n';
    }
  }
  fs.writeFileSync(envPath, envText, 'utf8');
}

export function parseAllowedRoots(raw) {
  const rawParts = Array.isArray(raw)
    ? raw
    : String(raw || '').split(/[;,]/).map((s) => s.trim()).filter(Boolean);
  const parts = rawParts.length ? rawParts.map((s) => expandUserPath(s)) : [getDefaultAllowedRoot()];
  const seen = new Set();
  const out = [];
  for (const p of parts) {
    const key = process.platform === 'win32' ? p.toLowerCase() : p;
    if (!seen.has(key)) { seen.add(key); out.push(p); }
  }
  return out;
}

export function loadConfig(envPath = ENV_PATH) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  if (!fs.existsSync(envPath)) {
    const seed = fs.existsSync(EXAMPLE_ENV_PATH)
      ? fs.readFileSync(EXAMPLE_ENV_PATH, 'utf8')
      : 'MCP_PORT=4317\nALLOWED_ROOTS=\nALLOWED_ROOT=\nMCP_AUTH_TOKEN=\nALLOW_QUERY_TOKEN=true\nALLOW_SENSITIVE_FILES=false\nTUNNEL_PROVIDER=ngrok\nNGROK_AUTHTOKEN=\nNGROK_DOMAIN=\nTURBO_MODE=false\n';
    fs.mkdirSync(path.dirname(envPath), { recursive: true });
    fs.writeFileSync(envPath, seed, 'utf8');
  }

  const fileVars = parseEnvText(fs.readFileSync(envPath, 'utf8'));
  if (!fileVars.MCP_AUTH_TOKEN) {
    const generated = 'umb_' + crypto.randomBytes(20).toString('hex');
    fileVars.MCP_AUTH_TOKEN = generated;
    writeEnvUpdates({ MCP_AUTH_TOKEN: generated }, envPath);
  }

  const get = (k, fallback = '') => (process.env[k] ?? fileVars[k] ?? fallback).trim();
  const ngrokDomain = get('NGROK_DOMAIN', '');
  const rootsRaw = get('ALLOWED_ROOTS', '') || get('ALLOWED_ROOT', '');
  const allowedRoots = parseAllowedRoots(rootsRaw);

  return {
    port: Number(get('MCP_PORT', '4317')) || 4317,
    allowedRoot: allowedRoots[0],
    allowedRoots,
    authToken: get('MCP_AUTH_TOKEN'),
    tunnelProvider: get('TUNNEL_PROVIDER', 'ngrok').toLowerCase(),
    ngrokAuthtoken: get('NGROK_AUTHTOKEN', ''),
    ngrokDomain,
    isStaticDomain: Boolean(ngrokDomain),
    turboMode: get('TURBO_MODE', 'false').toLowerCase() === 'true',
    allowQueryToken: get('ALLOW_QUERY_TOKEN', 'true').toLowerCase() !== 'false',
    allowSensitiveFiles: get('ALLOW_SENSITIVE_FILES', 'false').toLowerCase() === 'true',
    agyFastPath: get('AGY_FAST_PATH', ''),
    maxFileBytes: Number(get('MAX_FILE_BYTES', String(5 * 1024 * 1024))) || 5 * 1024 * 1024,
    commandTimeoutMs: Number(get('COMMAND_TIMEOUT_MS', '120000')) || 120000
  };
}
