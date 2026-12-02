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
    byId.set(id, {
      id,
      name: meta.name || id,
      workspacePath: meta.workspacePath || '',
      unassigned: Boolean(meta.unassigned || id === '_unassigned'),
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
      byId.set(dirent.name, {
        id: dirent.name,
        name: dirent.name === '_unassigned' ? '未归属项目' : dirent.name.replace(/-[0-9a-f]{16}$/, ''),
        workspacePath: '',
        unassigned: dirent.name === '_unassigned',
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
