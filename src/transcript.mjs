import fs from 'node:fs';

const USER_REQUEST_RE = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/;
const METADATA_BLOCK_RE =
  /<(?:ADDITIONAL_METADATA|USER_SETTINGS_CHANGE|SYSTEM_MESSAGE)>[\s\S]*?<\/(?:ADDITIONAL_METADATA|USER_SETTINGS_CHANGE|SYSTEM_MESSAGE)>/g;

/**
 * Clean Antigravity's wrapper tags from explicit user input.
 */
export function cleanUserText(raw) {
  const text = String(raw || '');
  const match = USER_REQUEST_RE.exec(text);
  if (match) return match[1].trim();
  return text.replace(METADATA_BLOCK_RE, '').trim();
}

/**
 * Parse Antigravity `transcript.jsonl` into clean `{ stepIndex, role, content, createdAt }` turns.
 * Filters out tool outputs (`GENERIC`), system boilerplate, and model internal `thinking`.
 */
export function parseTranscriptTurns(transcriptPath, afterStepIndex = -1) {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) {
    return { turns: [], maxStepIndex: afterStepIndex };
  }
  const turns = [];
  let maxStepIndex = afterStepIndex;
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

    if (entry.type === 'USER_INPUT' && entry.source === 'USER_EXPLICIT' && typeof entry.content === 'string') {
      const cleaned = cleanUserText(entry.content);
      if (cleaned) {
        turns.push({
          stepIndex: step,
          role: 'user',
          content: cleaned,
          createdAt: typeof entry.created_at === 'string' ? entry.created_at : '',
        });
      }
    } else if (
      entry.type === 'PLANNER_RESPONSE' &&
      entry.source === 'MODEL' &&
      typeof entry.content === 'string'
    ) {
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
  }
  return { turns, maxStepIndex };
}

/**
 * Fast scan for the highest `step_index` of a `SYSTEM` `CHECKPOINT` (compaction) entry.
 */
export function latestCheckpointStep(transcriptPath) {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) return null;
  let content;
  try {
    content = fs.readFileSync(transcriptPath, 'utf8');
  } catch {
    return null;
  }
  if (!content.includes('"CHECKPOINT"')) return null;

  let latest = null;
  for (const rawLine of content.split(/\r?\n/)) {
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
  return latest;
}
