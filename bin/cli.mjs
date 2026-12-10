#!/usr/bin/env node
import { exec, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import {
  ADMIN_TOKEN_PATH,
  DAEMON_ROOT,
  loadConfig,
  PID_PATH,
  STATE_DIR,
  TRAY_PID_PATH,
  UI_PROFILE_DIR,
  writeEnvUpdates
} from '../src/config.mjs';

const cmd = (process.argv[2] || 'start').toLowerCase();
const flags = new Set(process.argv.slice(3));

function localRequest(port, reqPath, method = 'GET', extraHeaders = {}) {
  return new Promise((resolve) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, path: reqPath, method, headers: extraHeaders, agent: false, timeout: 1200 },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) return resolve(null);
          try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { resolve({ ok: true }); }
        });
      }
    );
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
    req.end();
  });
}

function isAlive(port) {
  return localRequest(port, '/api/config', 'GET');
}

function readPid(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    return /^\d+$/.test(raw) ? Number(raw) : null;
  } catch {
    return null;
  }
}

function killTree(pid) {
  return new Promise((resolve) => {
    if (!pid) return resolve();
    if (process.platform === 'win32') {
      exec('taskkill /PID ' + pid + ' /T /F', () => resolve());
    } else {
      try { process.kill(-pid, 'SIGTERM'); } catch {
        try { process.kill(pid, 'SIGTERM'); } catch {}
      }
      setTimeout(() => {
        try { process.kill(-pid, 'SIGKILL'); } catch {
          try { process.kill(pid, 'SIGKILL'); } catch {}
        }
        resolve();
      }, 400);
    }
  });
}

