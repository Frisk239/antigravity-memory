import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';
import { atomicWriteJson } from './config.mjs';
import { getMemoryHome } from './paths.mjs';

const execFileAsync = promisify(execFile);
const MODELS_CACHE_TTL_MS = 12 * 60 * 60 * 1000;

/**
 * Parse `agy models` stdout into flat items and grouped `{ family, efforts[] }` for linked dropdowns.
 * Example line: `gemini-4-neon-low\tGemini 4 Neon (Low)`
 */
export function parseAgyModelsOutput(stdout) {
  const raw = [];
  const familyMap = new Map();

  for (const line of String(stdout || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('Fetching')) continue;
    const parts = trimmed.split(/\t+/);
    const id = parts[0]?.trim();
    const label = (parts[1] || parts[0] || '').trim();
    if (!id || /\s/.test(id)) continue;

    // Parse "Gemini 4 Neon (Low)" -> family: "Gemini 4 Neon", effort: "Low"
    const parenMatch = /^(.*?)\s*\(([^()]+)\)\s*$/.exec(label);
    const family = parenMatch ? parenMatch[1].trim() : label;
    const effort = parenMatch ? parenMatch[2].trim() : 'Default';

    const item = { id, label, family, effort };
    raw.push(item);

    if (!familyMap.has(family)) {
      familyMap.set(family, { family, efforts: [] });
    }
    familyMap.get(family).efforts.push({ effort, id, label });
  }

  return {
    raw,
    families: [...familyMap.values()],
  };
}

/**
 * Resolve a model ID dynamically from the discovered catalog (never returns a dead hardcoded ID).
 */
export function resolveEffectiveModelId(configuredModelId, catalog) {
  const raw = Array.isArray(catalog?.raw) ? catalog.raw : [];
  if (configuredModelId && raw.some((m) => m.id === configuredModelId)) {
    return configuredModelId;
  }
  if (raw.length === 0) {
    return configuredModelId || '';
  }
  // Smart initial fallback when user hasn't picked a model yet: prefer Neon Low / Neon / first available.
  const neonLow = raw.find((m) => /neon/i.test(m.id) && /low/i.test(m.effort || m.id));
  if (neonLow) return neonLow.id;
  const neon = raw.find((m) => /neon/i.test(m.id));
  if (neon) return neon.id;
  return raw[0].id;
}

function probeLocalPort(port, timeoutMs = 200) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

/**
 * Build child process env with worker anti-recursion flag and automatic local proxy fallback.
 */
export async function buildAgyEnv(baseEnv = process.env) {
  const env = {
    ...baseEnv,
    ANTIGRAVITY_MEMORY_WORKER: '1',
    NO_PROXY: baseEnv.NO_PROXY || 'localhost,127.0.0.1,::1',
  };
  if (!env.HTTP_PROXY && !env.HTTPS_PROXY && !env.http_proxy && !env.https_proxy) {
    for (const port of [7899, 7890]) {
      if (await probeLocalPort(port)) {
        const proxy = `http://127.0.0.1:${port}`;
        env.HTTP_PROXY = proxy;
        env.HTTPS_PROXY = proxy;
        break;
      }
    }
  }
  return env;
}

/**
 * Fetch available models from `agy models` with a 12-hour disk cache.
 */
export async function fetchAgyModels(options = {}) {
  const memoryHome = options.memoryHome || getMemoryHome();
  const cachePath = path.join(memoryHome, '.models-cache.json');

  if (!options.forceRefresh && fs.existsSync(cachePath)) {
    try {
      const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      if (
        cached &&
        typeof cached.fetchedAt === 'number' &&
        Date.now() - cached.fetchedAt < MODELS_CACHE_TTL_MS &&
        Array.isArray(cached.raw) &&
        cached.raw.length > 0
      ) {
        return { raw: cached.raw, families: cached.families || [], fetchedAt: cached.fetchedAt, fromCache: true };
      }
    } catch {
      // Fall through to live fetch.
    }
  }

  const env = await buildAgyEnv(options.env || process.env);
  const { stdout } = await execFileAsync('agy', ['models'], {
    env,
    timeout: 20_000,
    windowsHide: true,
    maxBuffer: 2 * 1024 * 1024,
  });
  const parsed = parseAgyModelsOutput(stdout);
  const payload = {
    ...parsed,
    fetchedAt: Date.now(),
  };
  if (parsed.raw.length > 0) {
    try {
      atomicWriteJson(cachePath, payload);
    } catch {
      // Non-fatal cache write error.
    }
  }
  return { ...payload, fromCache: false };
}

/**
 * Extract the final response text from `agy --output-format stream-json` NDJSON output.
 */
export function parseAgyStreamResult(stdout) {
  const lines = String(stdout || '').split(/\r?\n/).reverse();
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed.startsWith('{')) continue;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (parsed && parsed.event === 'result' && parsed.result && typeof parsed.result === 'object') {
      return {
        ok: parsed.result.status === 'SUCCESS',
        response: typeof parsed.result.response === 'string' ? parsed.result.response.trim() : '',
        error: typeof parsed.result.error === 'string' ? parsed.result.error : '',
        usage: parsed.result.usage || null,
      };
    }
    if (parsed && typeof parsed.response === 'string') {
      return {
        ok: parsed.status !== 'ERROR',
        response: parsed.response.trim(),
        error: typeof parsed.error === 'string' ? parsed.error : '',
        usage: parsed.usage || null,
      };
    }
  }
  return { ok: false, response: '', error: 'No result event returned by agy', usage: null };
}

/**
 * Run a single headless turn via `agy --input-format stream-json --output-format stream-json`.
 * Uses stdin so prompts of any length never hit Windows' 32KB CreateProcess argv limit.
 */
export async function runAgyPrompt({ prompt, modelId = '', timeoutMs = 120_000, cwd = undefined, env: baseEnv = process.env }) {
  const env = await buildAgyEnv(baseEnv);
  const timeoutSec = Math.max(15, Math.ceil(timeoutMs / 1000));
  const args = [
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--disable-slash-commands',
    '--print-timeout',
    `${timeoutSec}s`,
  ];
  if (modelId) {
    args.push('--model', modelId);
  }
  args.push('--print=');

  const ndjsonLine = `${JSON.stringify({
    event: 'user',
    message: { role: 'user', content: String(prompt || '') },
  })}\n`;

  return new Promise((resolve) => {
    const child = spawn('agy', args, {
      cwd,
      env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      resolve({ ok: false, response: '', error: `agy timed out after ${timeoutSec}s`, usage: null });
    }, timeoutMs + 5_000);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, response: '', error: err.message, usage: null });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const result = parseAgyStreamResult(stdout);
      if (result.ok) {
        resolve(result);
        return;
      }
      resolve({
        ok: false,
        response: result.response,
        error: result.error || stderr.trim() || `agy exited with code ${code}`,
        usage: result.usage,
      });
    });

    child.stdin.write(ndjsonLine, 'utf8');
    child.stdin.end();
  });
}

/**
 * Parse a JSON object out of a model response (tolerating optional ```json fences).
 */
export function extractJsonObject(text) {
  const trimmed = String(text || '').trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    // Fallback: locate outermost braces
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(candidate.slice(start, end + 1));
        if (parsed && typeof parsed === 'object') return parsed;
      } catch {
        // Invalid JSON
      }
    }
  }
  return null;
}
