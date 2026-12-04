import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchAgyModels, resolveEffectiveModelId } from '../../src/agy-client.mjs';
import {
  getProjectById,
  listRegisteredProjects,
  readConfig,
  removeProject,
  saveConfig,
} from '../../src/config.mjs';
import {
  deleteMemoryFile,
  listHistorySnapshots,
  listMemoryFiles,
  parseMemoryDocument,
  restoreHistorySnapshot,
  upsertMemoryFile,
} from '../../src/memory-store.mjs';
import { getMemoryHome, MEMORY_INDEX_FILE, resolveContainedMemoryFile } from '../../src/paths.mjs';
import { runDream } from '../../src/worker.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INJECT_SCRIPT_PATH = path.join(__dirname, 'settings-inject.js');

function readRecentWorkerLogs(stateDir, limit = 20) {
  const logPath = path.join(stateDir, 'worker.log');
  if (!fs.existsSync(logPath)) return [];
  try {
    const raw = fs.readFileSync(logPath, 'utf8');
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const bounded = Math.max(1, Math.min(100, Number(limit) || 20));
    return lines.slice(-bounded).reverse();
  } catch {
    return [];
  }
}

function readJsonSafe(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function openFolderInOs(dirPath) {
  const resolved = path.resolve(dirPath);
  fs.mkdirSync(resolved, { recursive: true });
  if (process.platform === 'win32') {
    const explorer = path.join(process.env.WINDIR || 'C:\\Windows', 'explorer.exe');
    const child = spawn(explorer, [resolved], {
      detached: true,
      windowsHide: false,
      stdio: 'ignore',
    });
    child.unref();
    return resolved;
  }
  const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(cmd, [resolved], { detached: true, stdio: 'ignore' });
  child.unref();
  return resolved;
}

function readBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, X-AgMem-Token',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/**
 * Create the loopback-only Memory UI HTTP API server (testable directly in unit tests).
 */
export function createMemoryApiServer(options = {}) {
  const memoryHome = options.memoryHome || getMemoryHome();
  const token = options.token || randomBytes(24).toString('hex');
  const fetchModelsFn = options.fetchModels || ((opts) => fetchAgyModels({ memoryHome, ...opts }));
  const runDreamFn = options.runDream || ((opts) => runDream({ memoryHome, ...opts }));

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, X-AgMem-Token',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      });
      res.end();
      return;
    }

    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = url.pathname;

    if (pathname.startsWith('/api/')) {
      const provided = req.headers['x-agmem-token'] || url.searchParams.get('token') || '';
      if (provided !== token) {
        return sendJson(res, 403, { error: 'Forbidden: invalid token' });
      }
    }

    try {
      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, { ok: true, memoryHome });
      }

      if (req.method === 'GET' && pathname === '/api/state') {
        const config = readConfig(memoryHome);
        const projects = listRegisteredProjects(memoryHome).map((p) => {
          const files = listMemoryFiles(p.memoryDir);
          const dreamState = readJsonSafe(path.join(p.stateDir, 'dream-state.json'), {});
          const snapshots = listHistorySnapshots(p.historyDir);
          return {
            id: p.id,
            name: p.name,
            workspacePath: p.workspacePath,
            workspaceExists: p.workspaceExists,
            unassigned: p.unassigned,
            updatedAt: p.updatedAt,
            memoryDir: p.memoryDir,
            fileCount: files.length,
            entryCount: files.filter((f) => !f.isIndex).length,
            dreamState,
            snapshotCount: snapshots.length,
          };
        });
        const models = await fetchModelsFn({ forceRefresh: false }).catch(() => ({
          raw: [],
          families: [],
        }));
        const activeExtractModelId = resolveEffectiveModelId(config.extractModelId, models);
        const activeDreamModelId = resolveEffectiveModelId(
          config.dreamSeparateModel && config.dreamModelId ? config.dreamModelId : config.extractModelId,
          models
        );
        return sendJson(res, 200, {
          config,
          projects,
          models,
          activeExtractModelId,
          activeDreamModelId,
        });
      }

      if (req.method === 'POST' && pathname === '/api/config') {
        const body = await readBody(req);
        const allowed = {};
        for (const key of [
          'enabled',
          'extractModelId',
          'dreamSeparateModel',
          'dreamModelId',
          'dreamIntervalHours',
          'dreamMinSessions',
        ]) {
          if (key in body) allowed[key] = body[key];
        }
        const saved = saveConfig(allowed, memoryHome);
        return sendJson(res, 200, { ok: true, config: saved });
      }

      if (req.method === 'GET' && pathname === '/api/models') {
        const refresh = url.searchParams.get('refresh') === '1';
        const models = await fetchModelsFn({ forceRefresh: refresh });
        return sendJson(res, 200, models);
      }

      const projectFilesMatch = /^\/api\/projects\/([^/]+)\/files$/.exec(pathname);
      if (req.method === 'GET' && projectFilesMatch) {
        const projectId = decodeURIComponent(projectFilesMatch[1]);
        const project = getProjectById(projectId, memoryHome);
        if (!project) return sendJson(res, 404, { error: 'Project not found' });
        const files = listMemoryFiles(project.memoryDir).map(({ fullPath, ...rest }) => rest);
        const dreamState = readJsonSafe(path.join(project.stateDir, 'dream-state.json'), {});
        const snapshots = listHistorySnapshots(project.historyDir);
        return sendJson(res, 200, { project, files, dreamState, snapshots });
      }

      const projectFileMatch = /^\/api\/projects\/([^/]+)\/file$/.exec(pathname);
      if (projectFileMatch) {
        const projectId = decodeURIComponent(projectFileMatch[1]);
        const project = getProjectById(projectId, memoryHome);
        if (!project) return sendJson(res, 404, { error: 'Project not found' });

        if (req.method === 'GET') {
          const name = url.searchParams.get('name') || '';
          const target = resolveContainedMemoryFile(project.memoryDir, name);
          if (!fs.existsSync(target)) return sendJson(res, 404, { error: 'File not found' });
          const content = fs.readFileSync(target, 'utf8');
          const stat = fs.statSync(target);
          const parsed =
            name === MEMORY_INDEX_FILE
              ? { meta: { name, description: '', type: 'index' }, body: content }
              : parseMemoryDocument(content, name);
          return sendJson(res, 200, {
            filename: name,
            content,
            meta: parsed.meta,
            body: parsed.body,
            updatedAt: stat.mtime.toISOString(),
          });
        }

        if (req.method === 'PUT') {
          const body = await readBody(req);
          const name = String(body.filename || '').trim();
          const content = String(body.content ?? '');
          upsertMemoryFile(project.memoryDir, name, content);
          return sendJson(res, 200, { ok: true, filename: name });
        }

        if (req.method === 'POST') {
          const body = await readBody(req);
          const rawName = String(body.filename || body.name || 'note')
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9\u4e00-\u9fa5._-]+/g, '-')
            .replace(/^-+|-+$/g, '');
          const filename = rawName.endsWith('.md') ? rawName : `${rawName || 'note'}.md`;
          if (filename === MEMORY_INDEX_FILE) {
            return sendJson(res, 400, { error: 'Cannot create MEMORY.md as an entry' });
          }
          upsertMemoryFile(project.memoryDir, filename, {
            name: body.name || filename.replace(/\.md$/i, ''),
            description: body.description || '',
            type: body.type || 'project',
            body: body.body || '',
          });
          return sendJson(res, 200, { ok: true, filename });
        }

        if (req.method === 'DELETE') {
          const name = url.searchParams.get('name') || '';
          deleteMemoryFile(project.memoryDir, name);
          return sendJson(res, 200, { ok: true, filename: name });
        }
      }

      const openMatch = /^\/api\/projects\/([^/]+)\/open-folder$/.exec(pathname);
      if (req.method === 'POST' && openMatch) {
        const projectId = decodeURIComponent(openMatch[1]);
        const project = getProjectById(projectId, memoryHome);
        if (!project) return sendJson(res, 404, { error: 'Project not found' });
        openFolderInOs(project.memoryDir);
        return sendJson(res, 200, { ok: true, memoryDir: project.memoryDir });
      }

      const dreamMatch = /^\/api\/projects\/([^/]+)\/dream$/.exec(pathname);
      if (req.method === 'POST' && dreamMatch) {
        const projectId = decodeURIComponent(dreamMatch[1]);
        const project = getProjectById(projectId, memoryHome);
        if (!project) return sendJson(res, 404, { error: 'Project not found' });
        const result = await runDreamFn({
          projectDir: project.projectDir,
          projectName: project.name,
          workspacePath: project.workspacePath,
          force: true,
        });
        return sendJson(res, 200, result);
      }

      const restoreMatch = /^\/api\/projects\/([^/]+)\/restore$/.exec(pathname);
      if (req.method === 'POST' && restoreMatch) {
        const projectId = decodeURIComponent(restoreMatch[1]);
        const project = getProjectById(projectId, memoryHome);
        if (!project) return sendJson(res, 404, { error: 'Project not found' });
        const body = await readBody(req);
        restoreHistorySnapshot(project.memoryDir, project.historyDir, String(body.snapshotId || ''));
        return sendJson(res, 200, { ok: true });
      }

      const logsMatch = /^\/api\/projects\/([^/]+)\/logs$/.exec(pathname);
      if (req.method === 'GET' && logsMatch) {
        const projectId = decodeURIComponent(logsMatch[1]);
        const project = getProjectById(projectId, memoryHome);
        if (!project) return sendJson(res, 404, { error: 'Project not found' });
        const limit = Number.parseInt(url.searchParams.get('limit') || '20', 10);
        const lines = readRecentWorkerLogs(project.stateDir, limit);
        return sendJson(res, 200, { projectId: project.id, lines });
      }

      const projectRootMatch = /^\/api\/projects\/([^/]+)$/.exec(pathname);
      if (req.method === 'DELETE' && projectRootMatch) {
        const projectId = decodeURIComponent(projectRootMatch[1]);
        const deleteFiles = url.searchParams.get('deleteFiles') === '1';
        const result = removeProject(projectId, { deleteFiles, memoryHome });
        return sendJson(res, 200, result);
      }

      return sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      return sendJson(res, 500, { error: err?.message || String(err) });
    }
  });

  return { server, token };
}

