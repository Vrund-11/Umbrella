import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { CONTEXT_DIR, HANDOFF_PATH } from './config.mjs';
import { WorkspaceSecurityError } from './workspace.mjs';

const execFileAsync = promisify(execFile);
const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', '.turbo', '.cache']);

function globToRegex(pattern) {
  const escRx = new RegExp('[.+^' + String.fromCharCode(36) + '{}|[\\]\\\\]', 'g');
  const escaped = pattern
    .replace(escRx, '\\' + String.fromCharCode(36) + '&')
    .replace(/\*\*\//g, '@@GLOBSTAR_SLASH@@')
    .replace(/\*\*/g, '@@GLOBSTAR@@')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/@@GLOBSTAR_SLASH@@/g, '(?:.*/)?')
    .replace(/@@GLOBSTAR@@/g, '.*');
  return new RegExp('^' + escaped + '$', 'i');
}

function walkFiles(dirAbs, rootAbs, maxFiles = 1500, out = []) {
  if (out.length >= maxFiles) return out;
  let entries;
  try { entries = fs.readdirSync(dirAbs, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (out.length >= maxFiles) break;
    if (SKIP_DIRS.has(e.name)) continue;
    const full = path.join(dirAbs, e.name);
    if (e.isDirectory()) {
      walkFiles(full, rootAbs, maxFiles, out);
    } else if (e.isFile()) {
      out.push({ abs: full, rel: path.relative(rootAbs, full).replace(/\\/g, '/') });
    }
  }
  return out;
}

export function computeDiff(oldText, newText, maxRows = 60) {
  const a = String(oldText ?? '').split(/\r?\n/);
  const b = String(newText ?? '').split(/\r?\n/);
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) suffix++;

  const delLines = a.slice(prefix, a.length - suffix);
  const addLines = b.slice(prefix, b.length - suffix);
  const rows = [];
  if (prefix > 0) rows.push({ k: 'ctx', ln: prefix, t: a[prefix - 1] });
  for (let i = 0; i < delLines.length && rows.length < maxRows; i++) {
    rows.push({ k: 'del', ln: prefix + i + 1, t: delLines[i] });
  }
  for (let i = 0; i < addLines.length && rows.length < maxRows; i++) {
    rows.push({ k: 'add', ln: prefix + i + 1, t: addLines[i] });
  }
  if (suffix > 0 && rows.length < maxRows) {
    rows.push({ k: 'ctx', ln: a.length - suffix + 1, t: a[a.length - suffix] });
  }
  return { rows, added: addLines.length, removed: delLines.length };
}

async function runGit(cwd, args) {
  const { stdout, stderr } = await execFileAsync('git', ['-C', cwd, ...args], {
    windowsHide: true,
    maxBuffer: 512 * 1024
  });
  return (stdout || stderr || '').trim();
}

function textResult(data) {
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  return { content: [{ type: 'text', text }], _bytes: Buffer.byteLength(text, 'utf8') };
}

function errorResult(message) {
  return { isError: true, content: [{ type: 'text', text: message }], _bytes: Buffer.byteLength(message, 'utf8') };
}

export function readHandoffStore() {
  try {
    if (fs.existsSync(HANDOFF_PATH)) return JSON.parse(fs.readFileSync(HANDOFF_PATH, 'utf8'));
  } catch {}
  return { updatedAt: null, workspaces: {} };
}

export function saveHandoffEntry(wsName, entry) {
  fs.mkdirSync(path.dirname(HANDOFF_PATH), { recursive: true });
  const store = readHandoffStore();
  store.updatedAt = new Date().toISOString();
  store.workspaces[wsName] = entry;
  fs.writeFileSync(HANDOFF_PATH, JSON.stringify(store, null, 2), 'utf8');
  return store;
}

