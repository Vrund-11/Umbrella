import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const AUTH_CODE_TTL_MS = 5 * 60 * 1000;
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_FORM_BYTES = 64 * 1024;

/** Constant-time token validation via SHA-256 digests. */
export function validateToken(candidate, expected) {
  if (!candidate || !expected) return false;
  const a = crypto.createHash('sha256').update(String(candidate)).digest();
  const b = crypto.createHash('sha256').update(String(expected)).digest();
  return crypto.timingSafeEqual(a, b);
}

/** Extracts auth token from Bearer header, X-LocalBridge-Token, or optional ?access_token=. */
export function extractAuthToken(headers, url, { allowQueryToken = true } = {}) {
  const authHeader = headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  const custom = headers['x-localbridge-token'];
  if (typeof custom === 'string' && custom.trim()) return custom.trim();
  if (!allowQueryToken) return '';
  const q = url.searchParams.get('access_token');
  return q ? q.trim() : '';
}

function getOrigin(req) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '127.0.0.1').split(',')[0].trim();
  const rawProto = req.headers['x-forwarded-proto'];
  const proto = rawProto ? String(rawProto).split(',')[0].trim() : (/\.(trycloudflare\.com|ngrok)/i.test(host) ? 'https' : 'http');
  return `${proto}://${host}`;
}

function verifyPkce(verifier, challenge, method = 'S256') {
  if (!verifier) return false;
  if (method === 'plain') return verifier === challenge;
  if (method === 'S256') {
    const digest = crypto.createHash('sha256').update(verifier).digest('base64url');
    return digest === challenge;
  }
  return false;
}