function getAntigravityPortFiles() {
  const home = os.homedir();
  const candidates = [];
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    candidates.push(
      path.join(appData, 'Antigravity', 'DevToolsActivePort'),
      path.join(appData, 'Antigravity IDE', 'DevToolsActivePort')
    );
  } else if (process.platform === 'darwin') {
    candidates.push(
      path.join(home, 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort'),
      path.join(home, 'Library', 'Application Support', 'Antigravity IDE', 'DevToolsActivePort')
    );
  } else {
    const cfg = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
    candidates.push(
      path.join(cfg, 'Antigravity', 'DevToolsActivePort'),
      path.join(cfg, 'Antigravity IDE', 'DevToolsActivePort')
    );
  }
  return candidates;
}

function discoverCdpPorts() {
  const ports = new Set();
  for (const file of getAntigravityPortFiles()) {
    try {
      const firstLine = fs.readFileSync(file, 'utf8').split(/\r?\n/)[0]?.trim();
      const port = Number.parseInt(firstLine || '', 10);
      if (Number.isInteger(port) && port > 0 && port < 65536) {
        ports.add(port);
      }
    } catch {
      // Missing or unreadable.
    }
  }
  return [...ports];
}

async function fetchJsonHttp(url, timeoutMs = 2000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function evalOnCdpTarget(wsUrl, expression) {
  if (typeof WebSocket === 'undefined') return false;
  return new Promise((resolve) => {
    let done = false;
    const ws = new WebSocket(wsUrl);
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        // Ignore close error.
      }
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), 3000);
    ws.addEventListener('open', () => {
      ws.send(
        JSON.stringify({
          id: 1,
          method: 'Runtime.evaluate',
          params: { expression, awaitPromise: false, returnByValue: true },
        })
      );
    });
    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg.id === 1) finish(!msg.error);
      } catch {
        // Ignore unrelated frames.
      }
    });
    ws.addEventListener('error', () => finish(false));
    ws.addEventListener('close', () => finish(false));
  });
}

