import crypto from 'node:crypto';

/** Manages Turbo Mode vs interactive Approval Gate for shell execution & file deletions. */
export class ApprovalGate {
  constructor(telemetry, initialTurbo = false) {
    this.telemetry = telemetry;
    this.turboMode = Boolean(initialTurbo);
    this.pending = new Map();
  }

  setTurboMode(enabled) {
    this.turboMode = Boolean(enabled);
    if (this.turboMode) {
      // A mode change never authorizes requests queued under the previous policy.
      for (const [id] of this.pending) this.resolve(id, false);
    }
    this.telemetry.broadcast('gate', this.snapshot());
  }

  needsApproval(tool) {
    if (this.turboMode) return false;
    return tool === 'delete_file' || tool === 'delete_directory' || tool === 'run_command' || tool === 'start_process' || tool === 'send_process_input' || tool === 'agy_fast';
  }

  requestApproval({ client, workspace, tool, target, note, risk = 'MEDIUM' }) {
    if (this.turboMode) return Promise.resolve(true);
    const id = `gate_${crypto.randomBytes(4).toString('hex')}`;
    return new Promise((resolvePromise) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.telemetry.broadcast('gate', this.snapshot());
        resolvePromise(false);
      }, 120000);
      this.pending.set(id, {
        id, client, workspace, tool, target, note: note || '', risk,
        createdAt: Date.now(),
        resolve: (allowed) => {
          clearTimeout(timer);
          resolvePromise(allowed);
        }
      });
      this.telemetry.broadcast('gate', this.snapshot());
    });
  }

  resolve(id, allowed) {
    const item = this.pending.get(id);
    if (!item) return false;
    this.pending.delete(id);
    item.resolve(Boolean(allowed));
    this.telemetry.broadcast('gate', this.snapshot());
    return true;
  }

  snapshot() {
    return {
      turboMode: this.turboMode,
      pending: [...this.pending.values()].map(({ resolve, ...rest }) => rest)
    };
  }
}
