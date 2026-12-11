import { exec, spawn } from 'node:child_process';

const MAX_OUTPUT_LINES = 250;
const MAX_CMD_BYTES = 512 * 1024;

function killProcessTree(pid) {
  return new Promise((resolve) => {
    if (!pid) return resolve();
    if (process.platform === 'win32') {
      exec(`taskkill /PID ${pid} /T /F`, () => resolve());
    } else {
      try { process.kill(-pid, 'SIGKILL'); } catch {
        try { process.kill(pid, 'SIGKILL'); } catch {}
      }
      resolve();
    }
  });
}

/** Manages finite commands and background dev servers with hard PID tracking & tree-kill cleanup. */
export class ProcessManager {
  constructor(telemetry) {
    this.telemetry = telemetry;
    this.managed = new Map();
  }

  async runCommand({ cwd, workspace, command, clientLabel, timeoutMs = 120000 }) {
    return new Promise((resolve) => {
      const start = Date.now();
      const child = spawn(command, {
        cwd,
        shell: true,
        detached: process.platform !== 'win32',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      const pid = child.pid;
      const entry = {
        pid, client: clientLabel, workspace, cmd: command,
        startedAt: start, ramMB: 0, port: '-', status: 'RUNNING',
        logs: [], proc: child, finite: true
      };
      if (pid) this.managed.set(pid, entry);
      this.telemetry.broadcast('procs', this.list());

      let out = '';
      let truncated = false;
      let timedOut = false;

      const append = (chunk, isErr) => {
        const str = chunk.toString('utf8');
        if (Buffer.byteLength(out, 'utf8') + Buffer.byteLength(str, 'utf8') <= MAX_CMD_BYTES) {
          out += str;
        } else {
          truncated = true;
        }
        for (const line of str.split(/\r?\n/)) {
          if (!line) continue;
          entry.logs.push((isErr ? '[err] ' : '') + line);
          if (entry.logs.length > MAX_OUTPUT_LINES) entry.logs.shift();
        }
        this.telemetry.broadcast('procs', this.list());
      };

      child.stdout?.on('data', (d) => append(d, false));
      child.stderr?.on('data', (d) => append(d, true));

      const timer = setTimeout(async () => {
        timedOut = true;
        await killProcessTree(pid);
      }, timeoutMs);

      child.on('close', (code) => {
        clearTimeout(timer);
        if (pid) this.managed.delete(pid);
        this.telemetry.broadcast('procs', this.list());
        resolve({
          exitCode: code ?? (timedOut ? 124 : 1),
          timedOut,
          truncated,
          durationMs: Date.now() - start,
          output: out
        });
      });

      child.on('error', (err) => {
        clearTimeout(timer);
        if (pid) this.managed.delete(pid);
        this.telemetry.broadcast('procs', this.list());
        resolve({ exitCode: 1, timedOut: false, truncated: false, durationMs: Date.now() - start, output: err.message });
      });
    });
  }

  startManaged({ cwd, workspace, command, clientLabel }) {
    const start = Date.now();
    const child = spawn(command, { cwd, shell: true, detached: process.platform !== 'win32', windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const pid = child.pid;
    const entry = {
      pid, client: clientLabel, workspace, cmd: command,
      startedAt: start, ramMB: 0, port: '-', status: 'RUNNING',
      logs: [], proc: child, finite: false
    };
    const pushLogs = (d, isErr) => {
      const str = d.toString('utf8');
      const portMatch = str.match(/https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0):(\d{2,5})/i) || str.match(/listening on.*?:(\d{2,5})/i);
      if (portMatch) entry.port = `127.0.0.1:${portMatch[1]}`;
      for (const line of str.split(/\r?\n/)) {
        if (!line) continue;
        entry.logs.push((isErr ? '[err] ' : '') + line);
        if (entry.logs.length > MAX_OUTPUT_LINES) entry.logs.shift();
      }
      this.telemetry.broadcast('procs', this.list());
    };
    child.stdout?.on('data', (d) => pushLogs(d, false));
    child.stderr?.on('data', (d) => pushLogs(d, true));
    child.on('close', (code) => {
      entry.status = `EXITED (${code ?? 0})`;
      this.telemetry.broadcast('procs', this.list());
    });
    if (pid) this.managed.set(pid, entry);
    this.telemetry.broadcast('procs', this.list());
    return { pid, workspace, cmd: command };
  }

  readOutput(pid, tail = 80) {
    const entry = this.managed.get(Number(pid));
    if (!entry) return null;
    return { pid: entry.pid, status: entry.status, port: entry.port, lines: entry.logs.slice(-tail) };
  }

  sendInput(pid, input) {
    const entry = this.managed.get(Number(pid));
    if (!entry || entry.status !== 'RUNNING' || !entry.proc?.stdin || entry.proc.stdin.destroyed) return false;
    entry.proc.stdin.write(input.endsWith('\n') ? input : input + '\n');
    return true;
  }

  async stopPid(pid) {
    const id = Number(pid);
    const entry = this.managed.get(id);
    if (!entry || entry.status !== 'RUNNING' || !Number.isSafeInteger(id) || id <= 0) return false;
    await killProcessTree(id);
    this.managed.delete(id);
    this.telemetry.broadcast('procs', this.list());
    return Boolean(entry);
  }

  async killAll() {
    const pids = [...this.managed.values()].filter(e => e.status === 'RUNNING').map(e => e.pid);
    await Promise.all(pids.map((p) => killProcessTree(p)));
    this.managed.clear();
    this.telemetry.broadcast('procs', this.list());
    return pids.length;
  }

  list() {
    return [...this.managed.values()].map((e) => ({
      pid: e.pid,
      client: e.client,
      workspace: e.workspace,
      cmd: e.cmd,
      port: e.port,
      ramMB: e.ramMB,
      status: e.status,
      uptimeSec: Math.round((Date.now() - e.startedAt) / 1000),
      logs: e.logs.slice(-40)
    }));
  }
}
