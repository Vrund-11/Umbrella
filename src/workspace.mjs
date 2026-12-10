import fs from 'node:fs';
import path from 'node:path';

const SENSITIVE_PATTERNS = [
  /(^|[\\/])\.env(\..+)?$/i,
  /\.(pem|key|p12|pfx)$/i,
  /(^|[\\/])(id_rsa|id_ed25519|credentials\.json|secrets?\..*)$/i
];

export class WorkspaceSecurityError extends Error {
  constructor(message) {
    super(message);
    this.name = 'WorkspaceSecurityError';
  }
}

function isInsideDir(candidate, root) {
  const normRoot = path.resolve(root);
  const normCand = path.resolve(candidate);
  if (process.platform === 'win32') {
    const a = normCand.toLowerCase();
    const b = normRoot.toLowerCase();
    return a === b || a.startsWith(b + path.sep);
  }
  return normCand === normRoot || normCand.startsWith(normRoot + path.sep);
}

/** Resolves deepest existing ancestor via realpathSync so symlink escapes cannot bypass path jail. */
function realpathDeepest(targetPath) {
  let probe = path.resolve(targetPath);
  const tail = [];
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    tail.unshift(path.basename(probe));
    probe = parent;
  }
  const realBase = fs.realpathSync(probe);
  return path.join(realBase, ...tail);
}

/** Manages multi-workspace discovery, canonical path-jail enforcement, and per-repo write locks. */
export class WorkspaceManager {
  constructor(allowedRoot) {
    this.setAllowedRoot(allowedRoot);
    this.writeQueues = new Map();
    this.activeLocks = new Map();
  }

  setAllowedRoot(nextRoot) {
    const resolved = path.resolve(nextRoot);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) throw new WorkspaceSecurityError("Allowed root directory does not exist: " + resolved);
    this.allowedRoot = fs.realpathSync(resolved);
  }

  /** Lazy top-level workspace scan only (never crawls node_modules on startup). */
  listWorkspaces() {
    const entries = fs.readdirSync(this.allowedRoot, { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules')
      .map((e) => {
        const wsPath = path.join(this.allowedRoot, e.name);
        return {
          name: e.name,
          path: wsPath,
          hasGit: fs.existsSync(path.join(wsPath, '.git')),
          hasPackageJson: fs.existsSync(path.join(wsPath, 'package.json')),
          writeLockBy: this.activeLocks.get(e.name) || null
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  resolveWorkspaceRoot(workspaceName) {
    if (!workspaceName || typeof workspaceName !== 'string') {
      throw new WorkspaceSecurityError('Specify `workspace` (e.g. "my-app") or call `use_workspace` first.');
    }
    const clean = workspaceName.trim();
    if (!clean || clean.includes('..') || clean.includes('/') || clean.includes('\\')) {
      throw new WorkspaceSecurityError(`Invalid workspace name: "${workspaceName}"`);
    }
    const joined = path.resolve(this.allowedRoot, clean);
    if (!fs.existsSync(joined) || !fs.statSync(joined).isDirectory()) {
      throw new WorkspaceSecurityError(`Workspace not found under allowed root: "${clean}"`);
    }
    const real = fs.realpathSync(joined);
    if (!isInsideDir(real, this.allowedRoot) || real.toLowerCase() === this.allowedRoot.toLowerCase()) {
      throw new WorkspaceSecurityError(`Workspace escapes allowed root: "${clean}"`);
    }
    return { name: clean, root: real };
  }

  resolvePath(workspaceName, relPath = '.') {
    const ws = this.resolveWorkspaceRoot(workspaceName);
    const raw = String(relPath || '.').trim();
    if (path.isAbsolute(raw)) {
      const realAbs = realpathDeepest(raw);
      if (!isInsideDir(realAbs, ws.root)) {
        throw new WorkspaceSecurityError(`Path escapes workspace "${ws.name}" (and ALLOWED_ROOT): ${raw}`);
      }
      const normalizedRel = path.relative(ws.root, realAbs).replace(/\\/g, '/') || '.';
      return { workspace: ws.name, root: ws.root, absPath: realAbs, relPath: normalizedRel };
    }
    const candidate = path.resolve(ws.root, raw);
    const realTarget = realpathDeepest(candidate);
    if (!isInsideDir(realTarget, ws.root) || !isInsideDir(realTarget, this.allowedRoot)) {
      throw new WorkspaceSecurityError(`Path traversal blocked outside "${ws.name}": ${relPath}`);
    }
    const normalizedRel = path.relative(ws.root, realTarget).replace(/\\/g, '/') || '.';
    return { workspace: ws.name, root: ws.root, absPath: realTarget, relPath: normalizedRel };
  }

  isSensitive(relPath) {
    return SENSITIVE_PATTERNS.some((rx) => rx.test(relPath));
  }

  /** Serializes mutating operations inside a workspace so parallel AI chats do not collide. */
  async withWriteLock(workspaceName, holderLabel, fn) {
    const prev = this.writeQueues.get(workspaceName) || Promise.resolve();
    let release;
    const next = new Promise((r) => { release = r; });
    this.writeQueues.set(workspaceName, prev.then(() => next));
    await prev;
    this.activeLocks.set(workspaceName, holderLabel);
    try {
      return await fn();
    } finally {
      if (this.activeLocks.get(workspaceName) === holderLabel) {
        this.activeLocks.delete(workspaceName);
      }
      release();
    }
  }
}
