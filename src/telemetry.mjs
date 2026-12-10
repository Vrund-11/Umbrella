import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AUDIT_LOG_PATH } from './config.mjs';

const MAX_EVENTS = 250;
const MAX_SNAPSHOTS = 60;

function formatClientDisplay(raw = '') {
  const s = raw.toLowerCase();
  if (/gemini/.test(s)) return 'Gemini';
  if (/claude/.test(s)) return 'Claude';
  if (/chatgpt|openai|gpt/.test(s)) return 'ChatGPT';
  if (/codex/.test(s)) return 'Codex';
  if (/antigravity|agy/.test(s)) return 'Antigravity';
  if (/cursor/.test(s)) return 'Cursor';
  return raw || 'MCP Client';
}

export class TelemetryHub {
  constructor() {
    this.sessions = new Map();
    this.events = [];
    this.snapshots = new Map();
    this.snapshotOrder = [];
    this.turnGroups = new Map();
    this.fileHeat = new Map();
    this.toolStats = new Map();
    this.sseClients = new Set();
    this.blockedCount = 0;
    this.totalBytesOut = 0;
    this.totalReads = 0;
    this.totalWrites = 0;
    this.totalLinesAdded = 0;
    this.totalLinesRemoved = 0;
    fs.mkdirSync(path.dirname(AUDIT_LOG_PATH), { recursive: true });
  }

  registerSession(sessionId, rawClientName, authMode) {
    const now = Date.now();
    for (const [sid, old] of this.sessions) {
      if (this.sessions.size > 4 && old.status !== 'RUNNING' && now - old.lastSeenAt > 120000) {
        this.sessions.delete(sid);
      }
    }
    const label = formatClientDisplay(rawClientName);
    const existingCount = [...this.sessions.values()].filter((s) => s.baseLabel === label).length;
    const displayName = existingCount > 0 ? label + ' #' + (existingCount + 1) : label;
    const entry = {
      sessionId,
      baseLabel: label,
      displayName,
      authMode,
      connectedAt: now,
      lastSeenAt: now,
      workspace: null,
      branch: null,
      status: 'IDLE',
      thought: 'Connected - waiting for prompt',
      saying: '',
      stepIdx: 0,
      totalSteps: 0,
      steps: [],
      currentTool: null,
      currentWhere: '',
      startedAt: null,
      ops: 0,
      bytesOut: 0,
      errors: 0
    };
    this.sessions.set(sessionId, entry);
    this.broadcast('state', this.getSnapshotState());
    return entry;
  }

  removeSession(sessionId) {
    this.sessions.delete(sessionId);
    this.broadcast('state', this.getSnapshotState());
  }

  updateSessionProgress(sessionId, { workspace, thought, saying, step, totalSteps }) {
    const s = this.sessions.get(sessionId);
    if (!s) return;
    s.lastSeenAt = Date.now();
    if (workspace) s.workspace = workspace;
    if (thought) {
      s.thought = thought;
      if (s.steps.length === 0 || s.steps[s.steps.length - 1] !== thought.slice(0, 32)) {
        s.steps = [...s.steps.slice(-3), thought.slice(0, 32)];
      }
    }
    if (saying) s.saying = saying;
    if (typeof step === 'number') s.stepIdx = step;
    if (typeof totalSteps === 'number') s.totalSteps = totalSteps;
    this.broadcast('state', this.getSnapshotState());
  }

  startToolCall({ sessionId, tool, workspace, where, note }) {
    const id = crypto.randomUUID().slice(0, 8);
    const now = Date.now();
    const s = this.sessions.get(sessionId);
    if (s) {
      s.lastSeenAt = now;
      s.status = 'RUNNING';
      if (workspace) s.workspace = workspace;
      if (note) s.thought = note;
      s.currentTool = tool;
      s.currentWhere = where || '';
      s.startedAt = now;
    }
    const ev = {
      id,
      timestamp: new Date(now).toISOString(),
      timeLabel: new Date(now).toTimeString().slice(0, 8),
      sessionId,
      client: s?.displayName || 'MCP Client',
      baseLabel: s?.baseLabel || 'MCP',
      workspace: workspace || s?.workspace || 'workspace',
      tool,
      where: where || '',
      note: note || s?.thought || '',
      status: 'RUNNING',
      ms: 0,
      bytesOut: 0,
      preview: '',
      diff: null,
      rawArgs: null,
      undoId: null
    };
    this.events.unshift(ev);
    if (this.events.length > MAX_EVENTS) this.events.pop();
    this.broadcast('state', this.getSnapshotState());
    return id;
  }

