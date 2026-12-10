import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getDefaultAllowedRoot, loadConfig } from '../src/config.mjs';
import { startServer } from '../src/server.mjs';
import { WorkspaceManager, WorkspaceSecurityError } from '../src/workspace.mjs';

async function mcpPost(baseUrl, authHeaderOrUrlQuery, body, sessionId = null) {
  const isQuery = authHeaderOrUrlQuery.startsWith('?access_token=');
  const url = baseUrl + '/mcp' + (isQuery ? authHeaderOrUrlQuery : '');
  const headers = {
    'Content-Type': 'application/json',
    'Accept': 'application/json, text/event-stream'
  };
  if (!isQuery && authHeaderOrUrlQuery) headers.Authorization = 'Bearer ' + authHeaderOrUrlQuery;
  if (sessionId) headers['Mcp-Session-Id'] = sessionId;
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await res.text();
  let data = null;
  if (res.headers.get('content-type')?.includes('text/event-stream')) {
    for (const line of text.split(/\r?\n/)) {
      if (line.startsWith('data: ')) data = JSON.parse(line.slice(6));
    }
  } else if (text) {
    data = JSON.parse(text);
  }
  return { status: res.status, sessionId: res.headers.get('mcp-session-id') || sessionId, data };
}

test('safe defaults: TURBO_MODE defaults to false and default root never exposes home directory', () => {
  const tmpEnv = path.join(os.tmpdir(), 'umbrella-sec-env-' + Date.now() + '.env');
  try {
    const cfg = loadConfig(tmpEnv);
    assert.equal(cfg.turboMode, false);
    assert.equal(cfg.allowQueryToken, true);
    assert.equal(cfg.allowSensitiveFiles, false);
    assert.notEqual(path.resolve(getDefaultAllowedRoot()), path.resolve(os.homedir()));
  } finally {
    if (fs.existsSync(tmpEnv)) fs.unlinkSync(tmpEnv);
  }
});