function openObservatory(port) {
  const url = 'http://127.0.0.1:' + port + '/ui';
  fs.mkdirSync(UI_PROFILE_DIR, { recursive: true });
  if (process.platform === 'win32') {
    const browsers = [
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
    ];
    for (const bin of browsers) {
      if (fs.existsSync(bin)) {
        const child = spawn(bin, [
          '--app=' + url,
          '--user-data-dir=' + UI_PROFILE_DIR,
          '--window-size=1420,900',
          '--no-first-run',
          '--no-default-browser-check'
        ], { detached: true, stdio: 'ignore', windowsHide: false });
        child.unref();
        return;
      }
    }
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

async function stopAll(port) {
  let adminHeaders = {};
  try {
    if (fs.existsSync(ADMIN_TOKEN_PATH)) {
      adminHeaders = { 'X-Umbrella-Admin': fs.readFileSync(ADMIN_TOKEN_PATH, 'utf8').trim() };
    }
  } catch {}
  await localRequest(port, '/api/stop-daemon', 'POST', adminHeaders);
  await new Promise((r) => setTimeout(r, 350));
  const dpid = readPid(PID_PATH);
  if (dpid) {
    await killTree(dpid);
    try { fs.unlinkSync(PID_PATH); } catch {}
  }
  const tpid = readPid(TRAY_PID_PATH);
  if (tpid) {
    await killTree(tpid);
    try { fs.unlinkSync(TRAY_PID_PATH); } catch {}
  }
}

function createDesktopShortcut() {
  const home = os.homedir();
  const desktopCandidates = [path.join(home, 'OneDrive', 'Desktop'), path.join(home, 'Desktop'), home];
  const desktop = desktopCandidates.find((d) => fs.existsSync(d)) || home;

  if (process.platform === 'win32') {
    const lnkPath = path.join(desktop, 'Umbrella.lnk');
    const psScript = path.join(DAEMON_ROOT, 'scripts', 'control.ps1');
    const icoPath = path.join(DAEMON_ROOT, 'assets', 'umbrella.ico');
    const q = String.fromCharCode(39); const psBody = ['$ws = New-Object -ComObject WScript.Shell', '$sc = $ws.CreateShortcut(' + q + lnkPath + q + ')', '$sc.TargetPath = ' + q + 'powershell.exe' + q, '$sc.Arguments = ' + q + '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + psScript + '" -Action launch' + q, '$sc.WorkingDirectory = ' + q + DAEMON_ROOT + q, fs.existsSync(icoPath) ? '$sc.IconLocation = ' + q + icoPath + ',0' + q : '', '$sc.Description = ' + q + 'Umbrella (LocalBridge OS) - 0 MB Idle AI Bridge' + q, '$sc.Save()'].filter(Boolean).join('; '); const encoded = Buffer.from(psBody, 'utf16le').toString('base64'); execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true });
    console.log('Created Windows Desktop shortcut:', lnkPath);
    return;
  }

  if (process.platform === 'darwin') {
    const out = path.join(desktop, 'Umbrella.command');
    const body = '#!/bin/bash\ncd "' + DAEMON_ROOT + '" && node bin/cli.mjs start\n';
    fs.writeFileSync(out, body, 'utf8');
    fs.chmodSync(out, 0o755);
    console.log('Created macOS Desktop launcher:', out);
    return;
  }

  const out = path.join(desktop, 'Umbrella.desktop');
  const body = [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Umbrella (LocalBridge OS)',
    'Comment=Zero-config 0 MB idle MCP bridge for Gemini, Claude & ChatGPT',
    'Exec=node "' + path.join(DAEMON_ROOT, 'bin', 'cli.mjs') + '" start',
    'Path=' + DAEMON_ROOT,
    'Terminal=false',
    'Categories=Development;Utility;'
  ].join('\n') + '\n';
  fs.writeFileSync(out, body, 'utf8');
  fs.chmodSync(out, 0o755);
  console.log('Created Linux Desktop launcher:', out);
}

const cfg = loadConfig();

if (cmd === 'status') {
  const live = await isAlive(cfg.port);
  if (!live) {
    console.log('Umbrella: OFF (0 MB RAM)');
    process.exit(0);
  }
  console.log('Umbrella: ONLINE');
  console.log('  Observatory: http://127.0.0.1:' + cfg.port + '/ui');
  console.log('  Local MCP:  ', live.localUrl);
  console.log('  Public MCP: ', live.publicUrl || '(local-only or connecting)');
  console.log('  Domain Mode:', live.isStaticDomain ? 'Static Domain' : 'Temporary URL');
  console.log('  Root Folders:', (live.allowedRoots || [live.allowedRoot]).join(', '));
  process.exit(0);
}

if (cmd === 'stop') {
  await stopAll(cfg.port);
  console.log('Umbrella stopped cleanly (0 MB RAM).');
  process.exit(0);
}

if (cmd === 'ui') {
  openObservatory(cfg.port);
  process.exit(0);
}

if (cmd === 'shortcut') {
  createDesktopShortcut();
  process.exit(0);
}

if (cmd === 'setup') {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log('\nUmbrella (LocalBridge) - Quick Setup\n');
  const currentRoots = (cfg.allowedRoots || [cfg.allowedRoot]).join(', ');
  const rootAns = await rl.question('Root project folders (comma-separated) [' + currentRoots + ']: ');
  const provAns = await rl.question('Tunnel provider (ngrok / cloudflared / none) [' + (cfg.tunnelProvider || 'ngrok') + ']: ');
  const chosenProv = (provAns.trim() || cfg.tunnelProvider || 'ngrok').toLowerCase();
  const tokenAns = chosenProv === 'ngrok'
    ? await rl.question('ngrok Authtoken (blank to keep/skip) [' + (cfg.ngrokAuthtoken ? '***set***' : 'none') + ']: ')
    : '';
  const domainAns = chosenProv === 'ngrok'
    ? await rl.question('Free static ngrok domain (optional, prevents URL resets) [' + (cfg.ngrokDomain || 'ephemeral') + ']: ')
    : '';
  rl.close();
  const updates = {};
  if (rootAns.trim()) {
    updates.ALLOWED_ROOTS = rootAns.trim();
    updates.ALLOWED_ROOT = rootAns.split(/[;,]/)[0].trim();
  }
  if (provAns.trim() && ['ngrok', 'cloudflared', 'none'].includes(chosenProv)) {
    updates.TUNNEL_PROVIDER = chosenProv;
  }
  if (tokenAns.trim()) {
    updates.NGROK_AUTHTOKEN = tokenAns.trim();
    if (!updates.TUNNEL_PROVIDER) updates.TUNNEL_PROVIDER = 'ngrok';
  }
  if (domainAns.trim()) updates.NGROK_DOMAIN = domainAns.trim();
  if (Object.keys(updates).length) writeEnvUpdates(updates);
  console.log('Saved .env configuration. Run "npm start" to launch Dashboard.');
  process.exit(0);
}

if (cmd === 'start' || cmd === 'launch') {
  const already = await isAlive(cfg.port);
  if (!already) {
    fs.mkdirSync(path.join(STATE_DIR, 'logs'), { recursive: true });
    const outFd = fs.openSync(path.join(STATE_DIR, 'logs', 'daemon.log'), 'a');
    const errFd = fs.openSync(path.join(STATE_DIR, 'logs', 'daemon.err.log'), 'a');
    const child = spawn(process.execPath, [path.join(DAEMON_ROOT, 'src', 'server.mjs')], {
      cwd: DAEMON_ROOT,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', outFd, errFd]
    });
    fs.closeSync(outFd);
    fs.closeSync(errFd);
    child.unref();
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 200));
      if (await isAlive(cfg.port)) break;
    }
    if (process.platform === 'win32' && !flags.has('--no-tray')) {
      const psScript = path.join(DAEMON_ROOT, 'scripts', 'control.ps1');
      if (fs.existsSync(psScript) && !readPid(TRAY_PID_PATH)) {
        const tray = spawn('powershell.exe', [
          '-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-STA',
          '-File', psScript, '-Action', 'tray'
        ], { detached: true, windowsHide: true, stdio: 'ignore' });
        tray.unref();
      }
    }
  }
  const live = await isAlive(cfg.port);
  console.log('Umbrella Observatory: http://127.0.0.1:' + cfg.port + '/ui');
  if (live?.publicUrl) console.log('Public MCP Endpoint:  ' + live.publicUrl);
  if (!flags.has('--no-browser')) openObservatory(cfg.port);
} else {
  console.log('Usage: umbrella <start|ui|status|stop|setup|shortcut>');
}
