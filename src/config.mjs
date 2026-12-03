import fs from 'node:fs';
import path from 'node:path';
import { getMemoryHome, resolveProject } from './paths.mjs';

export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  extractModelId: '',
  dreamSeparateModel: false,
  dreamModelId: '',
  dreamIntervalHours: 24,
  dreamMinSessions: 5,
  maxHistorySnapshots: 10,
});

export function getConfigPath(memoryHome = getMemoryHome()) {
  return path.join(memoryHome, 'config.json');
}

export function getRegistryPath(memoryHome = getMemoryHome()) {
  return path.join(memoryHome, 'registry.json');
}

export function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, filePath);
}

const WORKER_LOG_MAX_BYTES = 128 * 1024;
const WORKER_LOG_KEEP_LINES = 200;

/**
 * Append a timestamped line to `<stateDir>/worker.log` with automatic size rotation
 * (>128KB trims down to the latest 200 lines).
 */
export function appendWorkerLog(stateDir, line) {
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    const logPath = path.join(stateDir, 'worker.log');
    fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${line}\n`, 'utf8');
    const stat = fs.statSync(logPath);
    if (stat.size > WORKER_LOG_MAX_BYTES) {
      const lines = fs.readFileSync(logPath, 'utf8').split(/\r?\n/).filter(Boolean);
      const kept = lines.slice(-WORKER_LOG_KEEP_LINES).join('\n') + '\n';
      atomicWriteText(logPath, kept);
    }
  } catch {
    // Ignore log errors.
  }
}

export function atomicWriteText(filePath, text) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, filePath);
}

export function readConfig(memoryHome = getMemoryHome()) {
  const cfgPath = getConfigPath(memoryHome);
  try {
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (raw && typeof raw === 'object') {
      return {
        ...DEFAULT_CONFIG,
        ...raw,
        enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_CONFIG.enabled,
        extractModelId: typeof raw.extractModelId === 'string' ? raw.extractModelId.trim() : '',
        dreamSeparateModel: Boolean(raw.dreamSeparateModel),
        dreamModelId: typeof raw.dreamModelId === 'string' ? raw.dreamModelId.trim() : '',
        dreamIntervalHours:
          Number.isFinite(Number(raw.dreamIntervalHours)) && Number(raw.dreamIntervalHours) >= 1
            ? Number(raw.dreamIntervalHours)
            : DEFAULT_CONFIG.dreamIntervalHours,
        dreamMinSessions:
          Number.isFinite(Number(raw.dreamMinSessions)) && Number(raw.dreamMinSessions) >= 1
            ? Math.floor(Number(raw.dreamMinSessions))
            : DEFAULT_CONFIG.dreamMinSessions,
        maxHistorySnapshots:
          Number.isFinite(Number(raw.maxHistorySnapshots)) && Number(raw.maxHistorySnapshots) >= 1
            ? Math.floor(Number(raw.maxHistorySnapshots))
            : DEFAULT_CONFIG.maxHistorySnapshots,
      };
    }
  } catch {
    // Missing or invalid config -> return defaults.
  }
  return { ...DEFAULT_CONFIG };
}

export function saveConfig(patch, memoryHome = getMemoryHome()) {
  const current = readConfig(memoryHome);
  const next = { ...current, ...patch };
  atomicWriteJson(getConfigPath(memoryHome), next);
  return readConfig(memoryHome);
}

export function readRegistry(memoryHome = getMemoryHome()) {
  const regPath = getRegistryPath(memoryHome);
  try {
    const raw = JSON.parse(fs.readFileSync(regPath, 'utf8'));
    if (raw && typeof raw === 'object' && raw.projects && typeof raw.projects === 'object') {
      return raw;
    }
  } catch {
    // Missing registry.
  }
  return { projects: {} };
}

/**
 * Record or refresh a Project entry in `registry.json` so the Settings UI
 * always displays its friendly name and full local workspace path.
 */
export function registerProject(project, memoryHome = getMemoryHome()) {
  if (project.memoryDir) {
    fs.mkdirSync(project.memoryDir, { recursive: true });
  }
  const reg = readRegistry(memoryHome);
  const existing = reg.projects[project.id] || {};
  reg.projects[project.id] = {
    id: project.id,
    name: project.name,
    workspacePath: project.workspacePath || existing.workspacePath || '',
    unassigned: Boolean(project.unassigned),
    updatedAt: new Date().toISOString(),
  };
  atomicWriteJson(getRegistryPath(memoryHome), reg);
  return reg.projects[project.id];
}

/**
 * Discover all known projects (combining `registry.json` and any directories under `projects/`).
 */
export function listRegisteredProjects(memoryHome = getMemoryHome()) {
  const reg = readRegistry(memoryHome);
  const projectsRoot = path.join(memoryHome, 'projects');
  const byId = new Map();

  for (const [id, meta] of Object.entries(reg.projects)) {
    const projectDir = path.join(projectsRoot, id);
    if (!fs.existsSync(projectDir)) continue;
    const workspacePath = meta.workspacePath || '';
    const unassigned = Boolean(meta.unassigned || id === '_unassigned');
    byId.set(id, {
      id,
      name: meta.name || id,
      workspacePath,
      workspaceExists: unassigned ? true : Boolean(workspacePath && fs.existsSync(workspacePath)),
      unassigned,
      updatedAt: meta.updatedAt || '',
      projectDir,
      memoryDir: path.join(projectDir, 'memory'),
      stateDir: path.join(projectDir, '.state'),
      historyDir: path.join(projectDir, '.history'),
    });
  }

  if (fs.existsSync(projectsRoot)) {
    for (const dirent of fs.readdirSync(projectsRoot, { withFileTypes: true })) {
      if (!dirent.isDirectory()) continue;
      if (byId.has(dirent.name)) continue;
      const projectDir = path.join(projectsRoot, dirent.name);
      const unassigned = dirent.name === '_unassigned';
      byId.set(dirent.name, {
        id: dirent.name,
        name: unassigned ? '未归属项目' : dirent.name.replace(/-[0-9a-f]{16}$/, ''),
        workspacePath: '',
        workspaceExists: unassigned,
        unassigned,
        updatedAt: '',
        projectDir,
        memoryDir: path.join(projectDir, 'memory'),
        stateDir: path.join(projectDir, '.state'),
        historyDir: path.join(projectDir, '.history'),
      });
    }
  }

  return [...byId.values()].sort((a, b) => {
    if (a.unassigned !== b.unassigned) return a.unassigned ? 1 : -1;
    return (b.updatedAt || '').localeCompare(a.updatedAt || '') || a.name.localeCompare(b.name);
  });
}

/**
 * Resolve a project descriptor by ID from `registry.json` or disk.
 */
export function getProjectById(projectId, memoryHome = getMemoryHome()) {
  const all = listRegisteredProjects(memoryHome);
  const found = all.find((p) => p.id === projectId);
  if (found) return found;
  if (projectId === '_unassigned') return resolveProject('', { memoryHome });
  return null;
}

/**
 * Remove a project from `registry.json` and optionally delete its isolated memory directory.
 */
export function removeProject(projectId, { deleteFiles = false, memoryHome = getMemoryHome() } = {}) {
  const cleanId = String(projectId || '').trim();
  if (!cleanId || cleanId.includes('/') || cleanId.includes('\\') || cleanId.includes('..')) {
    throw new Error(`Invalid project id: ${projectId}`);
  }
  const reg = readRegistry(memoryHome);
  if (reg.projects && cleanId in reg.projects) {
    delete reg.projects[cleanId];
    atomicWriteJson(getRegistryPath(memoryHome), reg);
  }
  if (deleteFiles) {
    const projectsRoot = path.resolve(memoryHome, 'projects');
    const targetDir = path.resolve(projectsRoot, cleanId);
    if (path.dirname(targetDir) !== projectsRoot) {
      throw new Error(`Project path escapes root: ${cleanId}`);
    }
    if (fs.existsSync(targetDir)) {
      fs.rmSync(targetDir, { recursive: true, force: true });
    }
  }
  return { ok: true, id: cleanId, deletedFiles: Boolean(deleteFiles) };
}
