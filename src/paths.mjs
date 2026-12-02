import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const UNASSIGNED_PROJECT_ID = '_unassigned';
export const MEMORY_DIR_NAME = 'memory';
export const STATE_DIR_NAME = '.state';
export const HISTORY_DIR_NAME = '.history';
export const MEMORY_INDEX_FILE = 'MEMORY.md';

/**
 * Resolve the root directory where all per-project memory stores live.
 * Defaults to `~/.antigravity-memory` (overridable via `ANTIGRAVITY_MEMORY_HOME`).
 */
export function getMemoryHome(env = process.env) {
  const override = env.ANTIGRAVITY_MEMORY_HOME?.trim();
  if (override) return path.resolve(override);
  return path.join(os.homedir(), '.antigravity-memory');
}

/**
 * Walk upward from `dirPath` looking for a `.git` entry (directory or gitfile).
 * Returns the Git repository root if found, otherwise returns `dirPath`.
 */
export function alignToGitRoot(dirPath) {
  let current = path.resolve(dirPath);
  const root = path.parse(current).root;
  while (true) {
    try {
      if (fs.existsSync(path.join(current, '.git'))) {
        return current;
      }
    } catch {
      // Ignore permission errors while walking upward.
    }
    if (current === root) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return path.resolve(dirPath);
}

/**
 * Sanitize a directory basename into a filesystem-safe project slug.
 */
export function sanitizeProjectSlug(value) {
  const raw = String(value || '').trim();
  // Preserve CJK / Unicode letters & digits while collapsing unsafe path chars.
  const cleaned = raw
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned.length > 0 ? cleaned : 'project';
}

/**
 * Resolve the stable Project identity and physical directories for a workspace path.
 * Follows ADR-0001: normalized root path aligned to Git root; empty workspace -> `_unassigned`.
 */
export function resolveProject(workspacePath, options = {}) {
  const home = options.memoryHome || getMemoryHome();
  const projectsRoot = path.join(home, 'projects');
  const trimmed = typeof workspacePath === 'string' ? workspacePath.trim() : '';

  if (!trimmed) {
    const projectDir = path.join(projectsRoot, UNASSIGNED_PROJECT_ID);
    return {
      id: UNASSIGNED_PROJECT_ID,
      name: '未归属项目',
      workspacePath: '',
      projectDir,
      memoryDir: path.join(projectDir, MEMORY_DIR_NAME),
      stateDir: path.join(projectDir, STATE_DIR_NAME),
      historyDir: path.join(projectDir, HISTORY_DIR_NAME),
      indexPath: path.join(projectDir, MEMORY_DIR_NAME, MEMORY_INDEX_FILE),
      unassigned: true,
    };
  }

  const aligned = options.skipGitAlign ? path.resolve(trimmed) : alignToGitRoot(trimmed);
  const hashInput = process.platform === 'win32' ? aligned.toLowerCase() : aligned;
  const hash = createHash('sha256').update(hashInput).digest('hex').slice(0, 16);
  const displayName = path.basename(aligned) || aligned;
  const slug = sanitizeProjectSlug(displayName);
  const id = `${slug}-${hash}`;
  const projectDir = path.join(projectsRoot, id);

  return {
    id,
    name: displayName,
    workspacePath: aligned,
    projectDir,
    memoryDir: path.join(projectDir, MEMORY_DIR_NAME),
    stateDir: path.join(projectDir, STATE_DIR_NAME),
    historyDir: path.join(projectDir, HISTORY_DIR_NAME),
    indexPath: path.join(projectDir, MEMORY_DIR_NAME, MEMORY_INDEX_FILE),
    unassigned: false,
  };
}

/**
 * Resolve the primary workspace path from an Antigravity hook payload.
 */
export function extractWorkspaceFromEvent(event) {
  if (!event || typeof event !== 'object') return '';
  if (Array.isArray(event.workspacePaths) && event.workspacePaths.length > 0) {
    const first = event.workspacePaths.find((p) => typeof p === 'string' && p.trim().length > 0);
    if (first) return first.trim();
  }
  if (typeof event.cwd === 'string' && event.cwd.trim().length > 0) {
    return event.cwd.trim();
  }
  return '';
}

/**
 * Safely resolve a filename strictly contained inside `memoryDir`.
 * Rejects path traversal, nested subdirectories, and non-`.md` files.
 */
export function resolveContainedMemoryFile(memoryDir, filename) {
  if (typeof filename !== 'string' || !filename.trim()) {
    throw new Error('Filename must be a non-empty string');
  }
  const clean = filename.trim();
  if (clean.includes('/') || clean.includes('\\') || clean.includes('..')) {
    throw new Error(`Invalid memory filename (must be flat inside memory/): ${clean}`);
  }
  if (!clean.toLowerCase().endsWith('.md')) {
    throw new Error(`Memory file must end with .md: ${clean}`);
  }
  const resolvedRoot = path.resolve(memoryDir);
  const resolvedTarget = path.resolve(resolvedRoot, clean);
  if (path.dirname(resolvedTarget) !== resolvedRoot) {
    throw new Error(`Memory path escapes root: ${clean}`);
  }
  return resolvedTarget;
}