test('path jail blocks traversal, symlink/junction escapes, and identifies sensitive files properly', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'umbrella-jail-'));
  const root = path.join(base, 'root');
  const app = path.join(root, 'app');
  const outside = path.join(base, 'outside');
  const rootAlias = path.join(base, 'root-alias');
  fs.mkdirSync(app, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'top-secret', 'utf8');
  fs.symlinkSync(outside, path.join(app, 'escape-link'), process.platform === 'win32' ? 'junction' : 'dir');
  fs.symlinkSync(root, rootAlias, process.platform === 'win32' ? 'junction' : 'dir');

  try {
    const wm = new WorkspaceManager([root]);
    assert.throws(() => wm.resolvePath('app', '../outside/secret.txt'), WorkspaceSecurityError);
    assert.throws(() => wm.resolvePath('app', 'escape-link/secret.txt'), WorkspaceSecurityError);
    assert.equal(wm.inferWorkspaceFromText(`node -e "console.log('${path.join(rootAlias, 'app').replace(/\\/g, '/')}')"`) , 'app');

    assert.equal(wm.isSensitive('.env'), true);
    assert.equal(wm.isSensitive('.env.production'), true);
    assert.equal(wm.isSensitive('.ssh/id_rsa'), true);
    assert.equal(wm.isSensitive('.localbridge/admin.token'), true);
    assert.equal(wm.isSensitive('.env.example'), false);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('http_request cannot touch Umbrella admin API, sensitive reads/writes stay blocked, and Safe Gate catches bypass commands', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'umbrella-sec-'));
  const ws = path.join(root, 'demo-app');
  fs.mkdirSync(ws, { recursive: true });
  fs.writeFileSync(path.join(ws, '.env'), 'API_KEY=secret_123\n', 'utf8');
  fs.writeFileSync(path.join(ws, '.env.example'), 'API_KEY=demo\n', 'utf8');
  fs.writeFileSync(path.join(ws, 'id_rsa'), 'PRIVATE KEY\n', 'utf8');
  fs.writeFileSync(path.join(ws, 'index.js'), 'console.log("hi");\n', 'utf8');

  const ctx = await startServer({
    port: 0,
    allowedRoot: root,
    allowedRoots: [root],
    authToken: 'umb_sec_token_1234',
    allowQueryToken: false,
    allowSensitiveFiles: false,
    tunnelProvider: 'none',
    ngrokAuthtoken: '',
    ngrokDomain: '',
    turboMode: false,
    maxFileBytes: 1024 * 1024,
    commandTimeoutMs: 10000
  });
  const baseUrl = 'http://127.0.0.1:' + ctx.port;

  try {
    // 1. Mutating /api/* requires X-Umbrella-Admin secret even from loopback
    const noAdminRes = await fetch(baseUrl + '/api/toggle-turbo', { method: 'POST' });
    assert.equal(noAdminRes.status, 403);

    // 2. ?access_token= rejected when allowQueryToken=false
    const qRejected = await mcpPost(baseUrl, '?access_token=umb_sec_token_1234', {
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'Test', version: '1.0' } }
    });
    assert.equal(qRejected.status, 401);

    // Initialize with Bearer header
    const init = await mcpPost(baseUrl, 'umb_sec_token_1234', {
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'SecTest', version: '1.0' } }
    });
    assert.equal(init.status, 200);

    // 3. http_request targeting Umbrella's own port is blocked
    const selfHttp = await mcpPost(baseUrl, 'umb_sec_token_1234', {
      jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'http_request', arguments: { url: baseUrl + '/api/toggle-turbo', method: 'POST' } }
    }, init.sessionId);
    assert.equal(selfHttp.data.result.isError, true);
    assert.match(selfHttp.data.result.content[0].text, /cannot target the Umbrella control server/i);
    assert.equal(ctx.gate.turboMode, false);

    // 4. Sensitive files blocked across read_file, batch_read, edit_file, glob_files; .env.example stays readable
    const readEnv = await mcpPost(baseUrl, 'umb_sec_token_1234', {
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: { name: 'read_file', arguments: { workspace: 'demo-app', path: '.env' } }
    }, init.sessionId);
    assert.equal(readEnv.data.result.isError, true);

    const batchRead = await mcpPost(baseUrl, 'umb_sec_token_1234', {
      jsonrpc: '2.0', id: 4, method: 'tools/call',
      params: {
        name: 'batch_read',
        arguments: { files: [{ workspace: 'demo-app', path: 'id_rsa' }, { workspace: 'demo-app', path: '.env.example' }] }
      }
    }, init.sessionId);
    const br = JSON.parse(batchRead.data.result.content[0].text);
    assert.equal(br.results[0].ok, false);
    assert.equal(br.results[1].ok, true);

    const editEnv = await mcpPost(baseUrl, 'umb_sec_token_1234', {
      jsonrpc: '2.0', id: 5, method: 'tools/call',
      params: { name: 'edit_file', arguments: { workspace: 'demo-app', path: '.env', oldText: 'secret', newText: 'hacked' } }
    }, init.sessionId);
    assert.equal(editEnv.data.result.isError, true);

    const globRes = await mcpPost(baseUrl, 'umb_sec_token_1234', {
      jsonrpc: '2.0', id: 6, method: 'tools/call',
      params: { name: 'glob_files', arguments: { workspace: 'demo-app' } }
    }, init.sessionId);
    const globs = JSON.parse(globRes.data.result.content[0].text).files;
    assert.equal(globs.includes('.env'), false);
    assert.equal(globs.includes('id_rsa'), false);
    assert.equal(globs.includes('.env.example'), true);

    // 5. Safe Gate (TURBO_MODE=false) traps bypass command "node -e ..." until explicitly rejected or approved
    const pendingPromise = mcpPost(baseUrl, 'umb_sec_token_1234', {
      jsonrpc: '2.0', id: 7, method: 'tools/call',
      params: { name: 'run_command', arguments: { workspace: 'demo-app', command: 'node -e "console.log(1)"' } }
    }, init.sessionId);

    for (let i = 0; i < 30 && ctx.gate.snapshot().pending.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 25));
    }
    const pendingList = ctx.gate.snapshot().pending;
    assert.equal(pendingList.length, 1);
    const rejRes = await fetch(baseUrl + '/api/reject', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Umbrella-Admin': ctx.adminSecret },
      body: JSON.stringify({ id: pendingList[0].id })
    });
    assert.equal(rejRes.status, 200);
    const rejectedCmd = await pendingPromise;
    assert.equal(rejectedCmd.data.result.isError, true);
    assert.match(rejectedCmd.data.result.content[0].text, /rejected/i);
  } finally {
    await ctx.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
