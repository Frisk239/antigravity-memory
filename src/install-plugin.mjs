#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getMemoryHome } from './paths.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const PLUGIN_NAME = 'agent-memory';
const TARGET_DIR = path.join(os.homedir(), '.gemini', 'config', 'plugins', PLUGIN_NAME);

const COPY_ITEMS = [
  'package.json',
  'plugin.json',
  'hooks.json',
  'LICENSE',
  'assets',
  'src',
  'skills',
  'sidecars',
];

function copyRecursive(src, dst) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      copyRecursive(path.join(src, entry.name), path.join(dst, entry.name));
    }
  } else {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}

function runAgy(args) {
  try {
    const out = execFileSync('agy', args, { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: true, out: out.trim() };
  } catch (err) {
    return {
      ok: false,
      out: ((err.stdout || '') + '\n' + (err.stderr || err.message || '')).trim(),
    };
  }
}

function cleanDirBestEffort(dir, keepNames = new Set()) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (keepNames.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    try {
      fs.rmSync(full, { recursive: true, force: true });
    } catch {
      // On Windows, a running sidecar may hold a directory handle; overwrite in place instead.
    }
  }
}

function install() {
  fs.mkdirSync(TARGET_DIR, { recursive: true });
  cleanDirBestEffort(TARGET_DIR, new Set(COPY_ITEMS));
  for (const item of COPY_ITEMS) {
    const src = path.join(REPO_ROOT, item);
    if (fs.existsSync(src)) {
      copyRecursive(src, path.join(TARGET_DIR, item));
    }
  }

  fs.mkdirSync(path.join(getMemoryHome(), 'projects'), { recursive: true });

  const validate = runAgy(['plugin', 'validate', '--strict', TARGET_DIR]);
  const enable = runAgy(['plugin', 'enable', PLUGIN_NAME]);

  console.log(`Installed ${PLUGIN_NAME} -> ${TARGET_DIR}`);
  console.log(`Memory home      -> ${getMemoryHome()}`);
  console.log(`agy validate     -> ${validate.ok ? 'PASSED' : 'FAILED'}`);
  if (validate.out) console.log(validate.out);
  console.log(`agy enable       -> ${enable.ok ? 'ENABLED' : 'WARN'}`);
  if (!enable.ok) console.log(enable.out);
  if (!validate.ok) process.exit(1);
}

function status() {
  const installed = fs.existsSync(path.join(TARGET_DIR, 'plugin.json'));
  const hasHooks = fs.existsSync(path.join(TARGET_DIR, 'hooks.json'));
  const hasSidecar = fs.existsSync(path.join(TARGET_DIR, 'sidecars', 'memory_ui', 'sidecar.json'));
  const hasSkill = fs.existsSync(path.join(TARGET_DIR, 'skills', 'agent-memory', 'SKILL.md'));
  console.log(
    JSON.stringify(
      {
        installed,
        targetDir: TARGET_DIR,
        memoryHome: getMemoryHome(),
        hasHooks,
        hasSidecar,
        hasSkill,
      },
      null,
      2
    )
  );
}

function uninstall() {
  runAgy(['plugin', 'disable', PLUGIN_NAME]);
  if (fs.existsSync(TARGET_DIR)) {
    fs.rmSync(TARGET_DIR, { recursive: true, force: true });
  }
  console.log(`Uninstalled ${PLUGIN_NAME} from ${TARGET_DIR}`);
}

const args = process.argv.slice(2);
if (args.includes('--status')) {
  status();
} else if (args.includes('--uninstall')) {
  uninstall();
} else {
  install();
}
