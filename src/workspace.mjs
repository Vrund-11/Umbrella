import fs from 'node:fs';
import path from 'node:path';

const ENV_SAFE_TEMPLATE_RX = /(^|[\\/])\.env\.(example|sample|template)$/i;
const SENSITIVE_PATTERNS = [
  /(^|[\\/])\.env(\..+)?$/i,
  /\.(pem|key|p12|pfx)$/i,
  /(^|[\\/])(id_rsa|id_ed25519|credentials\.json|secrets?\..*)$/i,
  /(^|[\\/])\.localbridge([\\/]|$)/i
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

function sameOrInside(candidate, roots) {
  return roots.some((r) => isInsideDir(candidate, r));
}

function normCmp(p) {
  return process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p);
}

/** Manages multi-root workspace discovery, canonical path-jail enforcement, and per-file write locks. */
export class WorkspaceManager {
  constructor(allowedRootsInput) {
    this.writeQueues = new Map();
    this.activeLocks = new Map();
    this.setAllowedRoots(allowedRootsInput);
  }

  setAllowedRoots(nextRootsInput) {
    const rawList = Array.isArray(nextRootsInput)
      ? nextRootsInput
      : String(nextRootsInput || '').split(/[;,]/).map((s) => s.trim()).filter(Boolean);
    const seen = new Set();
    const nextRoots = [];
    for (const r of rawList) {
      const resolved = path.resolve(r);
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
        throw new WorkspaceSecurityError('Allowed root directory does not exist: ' + resolved);
      }
      const real = fs.realpathSync(resolved);
      const key = normCmp(real);
      if (!seen.has(key)) {
        seen.add(key);
        nextRoots.push(real);
      }
    }
    if (!nextRoots.length) {
      throw new WorkspaceSecurityError('At least one valid ALLOWED_ROOTS directory is required');
    }
    this.allowedRoots = nextRoots;
    this.allowedRoot = nextRoots[0];
  }

  setAllowedRoot(nextRoot) {
    this.setAllowedRoots(nextRoot);
  }

  getWorkspaceLock(wsName) {
    const prefix = wsName + '/';
    for (const [k, holder] of this.activeLocks) {
      if (k === wsName || k.startsWith(prefix)) return holder;
    }
    return null;
  }

  /** Lazy top-level workspace scan across all ALLOWED_ROOTS (never crawls node_modules on startup). */
  listWorkspaces() {
    const seen = new Set();
    const out = [];
    for (const rootDir of this.allowedRoots) {
      let entries;
      try { entries = fs.readdirSync(rootDir, { withFileTypes: true }); } catch { continue; }
      const rootName = path.basename(rootDir);
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
        const wsPath = path.join(rootDir, e.name);
        let real;
        try { real = fs.realpathSync(wsPath); } catch { real = wsPath; }
        const k = normCmp(real);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({
          name: e.name,
          rootName,
          path: real,
          hasGit: fs.existsSync(path.join(real, '.git')),
          hasPackageJson: fs.existsSync(path.join(real, 'package.json')),
          writeLockBy: this.getWorkspaceLock(e.name)
        });
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  resolveWorkspaceRoot(workspaceName) {
    if (!workspaceName || typeof workspaceName !== 'string') {
      throw new WorkspaceSecurityError('Specify `workspace` (e.g. "my-app") or call `use_workspace` first.');
    }
    const clean = workspaceName.trim();
    if (!clean) throw new WorkspaceSecurityError('Workspace name cannot be empty.');

    if (path.isAbsolute(clean)) {
      if (!fs.existsSync(clean) || !fs.statSync(clean).isDirectory()) {
        throw new WorkspaceSecurityError(`Workspace directory not found: "${clean}"`);
      }
      const real = fs.realpathSync(clean);
      const owner = this.allowedRoots.find((r) => isInsideDir(real, r) && normCmp(real) !== normCmp(r));
      if (!owner) {
        throw new WorkspaceSecurityError(`Workspace escapes ALLOWED_ROOTS: "${clean}"`);
      }
      return { name: path.basename(real), root: real };
    }

    if (clean.includes('..')) {
      throw new WorkspaceSecurityError(`Invalid workspace name: "${workspaceName}"`);
    }

    const parts = clean.split(/[\\/]/).filter(Boolean);
    if (parts.length === 2) {
      const [rootHint, wsPart] = parts;
      const rootDir = this.allowedRoots.find((r) => path.basename(r).toLowerCase() === rootHint.toLowerCase());
      if (rootDir) {
        const joined = path.resolve(rootDir, wsPart);
        if (fs.existsSync(joined) && fs.statSync(joined).isDirectory()) {
          const real = fs.realpathSync(joined);
          if (isInsideDir(real, rootDir) && normCmp(real) !== normCmp(rootDir)) {
            return { name: path.basename(real), root: real };
          }
        }
      }
    } else if (parts.length === 1) {
      const target = parts[0];
      for (const rootDir of this.allowedRoots) {
        const joined = path.resolve(rootDir, target);
        if (!fs.existsSync(joined) || !fs.statSync(joined).isDirectory()) continue;
        const real = fs.realpathSync(joined);
        if (isInsideDir(real, rootDir) && normCmp(real) !== normCmp(rootDir)) {
          return { name: path.basename(real), root: real };
        }
      }
    } else {
      throw new WorkspaceSecurityError(`Invalid workspace name: "${workspaceName}"`);
    }

    throw new WorkspaceSecurityError(`Workspace not found under ALLOWED_ROOTS: "${clean}"`);
  }

  /** Finds workspace + relative path for an absolute path inside any allowed workspace. */
  findWorkspaceForAbsPath(absTarget) {
    const realTarget = realpathDeepest(absTarget);
    const list = this.listWorkspaces().sort((a, b) => b.path.length - a.path.length);
    for (const ws of list) {
      if (isInsideDir(realTarget, ws.path)) {
        const relPath = path.relative(ws.path, realTarget).replace(/\\/g, '/') || '.';
        return { workspace: ws.name, root: ws.path, absPath: realTarget, relPath };
      }
    }
    return null;
  }

  /** Infers actual target workspace name from command/text paths (including symlinked paths like macOS /var -> /private/var). */
  inferWorkspaceFromText(text) {
    if (!text || typeof text !== 'string') return null;
    const normText = text.replace(/\\/g, '/').toLowerCase();
    const list = this.listWorkspaces().sort((a, b) => b.path.length - a.path.length);
    for (const ws of list) {
      const p = ws.path.replace(/\\/g, '/').toLowerCase();
      if (normText.includes(p)) return ws.name;
    }
    const candidates = text.match(/(?:[A-Za-z]:[\\/]|\/)[^\s'"`),;]+/g) || [];
    for (const cand of candidates) {
      try {
        const hit = this.findWorkspaceForAbsPath(cand);
        if (hit) return hit.workspace;
      } catch {}
    }
    return null;
  }

  resolvePath(workspaceName, relPath = '.') {
    const raw = String(relPath || '.').trim();
    if (!workspaceName && path.isAbsolute(raw)) {
      const hit = this.findWorkspaceForAbsPath(raw);
      if (hit) return hit;
    }
    const ws = this.resolveWorkspaceRoot(workspaceName);
    if (path.isAbsolute(raw)) {
      const realAbs = realpathDeepest(raw);
      if (!isInsideDir(realAbs, ws.root)) {
        const alt = this.findWorkspaceForAbsPath(raw);
        if (alt) return alt;
        throw new WorkspaceSecurityError(`Path escapes workspace "${ws.name}" (and ALLOWED_ROOTS): ${raw}`);
      }
      const normalizedRel = path.relative(ws.root, realAbs).replace(/\\/g, '/') || '.';
      return { workspace: ws.name, root: ws.root, absPath: realAbs, relPath: normalizedRel };
    }
    const candidate = path.resolve(ws.root, raw);
    const realTarget = realpathDeepest(candidate);
    if (!isInsideDir(realTarget, ws.root) || !sameOrInside(realTarget, this.allowedRoots)) {
      throw new WorkspaceSecurityError(`Path traversal blocked outside "${ws.name}": ${relPath}`);
    }
    const normalizedRel = path.relative(ws.root, realTarget).replace(/\\/g, '/') || '.';
    return { workspace: ws.name, root: ws.root, absPath: realTarget, relPath: normalizedRel };
  }

  isSensitive(relPath) {
    const normalized = String(relPath || '');
    if (ENV_SAFE_TEMPLATE_RX.test(normalized)) return false;
    return SENSITIVE_PATTERNS.some((rx) => rx.test(normalized));
  }

  /** Serializes mutating operations per lock key (per-file path) so parallel AI chats edit different files simultaneously. */
  async withWriteLock(lockKey, holderLabel, fn) {
    const prev = this.writeQueues.get(lockKey) || Promise.resolve();
    let release;
    const next = new Promise((r) => { release = r; });
    this.writeQueues.set(lockKey, prev.then(() => next));
    await prev;
    this.activeLocks.set(lockKey, holderLabel);
    try {
      return await fn();
    } finally {
      if (this.activeLocks.get(lockKey) === holderLabel) {
        this.activeLocks.delete(lockKey);
      }
      release();
    }
  }
}
