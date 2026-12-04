import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendWorkerLog, atomicWriteJson, readConfig, registerProject } from './config.mjs';
import { readBoundedMemoryIndex } from './memory-store.mjs';
import { extractWorkspaceFromEvent, getMemoryHome, resolveProject } from './paths.mjs';
import { scanCheckpointDelta } from './transcript.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_SCRIPT = path.join(__dirname, 'worker.mjs');

function readJsonSafe(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function buildInjectPayload(project, indexContent) {
  if (!indexContent) return {};
  const header = [
    `# Project Memory (${project.name})`,
    `Memory directory: \`${project.memoryDir}\``,
    '',
    'These are persistent project memories saved across sessions. Follow these rules:',
    '- **Read before acting when relevant**: This index only lists titles and one-line hooks. Whenever the current task matches a `[project]` / `[reference]` entry or touches an applicable `[feedback]` / `[user]` rule, call `read_file` on `<memoryDir>/<file.md>` to read the full details before acting. Skip unrelated entries.',
    '- **Verify against current reality**: Memories are point-in-time snapshots (dated in parentheses). Before relying on a remembered path, config, or behavior, verify it against the current workspace or environment.',
    '- **Direct remember/forget**: If the user explicitly asks to remember or forget something right now, you may edit/create the relevant `.md` file directly in `<memoryDir>` (background extraction skips duplicate work automatically).',
    '',
    indexContent,
  ].join('\n');

  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: header,
        },
      },
    ],
  };
}

function spawnDetachedExtract(project, sessionId, transcriptPath, memoryHome, options = {}) {
  if (!sessionId || !transcriptPath || !fs.existsSync(transcriptPath)) return false;
  try {
    const args = [
      WORKER_SCRIPT,
      '--mode',
      'extract',
      '--project-dir',
      project.projectDir,
      '--project-name',
      project.name,
      '--workspace',
      project.workspacePath || '',
      '--session',
      sessionId,
      '--transcript',
      transcriptPath,
    ];
    if (options.force) args.push('--force');
    const child = spawn(
      process.execPath,
      args,
      {
        detached: true,
        windowsHide: true,
        stdio: 'ignore',
        env: {
          ...process.env,
          ANTIGRAVITY_MEMORY_HOME: memoryHome,
          ANTIGRAVITY_MEMORY_WORKER: '1',
        },
      }
    );
    child.unref();
    return true;
  } catch {
    return false;
  }
}

/**
 * Pure hook handler (easily unit-testable without spawning processes).
 */
export function handleHookEvent(event, options = {}) {
  const memoryHome = options.memoryHome || getMemoryHome();
  const config = readConfig(memoryHome);
  if (!config.enabled) return {};

  const eventName = String(options.eventName || event?.hookEventName || '').trim();
  const workspacePath = extractWorkspaceFromEvent(event);
  const project = resolveProject(workspacePath, { memoryHome });
  const sessionId = String(event?.conversationId || '').trim();
  const transcriptPath = String(event?.transcriptPath || '').trim();
  const spawnFn = options.spawnExtract || spawnDetachedExtract;

  if (eventName === 'SessionStart') {
    if (fs.existsSync(project.memoryDir)) {
      registerProject(project, memoryHome);
    }
    const indexContent = readBoundedMemoryIndex(project.memoryDir);
    return buildInjectPayload(project, indexContent);
  }

  if (eventName === 'PreInvocation') {
    // Ultra-fast incremental path: only reads newly appended tail bytes (O(delta-bytes)).
    // 99.9% of turns have no new compaction checkpoint -> return {} immediately with zero cache impact.
    if (!sessionId || !transcriptPath) return {};

    const statePath = path.join(project.stateDir, 'compact-watermarks.json');
    const state = readJsonSafe(statePath, {});
    const prevRaw = state[sessionId];
    const prevByteOffset =
      prevRaw && typeof prevRaw === 'object' && typeof prevRaw.byteOffset === 'number'
        ? prevRaw.byteOffset
        : 0;
    const prevStep =
      typeof prevRaw === 'number'
        ? prevRaw
        : prevRaw && typeof prevRaw === 'object' && typeof prevRaw.lastCheckpointStep === 'number'
          ? prevRaw.lastCheckpointStep
          : -1;

    const { checkpointStep, nextByteOffset } = scanCheckpointDelta(transcriptPath, prevByteOffset);

    if (checkpointStep === null || checkpointStep <= prevStep) {
      if (nextByteOffset !== prevByteOffset) {
        state[sessionId] = { byteOffset: nextByteOffset, lastCheckpointStep: prevStep };
        atomicWriteJson(statePath, state);
      }
      return {};
    }

    state[sessionId] = { byteOffset: nextByteOffset, lastCheckpointStep: checkpointStep };
    atomicWriteJson(statePath, state);
    registerProject(project, memoryHome);
    spawnFn(project, sessionId, transcriptPath, memoryHome, { force: true });

    const indexContent = readBoundedMemoryIndex(project.memoryDir);
    appendWorkerLog(
      project.stateDir,
      `compact-reinject session=${sessionId} checkpointStep=${checkpointStep} injected=${Boolean(indexContent)}`
    );
    return buildInjectPayload(project, indexContent);
  }

  if (eventName === 'Stop') {
    if (!sessionId || !transcriptPath) return {};
    registerProject(project, memoryHome);
    spawnFn(project, sessionId, transcriptPath, memoryHome);
    return {};
  }

  return {};
}

async function readStdin(timeoutMs = 2000) {
  return new Promise((resolve) => {
    let data = '';
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(data);
    };
    const timer = setTimeout(finish, timeoutMs);
    timer.unref();
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
  });
}

// CLI execution entrypoint
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  if (process.env.ANTIGRAVITY_MEMORY_WORKER === '1') {
    process.stdout.write('{}\n');
    process.exit(0);
  }
  const args = process.argv.slice(2);
  const evIdx = args.indexOf('--event');
  const cliEvent = evIdx >= 0 && evIdx + 1 < args.length ? args[evIdx + 1] : '';

  readStdin()
    .then((raw) => {
      const event = raw.trim() ? JSON.parse(raw) : {};
      const output = handleHookEvent(event, { eventName: cliEvent });
      process.stdout.write(`${JSON.stringify(output)}\n`, () => process.exit(0));
    })
    .catch(() => {
      process.stdout.write('{}\n', () => process.exit(0));
    });
}
