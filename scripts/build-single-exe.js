'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

if (fs.existsSync(distDir)) {
  fs.rmSync(distDir, { recursive: true, force: true });
}

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const builderBin = path.join(
  rootDir,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder'
);

const res = spawnSync(builderBin, ['--win', 'nsis', '--publish', 'never'], {
  cwd: rootDir,
  env,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

if (res.status !== 0) {
  process.exit(res.status || 1);
}

// Keep dist/ strictly to the single Paper-Setup.exe installer
for (const entry of fs.readdirSync(distDir)) {
  if (entry !== 'Paper-Setup.exe') {
    fs.rmSync(path.join(distDir, entry), { recursive: true, force: true });
  }
}

const exePath = path.join(distDir, 'Paper-Setup.exe');
if (!fs.existsSync(exePath)) {
  console.error('Expected single installer not found at:', exePath);
  process.exit(1);
}

console.log('Built single customer installer:', exePath);