async function injectIntoAntigravityWindows(apiUrl, token) {
  const ports = discoverCdpPorts();
  if (ports.length === 0) return;
  let scriptBody;
  try {
    scriptBody = fs.readFileSync(INJECT_SCRIPT_PATH, 'utf8');
  } catch {
    return;
  }

  const scriptVersion = createHash('sha256').update(scriptBody).digest('hex').slice(0, 12);

  const bootstrap = `(() => {
    const targetApi = ${JSON.stringify(apiUrl)};
    const targetToken = ${JSON.stringify(token)};
    const targetVersion = ${JSON.stringify(scriptVersion)};
    if (
      window.__AG_MEM_MOUNTED__ &&
      window.__AG_MEM_VERSION__ === targetVersion &&
      window.__AG_MEM_API_URL__ === targetApi &&
      window.__AG_MEM_TOKEN__ === targetToken
    ) {
      return 'already-mounted';
    }
    window.__AG_MEM_API_URL__ = targetApi;
    window.__AG_MEM_TOKEN__ = targetToken;
    window.__AG_MEM_VERSION__ = targetVersion;
    ${scriptBody}
    return 'injected';
  })();`;

  for (const port of ports) {
    const targets = await fetchJsonHttp(`http://127.0.0.1:${port}/json/list`);
    if (!Array.isArray(targets)) continue;
    for (const target of targets) {
      if (target?.type !== 'page' || !target.webSocketDebuggerUrl) continue;
      if (typeof target.url === 'string' && target.url.startsWith('devtools://')) continue;
      await evalOnCdpTarget(target.webSocketDebuggerUrl, bootstrap);
    }
  }
}

async function startSidecar() {
  const memoryHome = getMemoryHome();
  const { server, token } = createMemoryApiServer({ memoryHome });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const apiUrl = `http://127.0.0.1:${port}`;

  const tick = () => {
    injectIntoAntigravityWindows(apiUrl, token).catch(() => {});
  };
  tick();
  const interval = setInterval(tick, 5000);
  interval.unref();

  const shutdown = () => {
    clearInterval(interval);
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  void startSidecar();
}
