import fs from 'node:fs';
import path from 'node:path';
import { extractJsonObject, fetchAgyModels, resolveEffectiveModelId, runAgyPrompt } from './agy-client.mjs';
import { atomicWriteJson, readConfig } from './config.mjs';
import {
  createHistorySnapshot,
  deleteMemoryFile,
  listMemoryFiles,
  rebuildMemoryIndex,
  upsertMemoryFile,
} from './memory-store.mjs';
import { getMemoryHome, MEMORY_INDEX_FILE } from './paths.mjs';
import { buildDreamPrompt, buildExtractionPrompt } from './prompts.mjs';
import { parseTranscriptTurns } from './transcript.mjs';

const LOCK_STALE_MS = 60 * 60 * 1000;
const MAX_EXTRACT_CHARS = 36_000;

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function acquireLock(lockPath) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  try {
    const stat = fs.statSync(lockPath);
    const content = fs.readFileSync(lockPath, 'utf8').trim();
    const pid = Number.parseInt(content, 10);
    if (Date.now() - stat.mtimeMs < LOCK_STALE_MS && isProcessAlive(pid)) {
      return false;
    }
  } catch {
    // No active lock.
  }
  fs.writeFileSync(lockPath, String(process.pid), 'utf8');
  return fs.readFileSync(lockPath, 'utf8').trim() === String(process.pid);
}

export function releaseLock(lockPath) {
  try {
    if (fs.existsSync(lockPath) && fs.readFileSync(lockPath, 'utf8').trim() === String(process.pid)) {
      fs.unlinkSync(lockPath);
    }
  } catch {
    // Ignore cleanup errors.
  }
}

function readJsonSafe(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function appendLog(stateDir, line) {
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.appendFileSync(path.join(stateDir, 'worker.log'), `[${new Date().toISOString()}] ${line}\n`, 'utf8');
  } catch {
    // Ignore log errors.
  }
}

function applyOperations(memoryDir, operations, sessionId = '') {
  let upserted = 0;
  let deleted = 0;
  if (!Array.isArray(operations)) return { upserted, deleted };

  for (const op of operations) {
    if (!op || typeof op !== 'object' || typeof op.filename !== 'string') continue;
    const filename = op.filename.trim();
    if (!filename || filename === MEMORY_INDEX_FILE) continue;
    try {
      if (op.action === 'delete') {
        deleteMemoryFile(memoryDir, filename);
        deleted++;
      } else if (op.action === 'upsert') {
        upsertMemoryFile(
          memoryDir,
          filename,
          {
            name: op.name || filename.replace(/\.md$/i, ''),
            description: op.description || '',
            type: op.type || 'project',
            originSessionId: sessionId || op.originSessionId || '',
            body: op.body || '',
          },
          { rebuildIndex: false }
        );
        upserted++;
      }
    } catch {
      // Skip invalid paths safely.
    }
  }

  if (upserted > 0 || deleted > 0) {
    rebuildMemoryIndex(memoryDir);
  }
  return { upserted, deleted };
}

function trimTurnsToBudget(turns, maxChars = MAX_EXTRACT_CHARS) {
  const kept = [];
  let total = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i];
    const len = t.content.length + 40;
    if (total + len > maxChars && kept.length > 0) break;
    kept.unshift(t);
    total += len;
  }
  return kept;
}

