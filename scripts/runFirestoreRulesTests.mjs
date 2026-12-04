import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const PORT = 8089;
const HOST = '127.0.0.1';

function findEmulatorJar() {
  const cacheDir = path.join(os.homedir(), '.cache', 'firebase', 'emulators');
  if (!fs.existsSync(cacheDir)) return null;
  const jars = fs
    .readdirSync(cacheDir)
    .filter((f) => f.startsWith('cloud-firestore-emulator-') && f.endsWith('.jar'))
    .sort();
  return jars.length > 0 ? path.join(cacheDir, jars[jars.length - 1]) : null;
}

function waitForPort(host, port, timeoutMs = 15000) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const sock = net.createConnection({ host, port });
      sock.once('connect', () => {
        sock.destroy();
        resolve();
      });
      sock.once('error', () => {
        sock.destroy();
        if (Date.now() - startedAt > timeoutMs) {
          reject(new Error(`Timed out waiting for Firestore emulator on ${host}:${port}`));
        } else {
          setTimeout(attempt, 250);
        }
      });
    };
    attempt();
  });
}

function buildLoopbackEnv() {
  const env = { ...process.env };
  for (const key of [
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'http_proxy',
    'https_proxy',
    'ALL_PROXY',
    'all_proxy',
    'grpc_proxy',
  ]) {
    delete env[key];
  }
  env.NO_PROXY = '127.0.0.1,localhost';
  env.no_proxy = '127.0.0.1,localhost';
  env.FIRESTORE_EMULATOR_HOST = `${HOST}:${PORT}`;
  return env;
}

const jarPath = findEmulatorJar();
if (!jarPath) {
  console.error(
    'Firestore emulator jar not found in ~/.cache/firebase/emulators. Run `firebase setup:emulators:firestore` first.',
  );
  process.exit(1);
}

const cleanEnv = buildLoopbackEnv();

const emu = spawn(
  'java',
  [
    '-jar',
    jarPath,
    `--host=${HOST}`,
    `--port=${PORT}`,
    '--rules=firestore.rules',
  ],
  { stdio: ['ignore', 'pipe', 'pipe'], env: cleanEnv },
);

let logs = '';
emu.stdout?.on('data', (chunk) => {
  logs += chunk.toString();
});
emu.stderr?.on('data', (chunk) => {
  logs += chunk.toString();
});

const exitPromise = new Promise((_, reject) => {
  emu.once('exit', (code) => {
    reject(new Error(`Firestore emulator exited early with code ${code ?? 'unknown'}`));
  });
});

try {
  await Promise.race([waitForPort(HOST, PORT), exitPromise]);
  const vitestEntry = path.resolve(process.cwd(), 'node_modules/vitest/vitest.mjs');
  const res = spawnSync(
    process.execPath,
    [vitestEntry, 'run', 'tests/rules/firestoreRules.spec.ts'],
    { stdio: 'inherit', env: cleanEnv },
  );
  process.exitCode = res.status ?? 1;
} catch (err) {
  console.error(err);
  if (logs) console.error(logs);
  process.exitCode = 1;
} finally {
  emu.kill('SIGTERM');
}