export function registerTools(server, ctx) {
  const { config, workspace, telemetry, processes, gate, getServerPort, getSessionId, getClientLabel } = ctx;
  const agyFastCli = config.agyFastPath || process.env.AGY_FAST_PATH || path.join(os.homedir(), '.gemini', 'config', 'plugins', 'agy-fast', 'dist', 'mcp-server.mjs');

  const READ_ONLY_TOOLS = new Set([
    'list_workspaces', 'use_workspace', 'get_workspace_info', 'report_progress',
    'read_file', 'batch_read', 'glob_files', 'search_file',
    'git_status', 'git_branch', 'git_diff', 'git_log', 'git_show',
    'read_process_output', 'list_processes', 'get_project_context'
  ]);
  const DESTRUCTIVE_TOOLS = new Set(['delete_file']);
  const origRegisterTool = server.registerTool.bind(server);
  server.registerTool = (name, cfg, cb) => origRegisterTool(name, {
    ...cfg,
    annotations: cfg.annotations || (READ_ONLY_TOOLS.has(name)
      ? { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
      : { readOnlyHint: false, destructiveHint: DESTRUCTIVE_TOOLS.has(name), openWorldHint: false })
  }, cb);

  const getWsName = (explicit) => {
    const sid = getSessionId();
    const sess = telemetry.sessions.get(sid);
    return explicit || sess?.workspace || undefined;
  };

  function inferObservedWorkspace(fallbackWs, args) {
    if (args?.command) {
      const hit = workspace.inferWorkspaceFromText(args.command);
      if (hit) return hit;
    }
    if (args?.path && path.isAbsolute(args.path)) {
      const hit = workspace.findWorkspaceForAbsPath(args.path);
      if (hit) return hit.workspace;
    }
    const items = args?.files || args?.edits;
    if (Array.isArray(items) && items.length > 0) {
      const names = [...new Set(items.map((it) => {
        if (it?.workspace) return it.workspace;
        if (it?.path && path.isAbsolute(it.path)) return workspace.findWorkspaceForAbsPath(it.path)?.workspace;
        return fallbackWs;
      }).filter(Boolean))];
      if (names.length === 1) return names[0];
      if (names.length > 1) return names.join(', ');
    }
    if (!args?.workspace && (args?.thought || args?.saying)) {
      const hit = workspace.inferWorkspaceFromText((args.thought || '') + ' ' + (args.saying || ''));
      if (hit) return hit;
    }
    return fallbackWs;
  }

  async function runObserved(toolName, args, whereFn, handler) {
    const start = Date.now();
    const sid = getSessionId();
    const clientLabel = getClientLabel();
    const rawWs = getWsName(args?.workspace);
    const observedWs = inferObservedWorkspace(rawWs, args);
    const where = typeof whereFn === 'function' ? whereFn(observedWs) : String(whereFn || '');
    const evId = telemetry.startToolCall({
      sessionId: sid,
      tool: toolName,
      workspace: observedWs,
      where,
      note: args?.note
    });

    try {
      const outcome = await handler({ sid, clientLabel, wsName: rawWs, observedWs });
      const res = outcome?.result ?? textResult(outcome);
      const bytesOut = res._bytes ?? Buffer.byteLength(JSON.stringify(res.content), 'utf8');
      delete res._bytes;
      telemetry.finishToolCall(evId, {
        status: outcome?.blocked ? 'BLOCKED' : 'ALLOWED',
        ms: Date.now() - start,
        bytesOut,
        preview: outcome?.preview || res.content?.[0]?.text?.slice(0, 1800) || '',
        diff: outcome?.diff || null,
        rawArgs: args,
        undoId: outcome?.undoId || null
      });
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isSecurity = err instanceof WorkspaceSecurityError;
      telemetry.finishToolCall(evId, {
        status: isSecurity ? 'BLOCKED' : 'ERROR',
        ms: Date.now() - start,
        bytesOut: Buffer.byteLength(msg, 'utf8'),
        preview: msg,
        rawArgs: args
      });
      return errorResult(msg);
    }
  }

  server.registerTool('list_workspaces', {
    title: 'List Workspaces',
    description: 'Discover all project folders available under configured ALLOWED_ROOTS directories.',
    inputSchema: { note: z.string().optional().describe('Short reason for this call') }
  }, (args) => runObserved('list_workspaces', args, 'Allowed roots', async () => {
    const list = workspace.listWorkspaces();
    return { result: textResult({ allowedRoot: workspace.allowedRoot, allowedRoots: workspace.allowedRoots, count: list.length, workspaces: list }) };
  }));

  server.registerTool('use_workspace', {
    title: 'Select Active Workspace',
    description: 'Set default workspace folder for this chat session (other tools can still override via workspace).',
    inputSchema: {
      workspace: z.string().describe('Project folder name under ALLOWED_ROOTS or full folder path'),
      note: z.string().optional()
    }
  }, (args) => runObserved('use_workspace', args, args.workspace, async ({ sid }) => {
    const ws = workspace.resolveWorkspaceRoot(args.workspace);
    let branch = null;
    if (fs.existsSync(path.join(ws.root, '.git'))) {
      try { branch = await runGit(ws.root, ['rev-parse', '--abbrev-ref', 'HEAD']); } catch {}
    }
    const sess = telemetry.sessions.get(sid);
    if (sess) { sess.workspace = ws.name; sess.branch = branch; }
    telemetry.updateSessionProgress(sid, { workspace: ws.name });
    return { result: textResult({ activeWorkspace: ws.name, path: ws.root, branch }) };
  }));

  server.registerTool('get_workspace_info', {
    title: 'Get Workspace Info',
    description: 'Inspect git branch, status summary, and package.json scripts for a workspace.',
    inputSchema: { workspace: z.string().optional(), note: z.string().optional() }
  }, (args) => runObserved('get_workspace_info', args, (w) => w || 'root', async ({ wsName }) => {
    const ws = workspace.resolveWorkspaceRoot(wsName);
    let git = null;
    if (fs.existsSync(path.join(ws.root, '.git'))) {
      try {
        const branch = await runGit(ws.root, ['rev-parse', '--abbrev-ref', 'HEAD']);
        const status = await runGit(ws.root, ['status', '--short']);
        git = { branch, dirtyCount: status ? status.split(/\r?\n/).length : 0 };
      } catch {}
    }
    let scripts = null;
    const pkgPath = path.join(ws.root, 'package.json');
    if (fs.existsSync(pkgPath)) {
      try { scripts = Object.keys(JSON.parse(fs.readFileSync(pkgPath, 'utf8')).scripts || {}); } catch {}
    }
    return { result: textResult({ workspace: ws.name, path: ws.root, git, scripts }) };
  }));

  server.registerTool('report_progress', {
    title: 'Report Progress / Thought',
    description: 'Broadcast live thought, plan step, and findings summary to the Umbrella Observatory UI.',
    inputSchema: {
      workspace: z.string().optional(),
      thought: z.string().optional().describe('What you are currently thinking or investigating'),
      saying: z.string().optional().describe('Key finding or what you are telling the user'),
      step: z.number().int().optional(),
      totalSteps: z.number().int().optional()
    }
  }, (args) => runObserved('report_progress', { ...args, note: args.thought || args.saying }, (w) => w || 'chat', async ({ sid }) => {
    telemetry.updateSessionProgress(sid, args);
    return { result: textResult({ ok: true, recorded: args }), preview: [args.thought, args.saying].filter(Boolean).join('\n') };
  }));

  function readFileSlice({ wsName, relPath, startLine, endLine, clientLabel }) {
    const resolved = workspace.resolvePath(wsName, relPath);
    if (!config.allowSensitiveFiles && workspace.isSensitive(resolved.relPath)) {
      throw new WorkspaceSecurityError('Blocked reading sensitive file: ' + resolved.relPath);
    }
    const stat = fs.statSync(resolved.absPath);
    if (stat.size > config.maxFileBytes) throw new Error('File exceeds ' + config.maxFileBytes + ' bytes');
    const raw = fs.readFileSync(resolved.absPath, 'utf8');
    const allLines = raw.split(/\r?\n/);
    const start = Math.max(1, startLine || 1);
    const end = Math.min(allLines.length, endLine || allLines.length);
    const slice = allLines.slice(start - 1, end).map((l, idx) => (start + idx) + ': ' + l).join('\n');
    const rangeTag = 'L' + start + '-L' + end;
    telemetry.recordFileAccess({ workspace: resolved.workspace, relPath: resolved.relPath, mode: 'read', lines: rangeTag, clientLabel });
    return { resolved, slice, rangeTag };
  }

  server.registerTool('read_file', {
    title: 'Read File',
    description: 'Read a file (optionally bounded by 1-based startLine/endLine) inside any workspace.',
    inputSchema: {
      workspace: z.string().optional(),
      path: z.string(),
      startLine: z.number().int().min(1).optional(),
      endLine: z.number().int().min(1).optional(),
      note: z.string().optional()
    }
  }, (args) => runObserved('read_file', args, (w) => (w || '?') + '/' + args.path, async ({ wsName, clientLabel }) => {
    const { slice } = readFileSlice({ wsName, relPath: args.path, startLine: args.startLine, endLine: args.endLine, clientLabel });
    return { result: textResult(slice), preview: slice.slice(0, 2200) };
  }));

  server.registerTool('batch_read', {
    title: 'Batch Read Files',
    description: 'Read up to 25 files concurrently in one MCP round-trip.',
    inputSchema: {
      workspace: z.string().optional(),
      files: z.array(z.object({
        workspace: z.string().optional(),
        path: z.string(),
        startLine: z.number().int().min(1).optional(),
        endLine: z.number().int().min(1).optional()
      })).min(1).max(25),
      note: z.string().optional()
    }
  }, (args) => runObserved('batch_read', args, (w) => (w || 'multi') + ': ' + args.files.length + ' file(s)', async ({ wsName, clientLabel }) => {
    const results = await Promise.all(args.files.map(async (f) => {
      try {
        const { resolved, slice, rangeTag } = readFileSlice({
          wsName: f.workspace || wsName, relPath: f.path, startLine: f.startLine, endLine: f.endLine, clientLabel
        });
        return { ok: true, workspace: resolved.workspace, path: resolved.relPath, range: rangeTag, content: slice };
      } catch (err) {
        return { ok: false, path: f.path, error: err instanceof Error ? err.message : String(err) };
      }
    }));
    return { result: textResult({ count: results.length, results }), preview: results.map((r) => (r.ok ? 'OK ' : 'ERR ') + r.path).join('\n') };
  }));

  async function mutateWithUndo({ wsName, relPath, clientLabel, sessionId, tool, note, computeNew }) {
    const resolved = workspace.resolvePath(wsName, relPath);
    if (!config.allowSensitiveFiles && workspace.isSensitive(resolved.relPath)) {
      throw new WorkspaceSecurityError('Blocked modifying sensitive file: ' + resolved.relPath);
    }
    const lockKey = resolved.workspace + '/' + resolved.relPath.toLowerCase();
    return workspace.withWriteLock(lockKey, clientLabel, async () => {
      if (gate.needsApproval(tool, resolved.relPath)) {
        const ok = await gate.requestApproval({ client: clientLabel, workspace: resolved.workspace, tool, target: resolved.relPath, note, risk: tool === 'delete_file' ? 'HIGH' : 'MEDIUM' });
        if (!ok) return { blocked: true, result: errorResult('User rejected ' + tool + ' on ' + resolved.relPath) };
      }
      const existed = fs.existsSync(resolved.absPath);
      const prevContent = existed ? fs.readFileSync(resolved.absPath, 'utf8') : '';
      const nextContent = computeNew({ existed, prevContent, resolved });
      const undoId = telemetry.saveUndoSnapshot({
        workspace: resolved.workspace, relPath: resolved.relPath, absPath: resolved.absPath,
        existed, previousContent: prevContent, clientLabel, sessionId, note
      });

      if (nextContent === null) {
        if (existed) fs.unlinkSync(resolved.absPath);
        telemetry.recordFileAccess({ workspace: resolved.workspace, relPath: resolved.relPath, mode: 'write', delta: 'DELETED', removed: prevContent.split(/\r?\n/).length, clientLabel, undoId });
        return { result: textResult({ deleted: resolved.relPath, undoId }), preview: 'Deleted ' + resolved.workspace + '/' + resolved.relPath, undoId };
      }

      if (Buffer.byteLength(nextContent, 'utf8') > config.maxFileBytes) throw new Error('Write exceeds maxFileBytes');
      fs.mkdirSync(path.dirname(resolved.absPath), { recursive: true });
      fs.writeFileSync(resolved.absPath, nextContent, 'utf8');
      const diff = computeDiff(prevContent, nextContent);
      const delta = '+' + diff.added + ' / -' + diff.removed;
      telemetry.recordFileAccess({ workspace: resolved.workspace, relPath: resolved.relPath, mode: 'write', delta, added: diff.added, removed: diff.removed, clientLabel, undoId });
      return {
        result: textResult({ ok: true, workspace: resolved.workspace, path: resolved.relPath, delta, undoId }),
        diff: diff.rows,
        undoId,
        preview: resolved.workspace + '/' + resolved.relPath + ' (' + delta + ')'
      };
    });
  }

  server.registerTool('write_file', {
    title: 'Write File',
    description: 'Overwrite an existing file in a workspace (saves pre-edit checkpoint snapshot).',
    inputSchema: { workspace: z.string().optional(), path: z.string(), content: z.string(), note: z.string().optional() }
  }, (args) => runObserved('write_file', { ...args, content: '[' + args.content.length + ' chars]' }, (w) => (w || '?') + '/' + args.path, async ({ sid, wsName, clientLabel }) =>
    mutateWithUndo({
      wsName, relPath: args.path, clientLabel, sessionId: sid, tool: 'write_file', note: args.note,
      computeNew: ({ existed }) => { if (!existed) throw new Error('File does not exist: ' + args.path + ' (use create_file)'); return args.content; }
    })
  ));

  server.registerTool('edit_file', {
    title: 'Surgical Edit File',
    description: 'Replace exact target text in a file (saves checkpoint snapshot + line diff).',
    inputSchema: {
      workspace: z.string().optional(),
      path: z.string(),
      oldText: z.string(),
      newText: z.string(),
      replaceAll: z.boolean().optional(),
      note: z.string().optional()
    }
  }, (args) => runObserved('edit_file', { workspace: args.workspace, path: args.path, note: args.note }, (w) => (w || '?') + '/' + args.path, async ({ sid, wsName, clientLabel }) =>
    mutateWithUndo({
      wsName, relPath: args.path, clientLabel, sessionId: sid, tool: 'edit_file', note: args.note,
      computeNew: ({ existed, prevContent }) => {
        if (!existed) throw new Error('File not found: ' + args.path);
        if (!prevContent.includes(args.oldText)) throw new Error('oldText not found in file');
        return args.replaceAll ? prevContent.split(args.oldText).join(args.newText) : prevContent.replace(args.oldText, args.newText);
      }
    })
  ));

  server.registerTool('create_file', {
    title: 'Create File',
    description: 'Create a new file in a workspace (saves checkpoint snapshot).',
    inputSchema: { workspace: z.string().optional(), path: z.string(), content: z.string(), overwrite: z.boolean().optional(), note: z.string().optional() }
  }, (args) => runObserved('create_file', { workspace: args.workspace, path: args.path, note: args.note }, (w) => (w || '?') + '/' + args.path, async ({ sid, wsName, clientLabel }) =>
    mutateWithUndo({
      wsName, relPath: args.path, clientLabel, sessionId: sid, tool: 'create_file', note: args.note,
      computeNew: ({ existed }) => { if (existed && !args.overwrite) throw new Error('File already exists: ' + args.path); return args.content; }
    })
  ));

  server.registerTool('delete_file', {
    title: 'Delete File',
    description: 'Delete a file inside a workspace (saves checkpoint snapshot).',
    inputSchema: { workspace: z.string().optional(), path: z.string(), note: z.string().optional() }
  }, (args) => runObserved('delete_file', args, (w) => (w || '?') + '/' + args.path, async ({ sid, wsName, clientLabel }) =>
    mutateWithUndo({
      wsName, relPath: args.path, clientLabel, sessionId: sid, tool: 'delete_file', note: args.note,
      computeNew: ({ existed }) => { if (!existed) throw new Error('File not found: ' + args.path); return null; }
    })
  ));

  server.registerTool('glob_files', {
    title: 'Find Files (Glob)',
    description: 'List files matching a glob pattern inside a workspace (skips node_modules/.git).',
    inputSchema: { workspace: z.string().optional(), pattern: z.string().optional(), subpath: z.string().optional(), maxResults: z.number().int().max(500).optional(), note: z.string().optional() }
  }, (args) => runObserved('glob_files', args, (w) => (w || '?') + ':' + (args.pattern || '**/*'), async ({ wsName }) => {
    const resolved = workspace.resolvePath(wsName, args.subpath || '.');
    const files = walkFiles(resolved.absPath, resolved.root, 2500).filter((f) => config.allowSensitiveFiles || !workspace.isSensitive(f.rel));
    const rx = args.pattern && args.pattern !== '**/*' ? globToRegex(args.pattern) : null;
    const matched = (rx ? files.filter((f) => rx.test(f.rel)) : files).slice(0, args.maxResults || 200).map((f) => f.rel);
    return { result: textResult({ workspace: resolved.workspace, count: matched.length, files: matched }) };
  }));

  server.registerTool('search_file', {
    title: 'Search Workspace Files',
    description: 'Search file contents inside a workspace (skips node_modules, .git, and .env/key files).',
    inputSchema: { workspace: z.string().optional(), query: z.string(), subpath: z.string().optional(), isRegex: z.boolean().optional(), maxResults: z.number().int().max(200).optional(), note: z.string().optional() }
  }, (args) => runObserved('search_file', args, (w) => (w || '?') + ': "' + args.query + '"', async ({ wsName }) => {
    const resolved = workspace.resolvePath(wsName, args.subpath || '.');
    const files = walkFiles(resolved.absPath, resolved.root, 1800).filter((f) => !workspace.isSensitive(f.rel));
    const rx = args.isRegex ? new RegExp(args.query, 'i') : null;
    const qLower = args.query.toLowerCase();
    const limit = args.maxResults || 80;
    const matches = [];
    for (const f of files) {
      if (matches.length >= limit) break;
      let st;
      try { st = fs.statSync(f.abs); } catch { continue; }
      if (st.size > 1024 * 1024) continue;
      let text;
      try { text = fs.readFileSync(f.abs, 'utf8'); } catch { continue; }
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length && matches.length < limit; i++) {
        const line = lines[i];
        if (rx ? rx.test(line) : line.toLowerCase().includes(qLower)) {
          matches.push(f.rel + ':' + (i + 1) + ': ' + line.trim().slice(0, 220));
        }
      }
    }
    return { result: textResult({ workspace: resolved.workspace, scannedFiles: files.length, matchCount: matches.length, matches }) };
  }));

  server.registerTool('batch_write', {
    title: 'Batch Write / Create Files',
    description: 'Create or overwrite up to 25 files concurrently in one MCP round-trip (per-file locks + Turn Checkpoints).',
    inputSchema: {
      workspace: z.string().optional(),
      files: z.array(z.object({
        workspace: z.string().optional(),
        path: z.string(),
        content: z.string(),
        overwrite: z.boolean().optional()
      })).min(1).max(25),
      note: z.string().optional()
    }
  }, (args) => runObserved('batch_write', { ...args, files: args.files.map((f) => ({ workspace: f.workspace, path: f.path, bytes: f.content.length })) }, (w) => (w || 'multi') + ': ' + args.files.length + ' file(s)', async ({ sid, wsName, clientLabel }) => {
    const results = await Promise.all(args.files.map(async (f) => {
      try {
        const out = await mutateWithUndo({
          wsName: f.workspace || wsName,
          relPath: f.path,
          clientLabel,
          sessionId: sid,
          tool: 'batch_write',
          note: args.note,
          computeNew: ({ existed }) => {
            if (existed && f.overwrite === false) throw new Error('File already exists: ' + f.path);
            return f.content;
          }
        });
        const parsed = out.blocked ? { ok: false, blocked: true } : JSON.parse(out.result.content[0].text);
        return { ...parsed, path: parsed.path || f.path };
      } catch (err) {
        return { ok: false, path: f.path, error: err instanceof Error ? err.message : String(err) };
      }
    }));
    return {
      result: textResult({ okCount: results.filter((r) => r.ok).length, total: results.length, results }),
      preview: results.map((r) => (r.ok ? 'OK ' : 'ERR ') + (r.workspace || '') + '/' + r.path + ' ' + (r.delta || r.error || '')).join('\n')
    };
  }));

  server.registerTool('batch_edit', {
    title: 'Batch Surgical Edit Files',
    description: 'Apply up to 25 surgical edits concurrently across files in one MCP round-trip (saves Turn Checkpoints).',
    inputSchema: {
      workspace: z.string().optional(),
      edits: z.array(z.object({
        workspace: z.string().optional(),
        path: z.string(),
        oldText: z.string(),
        newText: z.string(),
        replaceAll: z.boolean().optional()
      })).min(1).max(25),
      note: z.string().optional()
    }
  }, (args) => runObserved('batch_edit', { ...args, edits: args.edits.map((e) => ({ workspace: e.workspace, path: e.path })) }, (w) => (w || 'multi') + ': ' + args.edits.length + ' edit(s)', async ({ sid, wsName, clientLabel }) => {
    const groups = new Map();
    const results = [];
    for (const e of args.edits) {
      try {
        const resolved = workspace.resolvePath(e.workspace || wsName, e.path);
        const key = resolved.workspace + '/' + resolved.relPath.toLowerCase();
        if (!groups.has(key)) groups.set(key, { wsName: resolved.workspace, relPath: resolved.relPath, items: [] });
        groups.get(key).items.push(e);
      } catch (err) {
        results.push({ ok: false, path: e.path, error: err instanceof Error ? err.message : String(err) });
      }
    }
    const groupOut = await Promise.all([...groups.values()].map(async (g) => {
      try {
        const out = await mutateWithUndo({
          wsName: g.wsName,
          relPath: g.relPath,
          clientLabel,
          sessionId: sid,
          tool: 'batch_edit',
          note: args.note,
          computeNew: ({ existed, prevContent }) => {
            if (!existed) throw new Error('File not found: ' + g.relPath);
            let next = prevContent;
            for (const item of g.items) {
              if (!next.includes(item.oldText)) throw new Error('oldText not found in ' + g.relPath);
              next = item.replaceAll ? next.split(item.oldText).join(item.newText) : next.replace(item.oldText, item.newText);
            }
            return next;
          }
        });
        return out.blocked ? { ok: false, path: g.relPath, blocked: true } : JSON.parse(out.result.content[0].text);
      } catch (err) {
        return { ok: false, path: g.relPath, error: err instanceof Error ? err.message : String(err) };
      }
    }));
    const all = [...groupOut, ...results];
    return {
      result: textResult({ okCount: all.filter((r) => r.ok).length, total: all.length, results: all }),
      preview: all.map((r) => (r.ok ? 'OK ' : 'ERR ') + (r.workspace || '') + '/' + r.path + ' ' + (r.delta || r.error || '')).join('\n')
    };
  }));

  const gitTool = (name, title, extraSchema, buildArgs) => {
    server.registerTool(name, {
      title,
      description: 'Run ' + name + ' inside the target workspace.',
      inputSchema: { workspace: z.string().optional(), note: z.string().optional(), ...extraSchema }
    }, (args) => runObserved(name, args, (w) => w || 'repo', async ({ wsName }) => {
      const ws = workspace.resolveWorkspaceRoot(wsName);
      const out = await runGit(ws.root, buildArgs(args));
      return { result: textResult(out || '(empty)') };
    }));
  };
  gitTool('git_status', 'Git Status', {}, () => ['status', '--short', '-b']);
  gitTool('git_branch', 'Git Branch', {}, () => ['branch', '-vv']);
  gitTool('git_diff', 'Git Diff', { target: z.string().optional() }, (a) => a.target ? ['diff', a.target] : ['diff']);
  gitTool('git_log', 'Git Log', { limit: z.number().int().max(50).optional() }, (a) => ['log', '--oneline', '-' + (a.limit || 15)]);
  gitTool('git_show', 'Git Show', { rev: z.string().optional() }, (a) => ['show', '--stat', a.rev || 'HEAD']);

  server.registerTool('run_command', {
    title: 'Run Command',
    description: 'Run a finite shell command inside the target workspace.',
    inputSchema: { workspace: z.string().optional(), command: z.string(), timeoutMs: z.number().int().optional(), note: z.string().optional() }
  }, (args) => runObserved('run_command', args, (w) => (w || '?') + ': ' + args.command, async ({ wsName, clientLabel }) => {
    const ws = workspace.resolveWorkspaceRoot(wsName);
    if (gate.needsApproval('run_command', args.command)) {
      const ok = await gate.requestApproval({ client: clientLabel, workspace: ws.name, tool: 'run_command', target: args.command, note: args.note, risk: 'HIGH' });
      if (!ok) return { blocked: true, result: errorResult('User rejected command: ' + args.command) };
    }
    const res = await processes.runCommand({
      cwd: ws.root, workspace: ws.name, command: args.command,
      clientLabel, timeoutMs: args.timeoutMs || config.commandTimeoutMs
    });
    return { result: textResult(res), preview: res.output.slice(-2000) };
  }));

  server.registerTool('start_process', {
    title: 'Start Background Process',
    description: 'Start a tracked dev server / watcher inside a workspace (auto-killed when daemon stops).',
    inputSchema: { workspace: z.string().optional(), command: z.string(), note: z.string().optional() }
  }, (args) => runObserved('start_process', args, (w) => (w || '?') + ': ' + args.command, async ({ wsName, clientLabel }) => {
    const ws = workspace.resolveWorkspaceRoot(wsName);
    if (gate.needsApproval('start_process', args.command)) {
      const ok = await gate.requestApproval({ client: clientLabel, workspace: ws.name, tool: 'start_process', target: args.command, note: args.note, risk: 'HIGH' });
      if (!ok) return { blocked: true, result: errorResult('User rejected background command: ' + args.command) };
    }
    const proc = processes.startManaged({ cwd: ws.root, workspace: ws.name, command: args.command, clientLabel });
    return { result: textResult(proc) };
  }));

  server.registerTool('read_process_output', {
    title: 'Read Process Output',
    description: 'Read buffered stdout/stderr lines from a managed PID.',
    inputSchema: { pid: z.number().int(), tail: z.number().int().optional(), note: z.string().optional() }
  }, (args) => runObserved('read_process_output', args, 'PID ' + args.pid, async () => {
    const out = processes.readOutput(args.pid, args.tail || 80);
    if (!out) throw new Error('PID not managed: ' + args.pid);
    return { result: textResult(out) };
  }));

  server.registerTool('send_process_input', {
    title: 'Send Process Input',
    description: 'Write a line to stdin of a running managed PID.',
    inputSchema: { pid: z.number().int(), input: z.string(), note: z.string().optional() }
  }, (args) => runObserved('send_process_input', args, 'PID ' + args.pid, async ({ clientLabel }) => {
    if (gate.needsApproval('send_process_input')) {
      const ok = await gate.requestApproval({ client: clientLabel, tool: 'send_process_input', target: 'PID ' + args.pid, note: args.note, risk: 'HIGH' });
      if (!ok) return { blocked: true, result: errorResult('User rejected process input') };
    }
    if (!processes.sendInput(args.pid, args.input)) throw new Error('Cannot write stdin to PID ' + args.pid);
    return { result: textResult({ ok: true, pid: args.pid }) };
  }));

  server.registerTool('stop_process', {
    title: 'Stop Process',
    description: 'Terminate a managed background PID and its child tree.',
    inputSchema: { pid: z.number().int(), note: z.string().optional() }
  }, (args) => runObserved('stop_process', args, 'PID ' + args.pid, async () => {
    const stopped = await processes.stopPid(args.pid);
    return { result: textResult({ stopped, pid: args.pid }) };
  }));

  server.registerTool('list_processes', {
    title: 'List Processes',
    description: 'List all currently running processes started by this daemon.',
    inputSchema: { note: z.string().optional() }
  }, (args) => runObserved('list_processes', args, 'managed PIDs', async () => textResult({ processes: processes.list() })));

  server.registerTool('http_request', {
    title: 'Localhost HTTP Request',
    description: 'Make an HTTP request strictly to localhost / 127.0.0.1 for local dev server verification.',
    inputSchema: { url: z.string(), method: z.string().optional(), headers: z.record(z.string(), z.string()).optional(), body: z.string().optional(), note: z.string().optional() }
  }, (args) => runObserved('http_request', args, args.url, async () => {
    const parsed = new URL(args.url);
    const host = parsed.hostname.toLowerCase();
    const isLoopback = ['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0'].includes(host) || /^127\./.test(host);
    if (!isLoopback) {
      throw new WorkspaceSecurityError('http_request only allows localhost/127.0.0.1 (got ' + parsed.hostname + ')');
    }
    const targetPort = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80));
    if (getServerPort && targetPort === Number(getServerPort())) {
      throw new WorkspaceSecurityError('http_request cannot target the Umbrella control server itself');
    }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new WorkspaceSecurityError('Only HTTP(S) without URL credentials is supported');
    const resp = await fetch(parsed, { method: args.method || 'GET', headers: args.headers, body: args.body, redirect: 'manual', signal: AbortSignal.timeout(10000) });
    const chunks = [];
    let size = 0;
    let truncated = false;
    if (resp.body) {
      const reader = resp.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const remaining = 65536 - size;
          const chunk = value.subarray(0, remaining);
          chunks.push(Buffer.from(chunk));
          size += chunk.length;
          if (value.length > remaining) { truncated = true; await reader.cancel(); break; }
        }
      } finally { reader.releaseLock(); }
    }
    return { result: textResult({ status: resp.status, body: Buffer.concat(chunks).toString('utf8'), truncated }) };
  }));

  const ctxPathFor = (wsRoot) => {
    fs.mkdirSync(CONTEXT_DIR, { recursive: true });
    const hash = crypto.createHash('sha256').update(wsRoot.toLowerCase()).digest('hex').slice(0, 16);
    return path.join(CONTEXT_DIR, hash + '.json');
  };

  server.registerTool('get_project_context', {
    title: 'Get Project Context',
    description: 'Load agent-independent handoff notes and tasks saved for a workspace.',
    inputSchema: { workspace: z.string().optional(), note: z.string().optional() }
  }, (args) => runObserved('get_project_context', args, (w) => w || 'context', async ({ wsName }) => {
    const ws = workspace.resolveWorkspaceRoot(wsName);
    const f = ctxPathFor(ws.root);
    const data = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { workspace: ws.name, summary: '', notes: [], todos: [] };
    return { result: textResult(data) };
  }));

  server.registerTool('update_project_context', {
    title: 'Update Project Context',
    description: 'Save shared summary, notes, or todos for a workspace across Gemini, Claude, and ChatGPT.',
    inputSchema: { workspace: z.string().optional(), summary: z.string().optional(), notes: z.array(z.string()).optional(), todos: z.array(z.string()).optional(), note: z.string().optional() }
  }, (args) => runObserved('update_project_context', args, (w) => w || 'context', async ({ wsName, clientLabel }) => {
    const ws = workspace.resolveWorkspaceRoot(wsName);
    const f = ctxPathFor(ws.root);
    const cur = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { workspace: ws.name, summary: '', notes: [], todos: [] };
    if (args.summary !== undefined) cur.summary = args.summary;
    if (args.notes !== undefined) cur.notes = args.notes;
    if (args.todos !== undefined) cur.todos = args.todos;
    cur.lastAgent = clientLabel;
    cur.updatedAt = new Date().toISOString();
    fs.writeFileSync(f, JSON.stringify(cur, null, 2), 'utf8');
    saveHandoffEntry(ws.name, cur);
    telemetry.broadcast('handoff', readHandoffStore());
    return { result: textResult(cur) };
  }));

  if (fs.existsSync(agyFastCli)) {
    server.registerTool('agy_fast', {
      title: 'agy-fast Batched CLI',
      description: 'Run batched search, outline, slice, or check via local agy-fast CLI inside a workspace.',
      inputSchema: { workspace: z.string().optional(), cliArgs: z.array(z.string()).describe('CLI arguments e.g. ["search","--text","auth"]'), note: z.string().optional() }
    }, (args) => runObserved('agy_fast', args, (w) => (w || '?') + ': ' + args.cliArgs.join(' '), async ({ wsName }) => {
      const ws = workspace.resolveWorkspaceRoot(wsName);
      if (gate.needsApproval('agy_fast')) {
        const ok = await gate.requestApproval({ client: getClientLabel(), workspace: ws.name, tool: 'agy_fast', target: args.cliArgs.join(' '), note: args.note, risk: 'HIGH' });
        if (!ok) return { blocked: true, result: errorResult('User rejected optional CLI execution') };
      }
      const { stdout, stderr } = await execFileAsync(process.execPath, [agyFastCli, '--cli', ...args.cliArgs], {
        cwd: ws.root, windowsHide: true, maxBuffer: 512 * 1024
      });
      return { result: textResult((stdout || stderr || '').trim()) };
    }));
  }
}
