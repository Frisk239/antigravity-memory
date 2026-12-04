import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteText } from './config.mjs';
import {
  MEMORY_INDEX_FILE,
  resolveContainedMemoryFile,
} from './paths.mjs';

export const MEMORY_TYPES = Object.freeze(['user', 'feedback', 'project', 'reference']);
export const MEMORY_INDEX_LINE_LIMIT = 200;
export const MEMORY_INDEX_CHAR_LIMIT = 25_000;
const OMITTED_LINE_PREVIEW_MAX_CHARS = 80;

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
const TOP_LEVEL_HTML_COMMENT_RE = /^[ \t]*<!--[\s\S]*?-->[ \t]*(?:\r?\n)?/gm;

/**
 * Parse YAML-like flat frontmatter used by ZCode / Antigravity Memory Entries.
 */
export function parseMemoryDocument(rawContent, fallbackFilename = '') {
  const text = String(rawContent || '');
  const match = FRONTMATTER_RE.exec(text);
  const meta = {
    name: fallbackFilename.replace(/\.md$/i, ''),
    description: '',
    type: 'project',
    originSessionId: '',
  };

  let body = text;
  if (match) {
    body = text.slice(match[0].length);
    for (const line of match[1].split(/\r?\n/)) {
      const colon = line.indexOf(':');
      if (colon <= 0) continue;
      const key = line.slice(0, colon).trim();
      let val = line.slice(colon + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (key === 'name' && val) meta.name = val;
      if (key === 'description') meta.description = val;
      if (key === 'type' && MEMORY_TYPES.includes(val)) meta.type = val;
      if (key === 'originSessionId') meta.originSessionId = val;
    }
  }

  return { meta, body: body.trim() };
}

/**
 * Serialize a Memory Entry with ZCode-compatible YAML frontmatter.
 */
export function serializeMemoryDocument({ name, description, type = 'project', originSessionId = '', body = '' }) {
  const safeType = MEMORY_TYPES.includes(type) ? type : 'project';
  const safeName = String(name || 'memory').replace(/[\r\n]+/g, ' ').trim();
  const safeDesc = String(description || '').replace(/[\r\n]+/g, ' ').trim();
  const lines = [
    '---',
    `name: ${yamlScalar(safeName)}`,
    `description: ${yamlScalar(safeDesc)}`,
    `type: ${safeType}`,
  ];
  if (originSessionId) {
    lines.push(`originSessionId: ${yamlScalar(originSessionId)}`);
  }
  lines.push('---', '', String(body || '').trim(), '');
  return lines.join('\n');
}

function yamlScalar(value) {
  const s = String(value || '');
  if (/[:#[\]{}&*!|>'"%@`\n]/.test(s) || /^\s|\s$/.test(s)) {
    return JSON.stringify(s);
  }
  return s;
}

/**
 * List all `.md` files inside a Project Memory Root (`MEMORY.md` pinned first).
 */
export function listMemoryFiles(memoryDir) {
  if (!fs.existsSync(memoryDir)) return [];
  const entries = [];
  for (const dirent of fs.readdirSync(memoryDir, { withFileTypes: true })) {
    if (!dirent.isFile() || !dirent.name.toLowerCase().endsWith('.md')) continue;
    const fullPath = path.join(memoryDir, dirent.name);
    let stat;
    try {
      stat = fs.statSync(fullPath);
    } catch {
      continue;
    }
    const isIndex = dirent.name === MEMORY_INDEX_FILE;
    let meta = { name: dirent.name.replace(/\.md$/i, ''), description: '', type: isIndex ? 'index' : 'project', originSessionId: '' };
    if (!isIndex) {
      try {
        const parsed = parseMemoryDocument(fs.readFileSync(fullPath, 'utf8'), dirent.name);
        meta = parsed.meta;
      } catch {
        // Keep defaults.
      }
    }
    entries.push({
      filename: dirent.name,
      isIndex,
      name: isIndex ? MEMORY_INDEX_FILE : meta.name,
      description: meta.description,
      type: isIndex ? 'index' : meta.type,
      originSessionId: meta.originSessionId || '',
      sizeBytes: stat.size,
      updatedAt: stat.mtime.toISOString(),
      updatedAtMs: stat.mtimeMs,
      fullPath,
    });
  }

  entries.sort((a, b) => {
    if (a.isIndex !== b.isIndex) return a.isIndex ? -1 : 1;
    return b.updatedAtMs - a.updatedAtMs || a.filename.localeCompare(b.filename);
  });
  return entries;
}

/**
 * Rebuild `MEMORY.md` deterministically from active Memory Entries inside `memoryDir`.
 * Enforces ZCode's 200-line and 25KB hard caps.
 */
export function rebuildMemoryIndex(memoryDir) {
  fs.mkdirSync(memoryDir, { recursive: true });
  const files = listMemoryFiles(memoryDir).filter((f) => !f.isIndex);
  const indexPath = path.join(memoryDir, MEMORY_INDEX_FILE);

  if (files.length === 0) {
    atomicWriteText(indexPath, '# MEMORY.md\n');
    return '';
  }

  const lines = ['# MEMORY.md', ''];
  for (const file of files) {
    const hook = (file.description || file.name).replace(/[\r\n]+/g, ' ').trim().slice(0, 180);
    const dateTag = file.updatedAt ? ` (${String(file.updatedAt).slice(0, 10)})` : '';
    const typeTag = file.type && file.type !== 'index' ? `[${file.type}] ` : '';
    lines.push(`- ${typeTag}[${file.name}](${file.filename})${dateTag} — ${hook}`);
  }

  const formatted = formatMemoryIndexForInjection(lines.join('\n'));
  atomicWriteText(indexPath, formatted + '\n');
  return formatted;
}

/**
 * Read and bound `MEMORY.md` for SessionStart / post-compact injection (≤200 lines & ≤25KB).
 */
export function readBoundedMemoryIndex(memoryDir) {
  const indexPath = path.join(memoryDir, MEMORY_INDEX_FILE);
  if (!fs.existsSync(indexPath)) return '';
  try {
    const raw = fs.readFileSync(indexPath, 'utf8');
    return formatMemoryIndexForInjection(raw);
  } catch {
    return '';
  }
}

function stripTopLevelHtmlComments(text) {
  if (!text.includes('<!--')) return text;
  // Preserve comments inside fenced code blocks (``` or ~~~)
  const parts = text.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/g);
  return parts
    .map((part, idx) => (idx % 2 === 1 ? part : part.replace(TOP_LEVEL_HTML_COMMENT_RE, '')))
    .join('');
}

function previewOmittedLine(line) {
  const s = String(line || '').trim();
  if (s.length <= OMITTED_LINE_PREVIEW_MAX_CHARS) return s;
  const prefix = s.slice(0, OMITTED_LINE_PREVIEW_MAX_CHARS - 1);
  const wordBoundary = prefix.search(/\s\S*$/);
  const words = wordBoundary < 0 ? '' : prefix.slice(0, wordBoundary).trimEnd();
  return `${words.length > OMITTED_LINE_PREVIEW_MAX_CHARS / 2 ? words : prefix.trimEnd()}…`;
}

export function formatMemoryIndexForInjection(content) {
  const stripped = stripTopLevelHtmlComments(String(content || '').replace(FRONTMATTER_RE, ''));
  const trimmed = stripped.trim();
  if (!trimmed || trimmed === '# MEMORY.md') return '';

  const lines = trimmed.split(/\r?\n/);
  const lineCount = lines.length;
  const charCount = trimmed.length;
  const lineTruncated = lineCount > MEMORY_INDEX_LINE_LIMIT;
  const charTruncated = charCount > MEMORY_INDEX_CHAR_LIMIT;
  if (!lineTruncated && !charTruncated) return trimmed;

  let truncated = lineTruncated ? lines.slice(0, MEMORY_INDEX_LINE_LIMIT).join('\n') : trimmed;
  if (truncated.length > MEMORY_INDEX_CHAR_LIMIT) {
    const cut = truncated.lastIndexOf('\n', MEMORY_INDEX_CHAR_LIMIT);
    truncated = truncated.slice(0, cut > 0 ? cut : MEMORY_INDEX_CHAR_LIMIT);
  }

  const retainedLines = trimmed[truncated.length] === '\n' || trimmed[truncated.length] === '\r'
    ? truncated.split(/\r?\n/).length
    : 0;
  const remainder = trimmed.slice(truncated.length).replace(/^\r?\n/, '');
  const omittedFirstLine = remainder.split(/\r?\n/, 1)[0] || '';
  const preview = previewOmittedLine(omittedFirstLine);
  const detail =
    retainedLines === 0
      ? `truncated after ${truncated.length} chars of line 1`
      : `${lineCount - retainedLines} of ${lineCount} lines were cut off, starting at line ${retainedLines + 1}${preview ? ` ("${preview}")` : ''}`;

  return `${truncated}\n\n> WARNING: MEMORY.md exceeded the 200-line / 25KB cap (${detail}). Run Dream consolidation to prune stale entries.`;
}

/**
 * Create or update a Memory Entry and automatically sync `MEMORY.md`.
 */
export function upsertMemoryFile(memoryDir, filename, rawOrStructured, options = {}) {
  const target = resolveContainedMemoryFile(memoryDir, filename);
  fs.mkdirSync(memoryDir, { recursive: true });
  const content =
    typeof rawOrStructured === 'string'
      ? rawOrStructured
      : serializeMemoryDocument(rawOrStructured);
  atomicWriteText(target, content.endsWith('\n') ? content : `${content}\n`);
  if (filename !== MEMORY_INDEX_FILE && options.rebuildIndex !== false) {
    rebuildMemoryIndex(memoryDir);
  }
  return target;
}

/**
 * Delete a Memory Entry (never deletes `MEMORY.md` directly via entry delete) and sync `MEMORY.md`.
 */
export function deleteMemoryFile(memoryDir, filename) {
  if (filename === MEMORY_INDEX_FILE) {
    throw new Error('Cannot delete MEMORY.md directly');
  }
  const target = resolveContainedMemoryFile(memoryDir, filename);
  if (fs.existsSync(target)) {
    fs.unlinkSync(target);
  }
  rebuildMemoryIndex(memoryDir);
}

/**
 * Snapshot all current `.md` files in `memoryDir` into `historyDir/<timestamp>/`
 * before a Dream Pass modifies or prunes files, retaining at most `maxSnapshots`.
 */
export function createHistorySnapshot(memoryDir, historyDir, maxSnapshots = 10) {
  if (!fs.existsSync(memoryDir)) return null;
  const mdFiles = fs
    .readdirSync(memoryDir, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md'))
    .map((d) => d.name);
  if (mdFiles.length === 0) return null;

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const snapDir = path.join(historyDir, stamp);
  fs.mkdirSync(snapDir, { recursive: true });
  for (const name of mdFiles) {
    fs.copyFileSync(path.join(memoryDir, name), path.join(snapDir, name));
  }

  // Prune old snapshots beyond maxSnapshots
  const allSnaps = fs
    .readdirSync(historyDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
    .reverse();
  for (const stale of allSnaps.slice(maxSnapshots)) {
    fs.rmSync(path.join(historyDir, stale), { recursive: true, force: true });
  }
  return stamp;
}

export function listHistorySnapshots(historyDir) {
  if (!fs.existsSync(historyDir)) return [];
  return fs
    .readdirSync(historyDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => {
      const snapDir = path.join(historyDir, d.name);
      const count = fs
        .readdirSync(snapDir, { withFileTypes: true })
        .filter((f) => f.isFile() && f.name.toLowerCase().endsWith('.md')).length;
      return { id: d.name, fileCount: count };
    })
    .sort((a, b) => b.id.localeCompare(a.id));
}

export function restoreHistorySnapshot(memoryDir, historyDir, snapshotId) {
  if (!snapshotId || snapshotId.includes('/') || snapshotId.includes('\\') || snapshotId.includes('..')) {
    throw new Error('Invalid snapshot id');
  }
  const snapDir = path.join(historyDir, snapshotId);
  if (!fs.existsSync(snapDir)) {
    throw new Error(`Snapshot not found: ${snapshotId}`);
  }
  // Take a safety snapshot of current state first
  createHistorySnapshot(memoryDir, historyDir);
  fs.mkdirSync(memoryDir, { recursive: true });
  for (const dirent of fs.readdirSync(memoryDir, { withFileTypes: true })) {
    if (dirent.isFile() && dirent.name.toLowerCase().endsWith('.md')) {
      fs.unlinkSync(path.join(memoryDir, dirent.name));
    }
  }
  for (const dirent of fs.readdirSync(snapDir, { withFileTypes: true })) {
    if (dirent.isFile() && dirent.name.toLowerCase().endsWith('.md')) {
      fs.copyFileSync(path.join(snapDir, dirent.name), path.join(memoryDir, dirent.name));
    }
  }
  return listMemoryFiles(memoryDir);
}
