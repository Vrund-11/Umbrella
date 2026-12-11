import assert from 'node:assert/strict';
import test from 'node:test';
import { ProcessManager } from '../src/processes.mjs';
import { ApprovalGate } from '../src/gate.mjs';

const telemetry = { broadcast() {} };

test('refuses unknown and already-exited process IDs', async () => {
  const manager = new ProcessManager(telemetry);
  assert.equal(await manager.stopPid(2147483647), false);
  manager.managed.set(2147483647, { pid: 2147483647, status: 'EXITED (0)' });
  assert.equal(await manager.stopPid(2147483647), false);
  assert.equal(manager.sendInput(2147483647, 'test'), false);
  assert.equal(await manager.killAll(), 0);
});

test('turbo transition rejects queued requests instead of silently approving', async () => {
  const gate = new ApprovalGate(telemetry, false);
  assert.equal(gate.needsApproval('send_process_input'), true);
  assert.equal(gate.needsApproval('agy_fast'), true);
  const request = gate.requestApproval({ client: 'test', tool: 'run_command', target: 'test' });
  gate.setTurboMode(true);
  assert.equal(await request, false);
  assert.equal(gate.snapshot().pending.length, 0);
  assert.equal(gate.needsApproval('run_command'), false);
});