  finishToolCall(eventId, { status = 'ALLOWED', ms = 0, bytesOut = 0, preview = '', diff = null, rawArgs = null, undoId = null }) {
    const ev = this.events.find((e) => e.id === eventId);
    if (ev) {
      ev.status = status;
      ev.ms = ms;
      ev.bytesOut = bytesOut;
      ev.preview = preview;
      ev.diff = diff;
      ev.rawArgs = rawArgs;
      ev.undoId = undoId;
    }
    const s = ev ? this.sessions.get(ev.sessionId) : null;
    if (s) {
      s.lastSeenAt = Date.now();
      s.status = 'IDLE';
      s.ops += 1;
      s.bytesOut += bytesOut;
      if (status === 'BLOCKED' || status === 'ERROR') s.errors += 1;
    }
    if (status === 'BLOCKED') this.blockedCount += 1;
    this.totalBytesOut += bytesOut;

    if (ev) {
      const stat = this.toolStats.get(ev.tool) || { tool: ev.tool, count: 0, bytesOut: 0, totalMs: 0 };
      stat.count += 1;
      stat.bytesOut += bytesOut;
      stat.totalMs += ms;
      this.toolStats.set(ev.tool, stat);
      this.appendAudit(ev);
    }
    this.broadcast('state', this.getSnapshotState());
  }

  recordFileAccess({ workspace, relPath, mode, lines = '', delta = '', added = 0, removed = 0, clientLabel, undoId = null }) {
    const key = workspace + '/' + relPath;
    const prev = this.fileHeat.get(key) || { workspace, path: relPath, reads: 0, writes: 0, lines: '', delta: '-', lastBy: clientLabel, undoId: null };
    if (mode === 'read') {
      prev.reads += 1;
      this.totalReads += 1;
    } else {
      prev.writes += 1;
      this.totalWrites += 1;
      this.totalLinesAdded += added;
      this.totalLinesRemoved += removed;
    }
    if (lines) prev.lines = lines;
    if (delta) prev.delta = delta;
    prev.lastBy = clientLabel;
    if (undoId) prev.undoId = undoId;
    this.fileHeat.set(key, prev);
  }

  saveUndoSnapshot({ workspace, relPath, absPath, existed, previousContent, clientLabel, sessionId = 'default', note = '' }) {
    const id = 'undo_' + crypto.randomBytes(6).toString('hex');
    const now = Date.now();
    let turnId = null;
    for (const grp of [...this.turnGroups.values()].reverse()) {
      if (grp.sessionId === sessionId && grp.workspace === workspace && now - grp.updatedAt < 90000) {
        turnId = grp.id;
        grp.updatedAt = now;
        grp.undoIds.push(id);
        if (!grp.files.includes(relPath)) grp.files.push(relPath);
        if (note) grp.summary = note;
        break;
      }
    }
    if (!turnId) {
      turnId = 'cp_' + crypto.randomBytes(4).toString('hex');
      this.turnGroups.set(turnId, {
        id: turnId,
        sessionId,
        clientLabel,
        workspace,
        summary: note || ('Edited ' + relPath),
        files: [relPath],
        undoIds: [id],
        createdAt: now,
        updatedAt: now,
        timeLabel: new Date(now).toTimeString().slice(0, 8)
      });
    }

    this.snapshots.set(id, {
      id, turnId, workspace, relPath, absPath, existed, previousContent, clientLabel, note,
      createdAt: now,
      timeLabel: new Date(now).toTimeString().slice(0, 8)
    });
    this.snapshotOrder.push(id);
    while (this.snapshotOrder.length > MAX_SNAPSHOTS) {
      const oldest = this.snapshotOrder.shift();
      this.snapshots.delete(oldest);
    }
    return id;
  }

  listCheckpoints() {
    const out = [];
    for (const grp of [...this.turnGroups.values()].reverse()) {
      const activeIds = grp.undoIds.filter((uid) => this.snapshots.has(uid));
      if (!activeIds.length) {
        this.turnGroups.delete(grp.id);
        continue;
      }
      out.push({
        id: grp.id,
        clientLabel: grp.clientLabel,
        workspace: grp.workspace,
        summary: grp.summary,
        files: grp.files,
        editCount: activeIds.length,
        undoIds: activeIds,
        timeLabel: grp.timeLabel
      });
    }
    return out;
  }