export async function runExtraction({ projectDir, projectName, workspacePath, sessionId, transcriptPath, memoryHome = getMemoryHome() }) {
  const memoryDir = path.join(projectDir, 'memory');
  const stateDir = path.join(projectDir, '.state');
  const lockPath = path.join(stateDir, 'extract.lock');

  if (!acquireLock(lockPath)) {
    return { status: 'locked' };
  }

  try {
    const config = readConfig(memoryHome);
    if (!config.enabled) return { status: 'disabled' };

    const watermarksPath = path.join(stateDir, 'watermarks.json');
    const watermarks = readJsonSafe(watermarksPath, {});
    const prevStep = typeof watermarks[sessionId] === 'number' ? watermarks[sessionId] : -1;

    const { turns, maxStepIndex } = parseTranscriptTurns(transcriptPath, prevStep);
    const hasUserTurn = turns.some((t) => t.role === 'user' && t.content.trim().length >= 4);
    if (!hasUserTurn) {
      if (maxStepIndex > prevStep) {
        watermarks[sessionId] = maxStepIndex;
        atomicWriteJson(watermarksPath, watermarks);
      }
      return { status: 'no-user-prose' };
    }

    const existingFiles = listMemoryFiles(memoryDir).filter((f) => !f.isIndex);
    const catalog = await fetchAgyModels({ memoryHome }).catch(() => ({ raw: [], families: [] }));
    const modelId = resolveEffectiveModelId(config.extractModelId, catalog);

    const prompt = buildExtractionPrompt({
      projectName,
      workspacePath,
      existingFiles,
      turns: trimTurnsToBudget(turns),
      sessionId,
      todayIso: new Date().toISOString().slice(0, 10),
    });

    const res = await runAgyPrompt({ prompt, modelId, timeoutMs: 90_000 });
    if (!res.ok) {
      appendLog(stateDir, `extract error (model=${modelId}): ${res.error}`);
      return { status: 'error', error: res.error };
    }

    const parsed = extractJsonObject(res.response);
    if (!parsed) {
      appendLog(stateDir, `extract unparseable response: ${res.response.slice(0, 200)}`);
      return { status: 'error', error: 'Invalid JSON response from extractor' };
    }

    let stats = { upserted: 0, deleted: 0 };
    if (!parsed.nothingToSave && Array.isArray(parsed.operations)) {
      stats = applyOperations(memoryDir, parsed.operations, sessionId);
    }

    watermarks[sessionId] = maxStepIndex;
    atomicWriteJson(watermarksPath, watermarks);
    appendLog(
      stateDir,
      `extract ok session=${sessionId} model=${modelId} upserted=${stats.upserted} deleted=${stats.deleted} summary=${parsed.summary || 'nothingToSave'}`
    );

    // Track distinct sessions for Auto-Dream gate
    const dreamStatePath = path.join(stateDir, 'dream-state.json');
    const dreamState = readJsonSafe(dreamStatePath, {
      lastDreamAtMs: 0,
      sessionsSinceDream: [],
      lastSummary: '',
      lastError: '',
    });
    const sessionsSet = new Set(Array.isArray(dreamState.sessionsSinceDream) ? dreamState.sessionsSinceDream : []);
    sessionsSet.add(sessionId);
    dreamState.sessionsSinceDream = [...sessionsSet];
    atomicWriteJson(dreamStatePath, dreamState);

    const hoursSince = (Date.now() - (dreamState.lastDreamAtMs || 0)) / 3_600_000;
    const due =
      dreamState.sessionsSinceDream.length >= config.dreamMinSessions &&
      (dreamState.lastDreamAtMs === 0 || hoursSince >= config.dreamIntervalHours);

    if (due) {
      await runDream({ projectDir, projectName, workspacePath, force: false, memoryHome });
    }

    return { status: 'ok', ...stats, summary: parsed.summary || '' };
  } finally {
    releaseLock(lockPath);
  }
}

