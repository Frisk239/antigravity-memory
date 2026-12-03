import fs from 'node:fs';
import path from 'node:path';

const USER_REQUEST_RE = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/;
const METADATA_BLOCK_RE =
  /<(?:ADDITIONAL_METADATA|USER_SETTINGS_CHANGE|SYSTEM_MESSAGE)>[\s\S]*?<\/(?:ADDITIONAL_METADATA|USER_SETTINGS_CHANGE|SYSTEM_MESSAGE)>/g;

const DIRECT_WRITE_TOOLS = new Set([
  'write_file',
  'edit_file',
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
  'mcp_agy-fast_fast_apply_edits',
  'apply_edits',
]);

/**
 * Clean Antigravity's wrapper tags from explicit user input.
 */
export function cleanUserText(raw) {
  const text = String(raw || '');
  const match = USER_REQUEST_RE.exec(text);
  if (match) return match[1].trim();
  return text.replace(METADATA_BLOCK_RE, '').trim();
}

function normalizeForPrefix(p) {
  const resolved = path.resolve(String(p || '')).replace(/\\/g, '/');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function toolCallWritesMemoryDir(toolCall, normalizedMemoryDir) {
  if (!toolCall || typeof toolCall !== 'object' || !normalizedMemoryDir) return false;
  const name = String(toolCall.name || toolCall.tool_name || '').trim();
  if (!DIRECT_WRITE_TOOLS.has(name)) return false;
  const rawArgs = JSON.stringify(toolCall.args || toolCall.arguments || toolCall.input || '');
  const normArgs = rawArgs.replace(/\\\\/g, '/').replace(/\\/g, '/');
  const needle = process.platform === 'win32' ? normArgs.toLowerCase() : normArgs;
  return needle.includes(normalizedMemoryDir);
}

/**
 * Parse Antigravity `transcript.jsonl` into clean `{ stepIndex, role, content, createdAt }` turns.
 * Also detects whether the assistant directly wrote into `memoryDir` during the new turns
 * (ZCode `containsDirectMemoryWrite` guard against redundant re-extraction).
 */
export function parseTranscriptTurns(transcriptPath, afterStepIndex = -1, options = {}) {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) {
    return { turns: [], maxStepIndex: afterStepIndex, directMemoryWrite: false };
  }
  const normalizedMemoryDir = options.memoryDir ? normalizeForPrefix(options.memoryDir) : '';
  const turns = [];
  let maxStepIndex = afterStepIndex;
  let directMemoryWrite = false;
  const content = fs.readFileSync(transcriptPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;
    const step = typeof entry.step_index === 'number' ? entry.step_index : -1;
    if (step > maxStepIndex) maxStepIndex = step;
    if (step <= afterStepIndex) continue;

    if (entry.type === 'PLANNER_RESPONSE' && entry.source === 'MODEL') {
      if (normalizedMemoryDir && Array.isArray(entry.tool_calls)) {
        for (const tc of entry.tool_calls) {
          if (toolCallWritesMemoryDir(tc, normalizedMemoryDir)) {
            directMemoryWrite = true;
          }
        }
      }
      if (typeof entry.content === 'string') {
        const cleaned = entry.content.trim();
        if (cleaned) {
          turns.push({
            stepIndex: step,
            role: 'assistant',
            content: cleaned,
            createdAt: typeof entry.created_at === 'string' ? entry.created_at : '',
          });
        }
      }
    } else if (entry.type === 'USER_INPUT' && entry.source === 'USER_EXPLICIT' && typeof entry.content === 'string') {
      const cleaned = cleanUserText(entry.content);
      if (cleaned) {
        turns.push({
          stepIndex: step,
          role: 'user',
          content: cleaned,
          createdAt: typeof entry.created_at === 'string' ? entry.created_at : '',
        });
      }
    }
  }
  return { turns, maxStepIndex, directMemoryWrite };
}

/**
 * Incremental O(delta-bytes) scan for the highest `SYSTEM` `CHECKPOINT` step_index.
 * Reads only newly appended bytes after `fromByteOffset` so even 50MB logs stay <10ms.
 */
export function scanCheckpointDelta(transcriptPath, fromByteOffset = 0) {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) {
    return { checkpointStep: null, nextByteOffset: fromByteOffset };
  }
  let stat;
  try {
    stat = fs.statSync(transcriptPath);
  } catch {
    return { checkpointStep: null, nextByteOffset: fromByteOffset };
  }

  const fileSize = stat.size;
  const startOffset = fromByteOffset > 0 && fromByteOffset <= fileSize ? fromByteOffset : 0;
  if (startOffset === fileSize) {
    return { checkpointStep: null, nextByteOffset: fileSize };
  }

  const readLen = fileSize - startOffset;
  const buf = Buffer.allocUnsafe(readLen);
  let fd;
  try {
    fd = fs.openSync(transcriptPath, 'r');
    fs.readSync(fd, buf, 0, readLen, startOffset);
  } catch {
    return { checkpointStep: null, nextByteOffset: startOffset };
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close error.
      }
    }
  }

  // Only advance offset up to the last complete newline so partial lines aren't skipped.
  const lastNewline = buf.lastIndexOf(0x0a);
  const completeLen = lastNewline >= 0 ? lastNewline + 1 : readLen;
  const nextByteOffset = startOffset + completeLen;
  const chunk = buf.subarray(0, completeLen).toString('utf8');

  if (!chunk.includes('"CHECKPOINT"')) {
    return { checkpointStep: null, nextByteOffset };
  }

  let latest = null;
  for (const rawLine of chunk.split(/\r?\n/)) {
    if (!rawLine.includes('"CHECKPOINT"')) continue;
    let entry;
    try {
      entry = JSON.parse(rawLine);
    } catch {
      continue;
    }
    if (
      entry &&
      typeof entry === 'object' &&
      entry.type === 'CHECKPOINT' &&
      entry.source === 'SYSTEM' &&
      typeof entry.step_index === 'number'
    ) {
      if (latest === null || entry.step_index > latest) {
        latest = entry.step_index;
      }
    }
  }
  return { checkpointStep: latest, nextByteOffset };
}

/**
 * Full-file convenience helper (backwards-compatible with tests).
 */
export function latestCheckpointStep(transcriptPath) {
  return scanCheckpointDelta(transcriptPath, 0).checkpointStep;
}