function readBody(req, max = MAX_FORM_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > max) { req.destroy(); reject(new Error('Body too large')); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const escHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const sendJson = (res, status, obj) => {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
};
const sendHtml = (res, status, html) => {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(html);
};

function renderAuthorizePage({ clientName, clientId, redirectUri, state, codeChallenge, codeChallengeMethod, scope, error }) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Authorize Umbrella (LocalBridge)</title>
<style>body{font-family:system-ui,sans-serif;background:#0b0f17;color:#e5e7eb;display:flex;justify-content:center;align-items:center;min-height:100vh;margin:0;padding:16px}
.card{width:100%;max-width:420px;background:#111827;border:1px solid #1f2937;border-radius:14px;padding:24px;box-sizing:border-box}
h1{font-size:19px;margin:0 0 8px}p{font-size:13px;color:#9ca3af;margin:0 0 16px}
.err{background:#3b1d24;border:1px solid #7f1d1d;color:#fca5a5;padding:10px;border-radius:8px;font-size:13px;margin-bottom:14px}
input[type=password]{width:100%;box-sizing:border-box;padding:10px;border-radius:8px;border:1px solid #374151;background:#0b0f17;color:#f9fafb;font-size:14px;margin:6px 0 16px}
.row{display:flex;flex-direction:row-reverse;gap:10px}button{flex:1;padding:10px;border:0;border-radius:8px;font-weight:600;cursor:pointer}
.p{background:#3b82f6;color:#fff}.s{background:#1f2937;color:#d1d5db}</style></head>
<body><div class="card"><h1>Authorize Umbrella (LocalBridge)</h1>
<p><strong>${escHtml(clientName)}</strong> requests multi-workspace local folder access.</p>
${error ? `<div class="err">${escHtml(error)}</div>` : ''}
<form method="POST" action="/oauth/authorize">
<input type="hidden" name="client_id" value="${escHtml(clientId)}">
<input type="hidden" name="redirect_uri" value="${escHtml(redirectUri)}">
<input type="hidden" name="state" value="${escHtml(state)}">
<input type="hidden" name="code_challenge" value="${escHtml(codeChallenge)}">
<input type="hidden" name="code_challenge_method" value="${escHtml(codeChallengeMethod)}">
<input type="hidden" name="scope" value="${escHtml(scope)}">
<label for="tok" style="font-size:13px;font-weight:600">Umbrella Auth Token</label>
<input id="tok" name="token" type="password" placeholder="umb_..." required autofocus>
<div class="row"><button type="submit" class="p" name="action" value="authorize">Authorize</button><button type="submit" class="s" name="action" value="deny">Deny</button></div>
</form></div></body></html>`;
}

/** Handles OAuth 2.0 PKCE + dynamic registration for Gemini Web & remote MCP clients. */
export class McpOAuthHandler {
  constructor(authToken, statePath = null) {
    this.authToken = authToken;
    this.statePath = statePath;
    this.clients = new Map();
    this.authCodes = new Map();
    this.refreshTokens = new Map();
    this.loadState();
  }

  loadState() {
    if (!this.statePath || !fs.existsSync(this.statePath)) return;
    try {
      const data = JSON.parse(fs.readFileSync(this.statePath, 'utf8'));
      const now = Date.now();
      for (const [k, v] of data.clients || []) this.clients.set(k, v);
      for (const [k, v] of data.refreshTokens || []) {
        if (v.expiresAt > now) this.refreshTokens.set(k, v);
      }
    } catch {}
  }

  saveState() {
    if (!this.statePath) return;
    try {
      fs.mkdirSync(path.dirname(this.statePath), { recursive: true });
      fs.writeFileSync(this.statePath, JSON.stringify({
        clients: [...this.clients.entries()],
        refreshTokens: [...this.refreshTokens.entries()]
      }), 'utf8');
    } catch {}
  }

  async handleRequest(req, res, url) {
    const p = url.pathname;
    const origin = getOrigin(req);

    if (p === '/.well-known/oauth-protected-resource' || p === '/.well-known/oauth-protected-resource/mcp') {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method_not_allowed' }), true;
      sendJson(res, 200, {
        resource: `${origin}/mcp`,
        authorization_servers: [origin],
        bearer_methods_supported: ['header', 'query'],
        scopes_supported: ['mcp:tools']
      });
      return true;
    }

    if (
      p === '/.well-known/oauth-authorization-server' ||
      p === '/.well-known/oauth-authorization-server/mcp' ||
      p === '/.well-known/openid-configuration' ||
      p === '/.well-known/openid-configuration/mcp'
    ) {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method_not_allowed' }), true;
      sendJson(res, 200, {
        issuer: origin,
        authorization_endpoint: `${origin}/oauth/authorize`,
        token_endpoint: `${origin}/oauth/token`,
        registration_endpoint: `${origin}/oauth/register`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256', 'plain'],
        token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
        scopes_supported: ['mcp:tools']
      });
      return true;
    }

    if (p === '/oauth/register' && req.method === 'POST') {
      let body = {};
      try {
        const raw = await readBody(req);
        body = raw ? JSON.parse(raw) : {};
      } catch {
        return sendJson(res, 400, { error: 'invalid_client_metadata' }), true;
      }
      const redirectUris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((u) => /^https?:\/\//i.test(u)) : [];
      const clientId = `lb_client_${crypto.randomUUID()}`;
      const authMethod = typeof body.token_endpoint_auth_method === 'string' ? body.token_endpoint_auth_method : 'client_secret_post';
      const clientSecret = authMethod === 'none' ? undefined : `lb_secret_${crypto.randomBytes(24).toString('hex')}`;
      this.clients.set(clientId, { clientId, clientSecret, clientName: body.client_name, redirectUris });
      this.saveState();
      sendJson(res, 201, {
        client_id: clientId,
        ...(clientSecret ? { client_secret: clientSecret } : {}),
        client_id_issued_at: Math.floor(Date.now() / 1000),
        client_secret_expires_at: 0,
        redirect_uris: redirectUris,
        ...(body.client_name ? { client_name: body.client_name } : {}),
        token_endpoint_auth_method: authMethod,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code']
      });
      return true;
    }

    if (p === '/oauth/authorize' && req.method === 'GET') {
      const q = url.searchParams;
      const redirectUri = q.get('redirect_uri') || '';
      if (q.get('response_type') !== 'code' || !/^https?:\/\//i.test(redirectUri)) {
        sendHtml(res, 400, '<h3>Invalid OAuth request</h3>');
        return true;
      }
      const clientId = q.get('client_id') || '';
      const clientName = this.clients.get(clientId)?.clientName || clientId || 'MCP Client';
      sendHtml(res, 200, renderAuthorizePage({
        clientName, clientId, redirectUri,
        state: q.get('state') || '',
        codeChallenge: q.get('code_challenge') || '',
        codeChallengeMethod: q.get('code_challenge_method') || 'S256',
        scope: q.get('scope') || 'mcp:tools'
      }));
      return true;
    }

    if (p === '/oauth/authorize' && req.method === 'POST') {
      const params = new URLSearchParams(await readBody(req));
      const redirectUri = params.get('redirect_uri') || '';
      if (!/^https?:\/\//i.test(redirectUri)) return sendHtml(res, 400, '<h3>Invalid redirect_uri</h3>'), true;
      const state = params.get('state') || '';
      if (params.get('action') === 'deny') {
        console.log('[OAuth] authorize denied');
        const u = new URL(redirectUri);
        u.searchParams.set('error', 'access_denied');
        if (state) u.searchParams.set('state', state);
        res.writeHead(302, { Location: u.toString() });
        res.end();
        return true;
      }
      const token = (params.get('token') || '').trim();
      const clientId = params.get('client_id') || '';
      if (!validateToken(token, this.authToken)) {
        console.warn('[OAuth] authorize invalid token');
        const clientName = this.clients.get(clientId)?.clientName || clientId || 'MCP Client';
        sendHtml(res, 403, renderAuthorizePage({
          clientName, clientId, redirectUri, state,
          codeChallenge: params.get('code_challenge') || '',
          codeChallengeMethod: params.get('code_challenge_method') || 'S256',
          scope: params.get('scope') || 'mcp:tools',
          error: 'Invalid Umbrella auth token.'
        }));
        return true;
      }
      const code = `lb_code_${crypto.randomBytes(24).toString('hex')}`;
      this.authCodes.set(code, {
        clientId,
        redirectUri,
        codeChallenge: params.get('code_challenge') || undefined,
        codeChallengeMethod: params.get('code_challenge_method') || 'S256',
        scope: params.get('scope') || 'mcp:tools',
        expiresAt: Date.now() + AUTH_CODE_TTL_MS
      });
      const target = new URL(redirectUri);
      target.searchParams.set('code', code);
      if (state) target.searchParams.set('state', state);
      console.log(`[OAuth] authorize code issued for ${clientId || 'MCP Client'}`);
      res.writeHead(302, { Location: target.toString(), 'Cache-Control': 'no-store' });
      res.end();
      return true;
    }

    if (p === '/oauth/token' && req.method === 'POST') {
      const raw = await readBody(req);
      const ct = String(req.headers['content-type'] || '').toLowerCase();
      let params;
      if (ct.includes('application/json')) {
        const j = raw ? JSON.parse(raw) : {};
        params = new URLSearchParams();
        for (const [k, v] of Object.entries(j)) if (typeof v === 'string') params.set(k, v);
      } else {
        params = new URLSearchParams(raw);
      }
      const grantType = params.get('grant_type');
      if (grantType === 'authorization_code') {
        const code = params.get('code') || '';
        const entry = this.authCodes.get(code);
        this.authCodes.delete(code);
        if (!entry || entry.expiresAt < Date.now()) {
          console.warn(`[OAuth] token invalid_grant (expired=${Boolean(entry)})`);
          return sendJson(res, 400, { error: 'invalid_grant' }), true;
        }
        if (entry.codeChallenge && !verifyPkce(params.get('code_verifier') || '', entry.codeChallenge, entry.codeChallengeMethod)) {
          console.warn('[OAuth] token PKCE mismatch');
          return sendJson(res, 400, { error: 'invalid_grant', error_description: 'PKCE failed' }), true;
        }
        const refreshToken = `lb_refresh_${crypto.randomBytes(24).toString('hex')}`;
        this.refreshTokens.set(refreshToken, { clientId: entry.clientId, scope: entry.scope, expiresAt: Date.now() + REFRESH_TOKEN_TTL_MS });
        this.saveState();
        console.log(`[OAuth] token issued for ${entry.clientId || 'MCP Client'}`);
        return sendJson(res, 200, {
          access_token: this.authToken,
          token_type: 'Bearer',
          expires_in: 86400,
          refresh_token: refreshToken,
          scope: entry.scope
        }), true;
      }
      if (grantType === 'refresh_token') {
        const rt = params.get('refresh_token') || '';
        const entry = this.refreshTokens.get(rt);
        if (!entry || entry.expiresAt < Date.now()) {
          this.refreshTokens.delete(rt);
          return sendJson(res, 400, { error: 'invalid_grant' }), true;
        }
        return sendJson(res, 200, {
          access_token: this.authToken,
          token_type: 'Bearer',
          expires_in: 86400,
          refresh_token: rt,
          scope: entry.scope
        }), true;
      }
      return sendJson(res, 400, { error: 'unsupported_grant_type' }), true;
    }

    return false;
  }
}