export async function runDream({ projectDir, projectName, workspacePath, force = false, memoryHome = getMemoryHome() }) {
  const memoryDir = path.join(projectDir, 'memory');
  const stateDir = path.join(projectDir, '.state');
  const historyDir = path.join(projectDir, '.history');
  const lockPath = path.join(stateDir, 'dream.lock');

  if (!acquireLock(lockPath)) {
    return { status: 'locked' };
  }

  const dreamStatePath = path.join(stateDir, 'dream-state.json');
  const dreamState = readJsonSafe(dreamStatePath, {
    lastDreamAtMs: 0,
    sessionsSinceDream: [],
    lastSummary: '',
    lastError: '',
  });

  try {
    const config = readConfig(memoryHome);
    const files = listMemoryFiles(memoryDir).filter((f) => !f.isIndex);
    if (files.length === 0) {
      return { status: 'empty', summary: 'No memory files to consolidate.' };
    }

    if (!force) {
      const hoursSince = (Date.now() - (dreamState.lastDreamAtMs || 0)) / 3_600_000;
      const count = Array.isArray(dreamState.sessionsSinceDream) ? dreamState.sessionsSinceDream.length : 0;
      if (dreamState.lastDreamAtMs > 0 && hoursSince < config.dreamIntervalHours) {
        return { status: 'not-due', reason: 'interval' };
      }
      if (count < config.dreamMinSessions) {
        return { status: 'not-due', reason: 'sessions' };
      }
    }

    const memoryFilesWithContent = files.map((f) => ({
      filename: f.filename,
      updatedAt: f.updatedAt,
      content: fs.readFileSync(f.fullPath, 'utf8'),
    }));

    let agentsMdContent = '';
    if (workspacePath) {
      for (const candidate of ['AGENTS.md', 'GEMINI.md', 'CLAUDE.md']) {
        const p = path.join(workspacePath, candidate);
        if (fs.existsSync(p)) {
          try {
            agentsMdContent = fs.readFileSync(p, 'utf8');
            break;
          } catch {
            // Ignore read error.
          }
        }
      }
    }

    const catalog = await fetchAgyModels({ memoryHome }).catch(() => ({ raw: [], families: [] }));
    const configuredModel =
      config.dreamSeparateModel && config.dreamModelId ? config.dreamModelId : config.extractModelId;
    const modelId = resolveEffectiveModelId(configuredModel, catalog);

    const prompt = buildDreamPrompt({
      projectName,
      workspacePath,
      memoryFilesWithContent,
      agentsMdContent,
      todayIso: new Date().toISOString().slice(0, 10),
      recentSessionCount: Array.isArray(dreamState.sessionsSinceDream)
        ? dreamState.sessionsSinceDream.length
        : 0,
    });

    const res = await runAgyPrompt({ prompt, modelId, timeoutMs: 150_000 });
    if (!res.ok) {
      dreamState.lastError = res.error;
      atomicWriteJson(dreamStatePath, dreamState);
      appendLog(stateDir, `dream error (model=${modelId}): ${res.error}`);
      return { status: 'error', error: res.error };
    }

    const parsed = extractJsonObject(res.response);
    if (!parsed) {
      dreamState.lastError = 'Invalid JSON response from dream pass';
      atomicWriteJson(dreamStatePath, dreamState);
      appendLog(stateDir, `dream unparseable: ${res.response.slice(0, 200)}`);
      return { status: 'error', error: dreamState.lastError };
    }

    let snapshotId = null;
    let stats = { upserted: 0, deleted: 0 };
    if (!parsed.noChanges && Array.isArray(parsed.operations) && parsed.operations.length > 0) {
      snapshotId = createHistorySnapshot(memoryDir, historyDir, config.maxHistorySnapshots);
      stats = applyOperations(memoryDir, parsed.operations);
    } else {
      rebuildMemoryIndex(memoryDir);
    }

    dreamState.lastDreamAtMs = Date.now();
    dreamState.lastDreamAt = new Date(dreamState.lastDreamAtMs).toISOString();
    dreamState.sessionsSinceDream = [];
    dreamState.lastSummary = parsed.summary || 'Dream consolidation completed.';
    dreamState.lastError = '';
    dreamState.lastSnapshotId = snapshotId;
    dreamState.lastModelId = modelId;
    atomicWriteJson(dreamStatePath, dreamState);

    appendLog(
      stateDir,
      `dream ok model=${modelId} snapshot=${snapshotId || 'none'} upserted=${stats.upserted} deleted=${stats.deleted} summary=${dreamState.lastSummary}`
    );
    return { status: 'ok', snapshotId, ...stats, summary: dreamState.lastSummary, modelId };
  } finally {
    releaseLock(lockPath);
  }
}

// CLI execution entrypoint when spawned detached by hooks or sidecar
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const args = process.argv.slice(2);
  const getArg = (flag) => {
    const idx = args.indexOf(flag);
    return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : '';
  };
  const mode = getArg('--mode');
  const projectDir = getArg('--project-dir');
  const projectName = getArg('--project-name') || path.basename(projectDir);
  const workspacePath = getArg('--workspace') || '';
  const sessionId = getArg('--session') || '';
  const transcriptPath = getArg('--transcript') || '';
  const force = args.includes('--force');

  if (mode === 'extract' && projectDir && sessionId && transcriptPath) {
    runExtraction({ projectDir, projectName, workspacePath, sessionId, transcriptPath })
      .then((res) => {
        if (args.includes('--json')) console.log(JSON.stringify(res));
      })
      .catch(() => process.exit(1));
  } else if (mode === 'dream' && projectDir) {
    runDream({ projectDir, projectName, workspacePath, force })
      .then((res) => {
        if (args.includes('--json')) console.log(JSON.stringify(res));
      })
      .catch(() => process.exit(1));
  }
}
