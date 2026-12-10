import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { getDefaultAllowedRoot, loadConfig, parseAllowedRoots } from '../src/config.mjs';
import { startServer } from '../src/server.mjs';

const H = ['http', '://'].join('');

async function mcpPost(baseUrl, token, body, sessionId = null) {
  const headers = {
    'Content-Type': 'application/json',
    'Accept': 'application/json, text/event-stream',
    'Authorization': 'Bearer ' + token
  };
  if (sessionId) headers['Mcp-Session-Id'] = sessionId;
  const res = await fetch(baseUrl + '/mcp', { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await res.text();
  let parsed = null;
  if (res.headers.get('content-type')?.includes('text/event-stream')) {
    for (const line of text.split(/\r?\n/)) {
      if (line.startsWith('data: ')) parsed = JSON.parse(line.slice(6));
    }
  } else if (text) {
    parsed = JSON.parse(text);
  }
  return { status: res.status, sessionId: res.headers.get('mcp-session-id') || sessionId, data: parsed };
}

test('zero hardcoded user paths in config and repo sources', () => {
  const defRoot = getDefaultAllowedRoot();
  assert.ok(path.isAbsolute(defRoot));
  const tmpEnv = path.join(os.tmpdir(), 'umbrella-env-' + Date.now() + '.env');
  try {
    const cfg = loadConfig(tmpEnv);
    assert.ok(cfg.authToken.startsWith('umb_'));
    assert.equal(cfg.isStaticDomain, false);
  } finally {
    if (fs.existsSync(tmpEnv)) fs.unlinkSync(tmpEnv);
  }

  const srcFiles = ['src/config.mjs', 'src/server.mjs', 'src/tools.mjs', 'src/workspace.mjs', 'src/auth.mjs', 'bin/cli.mjs'];
  for (const rel of srcFiles) {
    const body = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.equal(/vrund/i.test(body), false, rel + ' must not contain hardcoded user paths');
  }
});

test('Umbrella full flow: UI JS syntax, localhost-only /api/setup guard, multi-root, batch tools, OAuth PKCE, Turn Checkpoints & Handoff', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'umbrella-test-'));
  const tmpRoot2 = fs.mkdtempSync(path.join(os.tmpdir(), 'umbrella-test2-'));
  const repoA = path.join(tmpRoot, 'alpha');
  const repoB = path.join(tmpRoot, 'beta');
  const repoC = path.join(tmpRoot2, 'gamma');
  fs.mkdirSync(repoA, { recursive: true });
  fs.mkdirSync(repoB, { recursive: true });
  fs.mkdirSync(repoC, { recursive: true });
  fs.writeFileSync(path.join(repoA, 'hello.txt'), 'line1\nline2\nline3\n', 'utf8');
  fs.writeFileSync(path.join(repoA, 'second.txt'), 'origA\n', 'utf8');
  fs.writeFileSync(path.join(repoB, 'notes.md'), 'beta content\n', 'utf8');
  fs.writeFileSync(path.join(repoC, 'info.txt'), 'gamma ok\n', 'utf8');

  const ctx = await startServer({
    port: 0,
    allowedRoot: tmpRoot,
    allowedRoots: [tmpRoot, tmpRoot2],
    authToken: 'umb_test_secret_987',
    tunnelProvider: 'none',
    ngrokAuthtoken: '',
    ngrokDomain: '',
    turboMode: true,
    maxFileBytes: 1024 * 1024,
    commandTimeoutMs: 15000
  });
  const baseUrl = H + '127.0.0.1:' + ctx.port;

  try {
    const uiOk = await fetch(baseUrl + '/ui');
    assert.equal(uiOk.status, 200);
    const uiHtml = await uiOk.text();
    assert.ok(uiHtml.includes('Umbrella'));
    assert.ok(uiHtml.includes(ctx.adminSecret));
    const scriptMatch = uiHtml.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch, 'UI must contain inline script');
    new vm.Script(scriptMatch[1]);

    // Localhost-only security guards (#1)
    const uiBlocked = await fetch(baseUrl + '/ui', { headers: { 'x-forwarded-host': 'evil.ngrok-free.dev' } });
    assert.equal(uiBlocked.status, 403);

    const setupForwarded = await fetch(baseUrl + '/api/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.9' },
      body: JSON.stringify({ allowedRoot: os.tmpdir() })
    });
    assert.equal(setupForwarded.status, 403);

    const setupBadOrigin = await fetch(baseUrl + '/api/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'origin': H + '192.168.1.99:3000' },
      body: JSON.stringify({ allowedRoot: os.tmpdir() })
    });
    assert.equal(setupBadOrigin.status, 403);

    const detectRes = await fetch(baseUrl + '/api/setup/detect');
    assert.equal(detectRes.status, 200);
    const detectJson = await detectRes.json();
    assert.ok(Array.isArray(detectJson.tools) && detectJson.tools.some((t) => t.name === 'node' && t.installed));

    const setupOk = await fetch(baseUrl + '/api/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Umbrella-Admin': ctx.adminSecret },
      body: JSON.stringify({ allowedRoots: tmpRoot + ', ' + tmpRoot2, ngrokDomain: 'demo.ngrok-free.app', reconnectTunnel: false })
    });
    assert.equal(setupOk.status, 200);
    const setupData = await setupOk.json();
    assert.equal(setupData.config.isStaticDomain, true);
    assert.equal(setupData.config.allowedRoots.length, 2);
    assert.equal(parseAllowedRoots(tmpRoot + ', ' + tmpRoot2).length, 2);

    // OAuth 2.0 PKCE full round-trip + negative invalid verifier
    const cbUrl = H + '127.0.0.1:9999/cb';
    const reg = await fetch(baseUrl + '/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_name: 'Gemini Web Test', redirect_uris: [cbUrl], token_endpoint_auth_method: 'none' })
    });
    assert.equal(reg.status, 201);
    const client = await reg.json();

    const verifier = 'v_' + crypto.randomBytes(24).toString('hex');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const form = new URLSearchParams({
      client_id: client.client_id,
      redirect_uri: cbUrl,
      state: 'xyz',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      scope: 'mcp:tools',
      token: 'umb_test_secret_987',
      action: 'authorize'
    });
    const authResp = await fetch(baseUrl + '/oauth/authorize', {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString()
    });
    assert.equal(authResp.status, 302);
    const code = new URL(authResp.headers.get('location')).searchParams.get('code');
    assert.ok(code);

    const badTok = await fetch(baseUrl + '/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: 'wrong_verifier' }).toString()
    });
    assert.equal(badTok.status, 400);

    const authResp2 = await fetch(baseUrl + '/oauth/authorize', {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString()
    });
    const code2 = new URL(authResp2.headers.get('location')).searchParams.get('code');
    const goodTok = await fetch(baseUrl + '/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: code2, code_verifier: verifier }).toString()
    });
    assert.equal(goodTok.status, 200);
    assert.equal((await goodTok.json()).access_token, 'umb_test_secret_987');

    // MCP multi-edit Turn Checkpoint restore & Handoff Pack
    const gemInit = await mcpPost(baseUrl, 'umb_test_secret_987', {
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'Gemini Web', version: '1.0' } }
    });
    assert.equal(gemInit.status, 200);

    await mcpPost(baseUrl, 'umb_test_secret_987', {
      jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'report_progress', arguments: { workspace: 'alpha', thought: 'Refactoring alpha', saying: 'Editing 2 files', step: 1, totalSteps: 2 } }
    }, gemInit.sessionId);

    await mcpPost(baseUrl, 'umb_test_secret_987', {
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: { name: 'edit_file', arguments: { workspace: 'alpha', path: 'hello.txt', oldText: 'line2', newText: 'NEW_LINE2', note: 'Batch edit 1' } }
    }, gemInit.sessionId);

    await mcpPost(baseUrl, 'umb_test_secret_987', {
      jsonrpc: '2.0', id: 4, method: 'tools/call',
      params: { name: 'edit_file', arguments: { workspace: 'alpha', path: 'second.txt', oldText: 'origA', newText: 'NEW_A', note: 'Batch edit 2' } }
    }, gemInit.sessionId);

    const checkpoints = ctx.telemetry.listCheckpoints();
    assert.equal(checkpoints.length, 1);
    assert.equal(checkpoints[0].editCount, 2);

    const restoreRes = await fetch(baseUrl + '/api/checkpoint/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Umbrella-Admin': ctx.adminSecret },
      body: JSON.stringify({ checkpointId: checkpoints[0].id })
    });
    assert.equal(restoreRes.status, 200);
    assert.equal(fs.readFileSync(path.join(repoA, 'hello.txt'), 'utf8'), 'line1\nline2\nline3\n');
    assert.equal(fs.readFileSync(path.join(repoA, 'second.txt'), 'utf8'), 'origA\n');

    await mcpPost(baseUrl, 'umb_test_secret_987', {
      jsonrpc: '2.0', id: 5, method: 'tools/call',
      params: { name: 'update_project_context', arguments: { workspace: 'alpha', summary: 'Auth ready, next build billing', notes: ['Tested PKCE'], todos: ['Add Stripe webhook'] } }
    }, gemInit.sessionId);

    // Multi-root batch_write + batch_edit + batch_read + Turn Checkpoint restore + target workspace inference
    const bwRes = await mcpPost(baseUrl, 'umb_test_secret_987', {
      jsonrpc: '2.0', id: 6, method: 'tools/call',
      params: {
        name: 'batch_write',
        arguments: {
          files: [
            { workspace: 'gamma', path: 'x.txt', content: 'X1\nX2\n' },
            { workspace: 'gamma', path: 'y.txt', content: 'Y1\nY2\n' }
          ],
          note: 'Batch write in second root'
        }
      }
    }, gemInit.sessionId);
    assert.equal(JSON.parse(bwRes.data.result.content[0].text).okCount, 2);

    const beRes = await mcpPost(baseUrl, 'umb_test_secret_987', {
      jsonrpc: '2.0', id: 7, method: 'tools/call',
      params: {
        name: 'batch_edit',
        arguments: {
          workspace: 'gamma',
          edits: [
            { path: 'x.txt', oldText: 'X2', newText: 'X2_OK' },
            { path: 'y.txt', oldText: 'Y2', newText: 'Y2_OK' }
          ]
        }
      }
    }, gemInit.sessionId);
    assert.equal(JSON.parse(beRes.data.result.content[0].text).okCount, 2);

    const brRes = await mcpPost(baseUrl, 'umb_test_secret_987', {
      jsonrpc: '2.0', id: 8, method: 'tools/call',
      params: {
        name: 'batch_read',
        arguments: {
          files: [
            { workspace: 'gamma', path: 'x.txt' },
            { path: path.join(repoC, 'info.txt') }
          ]
        }
      }
    }, gemInit.sessionId);
    const brPayload = JSON.parse(brRes.data.result.content[0].text);
    assert.equal(brPayload.results.length, 2);
    assert.ok(brPayload.results[0].content.includes('X2_OK'));
    assert.ok(brPayload.results[1].content.includes('gamma ok'));

    const cmdRes = await mcpPost(baseUrl, 'umb_test_secret_987', {
      jsonrpc: '2.0', id: 9, method: 'tools/call',
      params: { name: 'run_command', arguments: { workspace: 'beta', command: 'node -e "console.log(\'' + repoC.replace(/\\/g, '/') + '\')"' } }
    }, gemInit.sessionId);
    assert.equal(JSON.parse(cmdRes.data.result.content[0].text).exitCode, 0);
    assert.equal(ctx.telemetry.getSnapshotState().events[0].workspace, 'gamma');

    const handoffResp = await fetch(baseUrl + '/api/handoff');
    assert.equal(handoffResp.status, 200);
    assert.equal((await handoffResp.json()).workspaces.alpha.summary, 'Auth ready, next build billing');
  } finally {
    await ctx.shutdown();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.rmSync(tmpRoot2, { recursive: true, force: true });
  }
});