  undoSnapshot(undoId, silent = false) {
    const snap = this.snapshots.get(undoId);
    if (!snap) throw new Error('Snapshot expired or not found');
    if (snap.existed) {
      fs.mkdirSync(path.dirname(snap.absPath), { recursive: true });
      fs.writeFileSync(snap.absPath, snap.previousContent, 'utf8');
    } else if (fs.existsSync(snap.absPath)) {
      fs.unlinkSync(snap.absPath);
    }
    this.snapshots.delete(undoId);
    const idx = this.snapshotOrder.indexOf(undoId);
    if (idx !== -1) this.snapshotOrder.splice(idx, 1);

    const key = snap.workspace + '/' + snap.relPath;
    const heat = this.fileHeat.get(key);
    if (heat && heat.undoId === undoId) heat.undoId = null;

    if (!silent) {
      this.events.unshift({
        id: crypto.randomUUID().slice(0, 8),
        timestamp: new Date().toISOString(),
        timeLabel: new Date().toTimeString().slice(0, 8),
        sessionId: 'ui',
        client: 'Observatory UI',
        baseLabel: 'UI',
        workspace: snap.workspace,
        tool: 'undo_snapshot',
        where: snap.relPath,
        note: 'Reverted edit made by ' + snap.clientLabel,
        status: 'ALLOWED',
        ms: 1,
        bytesOut: 0,
        preview: 'Restored ' + snap.workspace + '/' + snap.relPath
      });
      this.broadcast('state', this.getSnapshotState());
    }
    return snap;
  }

  restoreCheckpoint(checkpointId) {
    const grp = this.turnGroups.get(checkpointId);
    if (!grp) throw new Error('Checkpoint not found or already restored');
    const activeIds = grp.undoIds.filter((uid) => this.snapshots.has(uid)).reverse();
    if (!activeIds.length) throw new Error('Checkpoint has no active snapshots');
    const restored = [];
    for (const uid of activeIds) {
      const snap = this.undoSnapshot(uid, true);
      restored.push(snap.workspace + '/' + snap.relPath);
    }
    this.turnGroups.delete(checkpointId);
    this.events.unshift({
      id: crypto.randomUUID().slice(0, 8),
      timestamp: new Date().toISOString(),
      timeLabel: new Date().toTimeString().slice(0, 8),
      sessionId: 'ui',
      client: 'Observatory UI',
      baseLabel: 'UI',
      workspace: grp.workspace,
      tool: 'restore_checkpoint',
      where: restored.length + ' file(s)',
      note: 'Restored checkpoint ' + checkpointId + ' (' + grp.clientLabel + ')',
      status: 'ALLOWED',
      ms: 2,
      bytesOut: 0,
      preview: 'Restored:\n' + restored.join('\n')
    });
    this.broadcast('state', this.getSnapshotState());
    return { checkpointId, restored };
  }

  appendAudit(ev) {
    try {
      const line = JSON.stringify({
        timestamp: ev.timestamp,
        client: ev.client,
        workspace: ev.workspace,
        operation: ev.tool,
        where: ev.where,
        note: ev.note,
        result: ev.status,
        durationMs: ev.ms,
        bytesOut: ev.bytesOut
      }) + '\n';
      fs.appendFile(AUDIT_LOG_PATH, line, () => {});
    } catch {}
  }

  addSseClient(res) {
    this.sseClients.add(res);
    res.write('event: state\ndata: ' + JSON.stringify(this.getSnapshotState()) + '\n\n');
    res.on('close', () => this.sseClients.delete(res));
  }

  broadcast(eventName, payload) {
    if (this.sseClients.size === 0) return;
    const msg = 'event: ' + eventName + '\ndata: ' + JSON.stringify(payload) + '\n\n';
    for (const res of this.sseClients) {
      try { res.write(msg); } catch { this.sseClients.delete(res); }
    }
  }

  getSnapshotState(extra = {}) {
    const mem = process.memoryUsage();
    const now = Date.now();
    const sessions = [...this.sessions.values()].filter((s) =>
      s.ops > 0 || s.status === 'RUNNING' || (now - s.lastSeenAt < 15000 && s.baseLabel !== 'mcp')
    );
    const tools = [...this.toolStats.values()].sort((a, b) => b.bytesOut - a.bytesOut);
    const files = [...this.fileHeat.values()].reverse();
    return {
      ts: Date.now(),
      daemonRssMb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
      totalBytesOut: this.totalBytesOut,
      totalReads: this.totalReads,
      totalWrites: this.totalWrites,
      totalLinesAdded: this.totalLinesAdded,
      totalLinesRemoved: this.totalLinesRemoved,
      blockedCount: this.blockedCount,
      sessions,
      events: this.events.slice(0, 100),
      files,
      tools,
      checkpoints: this.listCheckpoints(),
      ...extra
    };
  }
}
