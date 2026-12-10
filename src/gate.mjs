import crypto from 'node:crypto';

const RISKY_CMD_RX = /(rm\s+-rf|del\s+\/[sqf]|rmdir\s+\/s|git\s+reset\s+--hard|git\s+clean\s+-fd|prisma\s+migrate\s+reset|drop\s+table|format\s+)/i;

/** Manages Turbo Mode vs interactive Approval Gate for destructive operations. */
export class ApprovalGate {
  constructor(telemetry, initialTurbo = true) {
    this.telemetry = telemetry;
    this.turboMode = initialTurbo;
    this.pending = new Map();
  }

  setTurboMode(enabled) {
    this.turboMode = Boolean(enabled);
    if (this.turboMode) {
      for (const [id] of this.pending) this.resolve(id, true);
    }
    this.telemetry.broadcast('gate', this.snapshot());
  }

  needsApproval(tool, targetSummary = '') {
    if (this.turboMode) return false;
    if (tool === 'delete_file' || tool === 'delete_directory') return true;
    if (tool === 'run_command' && RISKY_CMD_RX.test(targetSummary)) return true;
    return false;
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
