import { exec, execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { extractAuthToken, McpOAuthHandler, validateToken } from './auth.mjs';
import {
  ADMIN_TOKEN_PATH,
  AUTH_STATE_PATH,
  expandUserPath,
  loadConfig,
  parseAllowedRoots,
  PID_PATH,
  STATE_DIR,
  writeEnvUpdates
} from './config.mjs';
import { ApprovalGate } from './gate.mjs';
import { ProcessManager } from './processes.mjs';
import { TelemetryHub } from './telemetry.mjs';
import { readHandoffStore, registerTools, saveHandoffEntry } from './tools.mjs';
import { renderObservatoryHtml } from './ui.mjs';
import { WorkspaceManager } from './workspace.mjs';

const execFileAsync = promisify(execFile);

export function isLocalOnlyRequest(req) {
  const ip = req.socket?.remoteAddress || '';
  const isLoopback = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  const forwarded = Boolean(
    req.headers['x-forwarded-for'] ||
    req.headers['x-forwarded-host'] ||
    req.headers['x-forwarded-proto'] ||
    req.headers['forwarded']
  );
  if (!isLoopback || forwarded) return false;

  const host = String(req.headers.host || '').split(':')[0].toLowerCase();
  if (host && !['127.0.0.1', 'localhost', '[::1]', '::1'].includes(host)) return false;

  const origin = req.headers.origin;
  if (origin) {
    try {
      const u = new URL(origin);
      if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(u.hostname.toLowerCase())) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) { req.destroy(); reject(new Error('Body too large')); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      resolve(raw ? JSON.parse(raw) : undefined);
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function startIpv4ConnectProxy() {
  return new Promise((resolve) => {
    const srv = http.createServer((_, res) => res.end());
    srv.on('connect', (req, sock) => {
      const [h, p] = String(req.url || '').split(':');
      const up = net.connect({ host: h, port: Number(p) || 443, family: 4 }, () => {
        sock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        up.pipe(sock);
        sock.pipe(up);
      });
      up.on('error', () => sock.destroy());
      sock.on('error', () => up.destroy());
    });
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      resolve({ url: 'http://127.0.0.1:' + port, close: () => srv.close() });
    });
  });
}

async function detectLocalCliTools() {
  const candidates = ['gemini', 'claude', 'codex', 'git', 'code', 'node', 'cloudflared', 'tailscale'];
  const finder = process.platform === 'win32' ? 'where.exe' : 'which';
  const results = await Promise.all(candidates.map(async (name) => {
    try {
      const { stdout } = await execFileAsync(finder, [name], { windowsHide: true, timeout: 2500 });
      const binPath = (stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0] || '';
      return { name, installed: Boolean(binPath), path: binPath };
    } catch {
      return { name, installed: false, path: '' };
    }
  }));
  return results;
}

function startCloudflaredTunnel(port) {
  return new Promise((resolve) => {
    let settled = false;
    let output = '';
    const child = spawn('cloudflared', ['tunnel', '--url', 'http://127.0.0.1:' + port, '--no-autoupdate'], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    const closeChild = async () => {
      if (!child.pid) return;
      if (process.platform === 'win32') {
        await new Promise((r) => exec('taskkill /PID ' + child.pid + ' /T /F', () => r()));
      } else {
        try { child.kill('SIGTERM'); } catch {}
      }
    };
    const finish = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res);
    };
    const onData = (chunk) => {
      output += chunk.toString('utf8');
      const m = output.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
      if (m) finish({ url: m[0], error: '', close: closeChild });
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('error', (err) => finish({
      url: '',
      error: err.code === 'ENOENT' ? 'cloudflared not found (install Cloudflare Tunnel or switch to ngrok/none)' : err.message
    }));
    child.on('exit', (code) => {
      if (!settled) finish({ url: '', error: 'cloudflared exited (' + (code ?? 1) + ') before assigning URL' });
    });
    const timer = setTimeout(async () => {
      await closeChild();
      finish({ url: '', error: 'cloudflared tunnel timed out waiting for trycloudflare.com URL' });
    }, 25000);
  });
}

async function startTunnel(config) {
  if (config.tunnelProvider === 'none') return { url: '', error: '' };
  if (config.tunnelProvider === 'cloudflared') return startCloudflaredTunnel(config.port);
  if (!config.ngrokAuthtoken) {
    return { url: '', error: 'NGROK_AUTHTOKEN not set (open Setup Wizard below or switch to cloudflared / local-only)' };
  }
  const proxy = await startIpv4ConnectProxy();
  const prevProxy = process.env.HTTPS_PROXY;
  process.env.HTTPS_PROXY = proxy.url;
  try {
    const ngrokMod = await import('@ngrok/ngrok');
    const forwardFn = ngrokMod.forward || ngrokMod.default?.forward;
    const listener = await forwardFn({
      addr: config.port,
      authtoken: config.ngrokAuthtoken,
      ...(config.ngrokDomain ? { domain: config.ngrokDomain } : {})
    });
    const url = typeof listener.url === 'function' ? listener.url() : listener.url;
    return {
      url: url || '',
      error: url ? '' : 'ngrok returned empty URL',
      close: async () => { try { await listener.close(); } finally { proxy.close(); } }
    };
  } catch (err) {
    proxy.close();
    if (prevProxy === undefined) delete process.env.HTTPS_PROXY;
    else process.env.HTTPS_PROXY = prevProxy;
    return { url: '', error: err instanceof Error ? err.message : String(err) };
  }
}

export async function startServer(overrideConfig = null) {
  const config = overrideConfig ? { ...overrideConfig } : loadConfig();
  if (config.isStaticDomain === undefined) config.isStaticDomain = Boolean(config.ngrokDomain);
  if (config.allowQueryToken === undefined) config.allowQueryToken = true;
  if (config.allowSensitiveFiles === undefined) config.allowSensitiveFiles = false;
  const adminSecret = 'adm_' + crypto.randomBytes(24).toString('hex');
  const workspace = new WorkspaceManager(config.allowedRoots || config.allowedRoot);
  const telemetry = new TelemetryHub();
  const processes = new ProcessManager(telemetry);
  const gate = new ApprovalGate(telemetry, Boolean(config.turboMode));
  const oauth = new McpOAuthHandler(config.authToken, overrideConfig ? null : AUTH_STATE_PATH);
  const mcpSessions = new Map();

  let actualPort = config.port;
  let tunnel = { url: '', error: '', close: null, status: config.tunnelProvider === 'none' ? 'disabled' : 'connecting' };
  let shuttingDown = false;

  const getPublicConfig = () => {
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : config.port;
    return {
      localUrl: 'http://127.0.0.1:' + port + '/mcp',
      publicUrl: tunnel.url ? tunnel.url + '/mcp' : '',
      authToken: config.authToken,
      allowQueryToken: Boolean(config.allowQueryToken),
      allowSensitiveFiles: Boolean(config.allowSensitiveFiles),
      tunnelError: tunnel.error,
      tunnelStatus: tunnel.status,
      tunnelProvider: config.tunnelProvider,
      ngrokDomain: config.ngrokDomain || '',
      hasNgrokToken: Boolean(config.ngrokAuthtoken),
      isStaticDomain: Boolean(config.ngrokDomain),
      turboMode: gate.turboMode,
      allowedRoot: workspace.allowedRoot,
      allowedRoots: workspace.allowedRoots,
      workspacesCount: workspace.listWorkspaces().length,
      platform: process.platform
    };
  };

  async function connectTunnelAsync(actualPort) {
    try { await tunnel.close?.(); } catch {}
    if (config.tunnelProvider === 'none') {
      tunnel = { url: '', error: '', close: null, status: 'disabled' };
      telemetry.broadcast('config', getPublicConfig());
      return;
    }
    tunnel = { url: '', error: '', close: null, status: 'connecting' };
    telemetry.broadcast('config', getPublicConfig());

    const res = await Promise.race([
      startTunnel({ ...config, port: actualPort }),
      new Promise((resolve) => setTimeout(() => resolve({
        url: '',
        error: 'Tunnel handshake timed out (local MCP still works).'
      }), 35000))
    ]);
    if (shuttingDown) { res.close?.(); return; }
    tunnel = { ...res, status: res.url ? 'online' : 'error' };
    telemetry.broadcast('config', getPublicConfig());
    if (tunnel.url) console.log('Public MCP Endpoint:     ' + tunnel.url + '/mcp');
    if (tunnel.error) console.warn('Tunnel notice:           ' + tunnel.error);
  }

  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    await processes.killAll();
    for (const entry of mcpSessions.values()) {
      try { await entry.transport.close?.(); } catch {}
      try { await entry.server.close?.(); } catch {}
    }
    mcpSessions.clear();
    try { await tunnel.close?.(); } catch {}
    await new Promise((r) => server.close(() => r()));
    if (overrideConfig === null) {
      try { if (fs.existsSync(PID_PATH)) fs.unlinkSync(PID_PATH); } catch {}
      try { if (fs.existsSync(ADMIN_TOKEN_PATH)) fs.unlinkSync(ADMIN_TOKEN_PATH); } catch {}
    }
  };

  async function createSession(initializeBody, authMode) {
    let sessionId = '';
    let clientLabel = initializeBody?.params?.clientInfo?.name || 'MCP Client';
    const mcpServer = new McpServer({
      name: 'Umbrella Multi-Workspace',
      version: '2.0.0',
      description: 'Umbrella (LocalBridge OS) MCP daemon rooted at ' + workspace.allowedRoots.join(', ')
    });

    registerTools(mcpServer, {
      config, workspace, telemetry, processes, gate,
      getServerPort: () => actualPort,
      getSessionId: () => sessionId,
      getClientLabel: () => telemetry.sessions.get(sessionId)?.displayName || clientLabel
    });

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => crypto.randomUUID(),
      onsessioninitialized: (sid) => {
        sessionId = sid;
        const sdkClient = mcpServer.server?.getClientVersion?.()?.name;
        if (sdkClient) clientLabel = sdkClient;
        telemetry.registerSession(sid, clientLabel, authMode);
        mcpSessions.set(sid, { server: mcpServer, transport });
      }
    });
    transport.onclose = () => {
      if (transport.sessionId) {
        mcpSessions.delete(transport.sessionId);
        telemetry.removeSession(transport.sessionId);
      }
    };
    await mcpServer.connect(transport);
    return transport;
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1:' + config.port);
    const isLocalRoute = url.pathname === '/' || url.pathname === '/ui' || url.pathname === '/events' || url.pathname.startsWith('/api/');

    if (!isLocalRoute) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-LocalBridge-Token, Mcp-Session-Id');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    } else if (req.method === 'OPTIONS') {
      if (!isLocalOnlyRequest(req)) { res.writeHead(403); res.end('Forbidden'); return; }
      res.writeHead(204); res.end(); return;
    }

    try {
      if (url.pathname === '/' || url.pathname === '/ui') {
        if (!isLocalOnlyRequest(req)) { res.writeHead(403); res.end('Forbidden'); return; }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(renderObservatoryHtml(adminSecret));
        return;
      }
      if (url.pathname === '/events') {
        if (!isLocalOnlyRequest(req)) { res.writeHead(403); res.end('Forbidden'); return; }
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        telemetry.addSseClient(res);
        res.write('event: procs\ndata: ' + JSON.stringify(processes.list()) + '\n\n');
        res.write('event: gate\ndata: ' + JSON.stringify(gate.snapshot()) + '\n\n');
        res.write('event: config\ndata: ' + JSON.stringify(getPublicConfig()) + '\n\n');
        res.write('event: handoff\ndata: ' + JSON.stringify(readHandoffStore()) + '\n\n');
        return;
      }
      if (url.pathname.startsWith('/api/')) {
        if (!isLocalOnlyRequest(req)) { res.writeHead(403); res.end('Forbidden'); return; }
        if (url.pathname === '/api/config' && req.method === 'GET') {
          return sendJson(res, 200, getPublicConfig());
        }
        if (url.pathname === '/api/setup/detect' && req.method === 'GET') {
          return sendJson(res, 200, { tools: await detectLocalCliTools(), platform: process.platform });
        }
        if (url.pathname === '/api/handoff' && req.method === 'GET') {
          return sendJson(res, 200, readHandoffStore());
        }
        if (url.pathname === '/api/workspaces' && req.method === 'GET') {
          return sendJson(res, 200, { allowedRoot: workspace.allowedRoot, allowedRoots: workspace.allowedRoots, workspaces: workspace.listWorkspaces() });
        }

        if (req.method !== 'GET' && !validateToken(req.headers['x-umbrella-admin'], adminSecret)) {
          return sendJson(res, 403, { ok: false, error: 'Missing or invalid X-Umbrella-Admin header' });
        }

        const body = req.method === 'POST' ? (await readJsonBody(req)) || {} : {};

        if (url.pathname === '/api/setup' && req.method === 'POST') {
          const updates = {};
          const rawRoots = typeof body.allowedRoots === 'string' && body.allowedRoots.trim()
            ? body.allowedRoots
            : (Array.isArray(body.allowedRoots) && body.allowedRoots.length ? body.allowedRoots : body.allowedRoot);
          if ((typeof rawRoots === 'string' && rawRoots.trim()) || (Array.isArray(rawRoots) && rawRoots.length)) {
            const nextRoots = parseAllowedRoots(rawRoots);
            workspace.setAllowedRoots(nextRoots);
            config.allowedRoots = workspace.allowedRoots;
            config.allowedRoot = workspace.allowedRoot;
            updates.ALLOWED_ROOTS = workspace.allowedRoots.join(',');
            updates.ALLOWED_ROOT = workspace.allowedRoot;
          }
          if (typeof body.tunnelProvider === 'string' && ['ngrok', 'cloudflared', 'none'].includes(body.tunnelProvider.toLowerCase())) {
            config.tunnelProvider = body.tunnelProvider.toLowerCase();
            updates.TUNNEL_PROVIDER = config.tunnelProvider;
          }
          if (typeof body.allowQueryToken === 'boolean') {
            config.allowQueryToken = body.allowQueryToken;
            updates.ALLOW_QUERY_TOKEN = String(config.allowQueryToken);
          }
          if (typeof body.turboMode === 'boolean') {
            gate.setTurboMode(body.turboMode);
            config.turboMode = gate.turboMode;
            updates.TURBO_MODE = String(gate.turboMode);
          }
          if (typeof body.ngrokAuthtoken === 'string') {
            config.ngrokAuthtoken = body.ngrokAuthtoken.trim();
            updates.NGROK_AUTHTOKEN = config.ngrokAuthtoken;
          }
          if (typeof body.ngrokDomain === 'string') {
            config.ngrokDomain = body.ngrokDomain.trim();
            config.isStaticDomain = Boolean(config.ngrokDomain);
            updates.NGROK_DOMAIN = config.ngrokDomain;
          }
          if (overrideConfig === null && Object.keys(updates).length > 0) {
            writeEnvUpdates(updates);
          }
          const addr = server.address();
          const actualPort = typeof addr === 'object' && addr ? addr.port : config.port;
          if (body.reconnectTunnel !== false && (updates.TUNNEL_PROVIDER !== undefined || updates.NGROK_AUTHTOKEN !== undefined || updates.NGROK_DOMAIN !== undefined)) {
            connectTunnelAsync(actualPort);
          } else {
            telemetry.broadcast('config', getPublicConfig());
          }
          return sendJson(res, 200, { ok: true, config: getPublicConfig() });
        }

        if (url.pathname === '/api/handoff' && req.method === 'POST') {
          const wsName = String(body.workspace || 'default').trim();
          const entry = {
            workspace: wsName,
            summary: String(body.summary || '').trim(),
            notes: Array.isArray(body.notes) ? body.notes.map(String) : [],
            todos: Array.isArray(body.todos) ? body.todos.map(String) : [],
            lastAgent: String(body.lastAgent || 'User'),
            updatedAt: new Date().toISOString()
          };
          const store = saveHandoffEntry(wsName, entry);
          telemetry.broadcast('handoff', store);
          return sendJson(res, 200, { ok: true, store });
        }

        if (url.pathname === '/api/toggle-turbo') {
          gate.setTurboMode(!gate.turboMode);
          config.turboMode = gate.turboMode;
          if (overrideConfig === null) writeEnvUpdates({ TURBO_MODE: String(gate.turboMode) });
          return sendJson(res, 200, { turboMode: gate.turboMode });
        }
        if (url.pathname === '/api/undo') {
          try {
            const snap = telemetry.undoSnapshot(body.undoId);
            return sendJson(res, 200, { ok: true, path: snap.workspace + '/' + snap.relPath });
          } catch (e) {
            return sendJson(res, 400, { ok: false, error: e.message });
          }
        }
        if (url.pathname === '/api/checkpoint/restore') {
          try {
            const result = telemetry.restoreCheckpoint(body.checkpointId);
            return sendJson(res, 200, { ok: true, ...result });
          } catch (e) {
            return sendJson(res, 400, { ok: false, error: e.message });
          }
        }
        if (url.pathname === '/api/kill-pid') {
          return sendJson(res, 200, { ok: await processes.stopPid(body.pid) });
        }
        if (url.pathname === '/api/kill-all') {
          return sendJson(res, 200, { killed: await processes.killAll() });
        }
        if (url.pathname === '/api/send-stdin') {
          return sendJson(res, 200, { ok: processes.sendInput(body.pid, body.input || '') });
        }
        if (url.pathname === '/api/approve') {
          return sendJson(res, 200, { ok: gate.resolve(body.id, true) });
        }
        if (url.pathname === '/api/reject') {
          return sendJson(res, 200, { ok: gate.resolve(body.id, false) });
        }
        if (url.pathname === '/api/stop-daemon') {
          sendJson(res, 200, { ok: true });
          const hardExit = setTimeout(() => process.exit(0), 2500);
          hardExit.unref?.();
          setTimeout(() => shutdown().then(() => process.exit(0)), 50);
          return;
        }
        res.writeHead(404); res.end('Not Found'); return;
      }

      if (await oauth.handleRequest(req, res, url)) return;

      if (url.pathname !== '/mcp') { res.writeHead(404); res.end('Not Found'); return; }

      const token = extractAuthToken(req.headers, url, { allowQueryToken: config.allowQueryToken !== false });
      if (!validateToken(token, config.authToken)) {
        const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
        const host = String(req.headers['x-forwarded-host'] || req.headers.host || '127.0.0.1').split(',')[0].trim();
        res.writeHead(401, {
          'Content-Type': 'application/json',
          'WWW-Authenticate': 'Bearer resource_metadata="' + proto + '://' + host + '/.well-known/oauth-protected-resource"'
        });
        res.end(JSON.stringify({ error: 'AUTHENTICATION_FAILED' }));
        return;
      }

      const sidHeader = req.headers['mcp-session-id'];
      const sid = Array.isArray(sidHeader) ? sidHeader[0] : sidHeader;
      if (req.method === 'POST') {
        const body = await readJsonBody(req);
        if (body && body.method === 'initialize') {
          const authMode = req.headers.authorization ? 'OAuth/Bearer' : 'URL Token';
          const transport = await createSession(body, authMode);
          await transport.handleRequest(req, res, body);
          return;
        }
        if (!sid || !mcpSessions.has(sid)) {
          return sendJson(res, sid ? 404 : 400, { jsonrpc: '2.0', error: { code: -32004, message: 'Invalid session' }, id: null });
        }
        await mcpSessions.get(sid).transport.handleRequest(req, res, body);
        return;
      }

      if (req.method === 'GET' || req.method === 'DELETE') {
        if (!sid || !mcpSessions.has(sid)) {
          return sendJson(res, sid ? 404 : 400, { jsonrpc: '2.0', error: { code: -32004, message: 'Invalid session' }, id: null });
        }
        await mcpSessions.get(sid).transport.handleRequest(req, res);
        return;
      }

      res.writeHead(405); res.end('Method Not Allowed');
    } catch (err) {
      if (!res.headersSent) sendJson(res, 500, { error: err instanceof Error ? err.message : 'Internal error' });
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  actualPort = typeof addr === 'object' && addr ? addr.port : config.port;
  if (overrideConfig === null) {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.writeFileSync(PID_PATH, String(process.pid), 'utf8');
    fs.writeFileSync(ADMIN_TOKEN_PATH, adminSecret, { encoding: 'utf8', mode: 0o600 });
  }

  if (config.tunnelProvider !== 'none') {
    connectTunnelAsync(actualPort);
  }

  return { server, port: actualPort, adminSecret, config, workspace, telemetry, processes, gate, get tunnel() { return tunnel; }, shutdown };
}

const isEntrypoint = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href.toLowerCase() === import.meta.url.toLowerCase();
if (isEntrypoint) {
  const ctx = await startServer();
  console.log('Umbrella Observatory:    http://127.0.0.1:' + ctx.port + '/ui');
  console.log('Local MCP Endpoint:      http://127.0.0.1:' + ctx.port + '/mcp');
  const stop = () => {
    const hardExit = setTimeout(() => process.exit(0), 2500);
    hardExit.unref?.();
    ctx.shutdown().then(() => process.exit(0));
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
