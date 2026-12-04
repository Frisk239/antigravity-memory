import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  extractJsonObject,
  parseAgyModelsOutput,
  parseAgyStreamResult,
  resolveEffectiveModelId,
} from '../src/agy-client.mjs';
import { appendWorkerLog, listRegisteredProjects, registerProject, removeProject, saveConfig } from '../src/config.mjs';
import { handleHookEvent } from '../src/hook-entry.mjs';
import {
  createHistorySnapshot,
  deleteMemoryFile,
  formatMemoryIndexForInjection,
  listHistorySnapshots,
  listMemoryFiles,
  parseMemoryDocument,
  readBoundedMemoryIndex,
  restoreHistorySnapshot,
  upsertMemoryFile,
} from '../src/memory-store.mjs';
import {
  resolveContainedMemoryFile,
  resolveProject,
  UNASSIGNED_PROJECT_ID,
} from '../src/paths.mjs';
import { buildDreamPrompt, buildExtractionPrompt } from '../src/prompts.mjs';
import { latestCheckpointStep, parseTranscriptTurns, scanCheckpointDelta } from '../src/transcript.mjs';
import { acquireLock, releaseLock, runExtraction, shouldDeferExtraction } from '../src/worker.mjs';

function makeTmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ag-mem-test-'));
}

test('resolveProject isolates projects by Git root and routes empty workspace to _unassigned', () => {
  const tmp = makeTmp();
  try {
    const home = path.join(tmp, 'mem-home');
    const repoA = path.join(tmp, 'xtc-strategic');
    const subA = path.join(repoA, 'packages', 'web');
    const repoB = path.join(tmp, 'other-app');
    fs.mkdirSync(path.join(repoA, '.git'), { recursive: true });
    fs.mkdirSync(subA, { recursive: true });
    fs.mkdirSync(path.join(repoB, '.git'), { recursive: true });

    const pRoot = resolveProject(repoA, { memoryHome: home });
    const pSub = resolveProject(subA, { memoryHome: home });
    const pOther = resolveProject(repoB, { memoryHome: home });
    const pUnassigned = resolveProject('', { memoryHome: home });

    assert.equal(pRoot.id, pSub.id, 'subdirectory inside Git repo aligns to Git root');
    assert.notEqual(pRoot.id, pOther.id, 'different projects get distinct physical stores');
    assert.equal(pUnassigned.id, UNASSIGNED_PROJECT_ID);
    assert.equal(pUnassigned.unassigned, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('memory-store CRUD, MEMORY.md auto-sync, path containment, and snapshot restore', () => {
  const tmp = makeTmp();
  try {
    const proj = resolveProject(path.join(tmp, 'demo'), { memoryHome: path.join(tmp, 'home'), skipGitAlign: true });
    upsertMemoryFile(proj.memoryDir, 'test-policy.md', {
      name: '测试规范',
      description: '必须使用 AUTO_SMOKE_ 前缀并清理',
      type: 'feedback',
      body: '正文内容\n\n**Why:** 避免污染环境\n**How to apply:** 写入测试数据必加前缀',
    });

    const files = listMemoryFiles(proj.memoryDir);
    assert.equal(files.length, 2);
    assert.equal(files[0].filename, 'MEMORY.md');
    assert.equal(files[1].filename, 'test-policy.md');
    assert.equal(files[1].type, 'feedback');

    const indexText = readBoundedMemoryIndex(proj.memoryDir);
    assert.match(indexText, /- \[feedback\] \[测试规范\]\(test-policy\.md\) \(\d{4}-\d{2}-\d{2}\)/);

    const parsed = parseMemoryDocument(fs.readFileSync(files[1].fullPath, 'utf8'), 'test-policy.md');
    assert.equal(parsed.meta.name, '测试规范');
    assert.equal(parsed.meta.type, 'feedback');

    // Containment blocks traversal
    assert.throws(() => resolveContainedMemoryFile(proj.memoryDir, '../escape.md'));
    assert.throws(() => resolveContainedMemoryFile(proj.memoryDir, 'sub/nested.md'));
    assert.throws(() => resolveContainedMemoryFile(proj.memoryDir, 'note.txt'));

    // Snapshot & restore
    const snapId = createHistorySnapshot(proj.memoryDir, proj.historyDir, 5);
    assert.ok(snapId);
    assert.equal(listHistorySnapshots(proj.historyDir).length, 1);

    deleteMemoryFile(proj.memoryDir, 'test-policy.md');
    assert.equal(listMemoryFiles(proj.memoryDir).filter((f) => !f.isIndex).length, 0);

    restoreHistorySnapshot(proj.memoryDir, proj.historyDir, snapId);
    assert.equal(listMemoryFiles(proj.memoryDir).filter((f) => !f.isIndex).length, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('parseAgyModelsOutput groups families + efforts and resolveEffectiveModelId never hardcodes dead IDs', () => {
  const sample = [
    'Fetching available models...',
    'gemini-4-neon-high\tGemini 4 Neon (High)',
    'gemini-4-neon-low\tGemini 4 Neon (Low)',
    'gemini-4-carbon-medium\tGemini 4 Carbon (Medium)',
    'claude-sonnet-5-5-low\tClaude Sonnet 5.5 (Low)',
  ].join('\n');

  const catalog = parseAgyModelsOutput(sample);
  assert.equal(catalog.raw.length, 4);
  assert.equal(catalog.families.length, 3);
  const neon = catalog.families.find((f) => f.family === 'Gemini 4 Neon');
  assert.equal(neon.efforts.length, 2);

  assert.equal(resolveEffectiveModelId('', catalog), 'gemini-4-neon-low');
  assert.equal(resolveEffectiveModelId('removed-old-model', catalog), 'gemini-4-neon-low');
  assert.equal(resolveEffectiveModelId('claude-sonnet-5-5-low', catalog), 'claude-sonnet-5-5-low');

  const streamOut = [
    JSON.stringify({ event: 'init', conversation_id: 'c1' }),
    JSON.stringify({
      event: 'result',
      result: { status: 'SUCCESS', response: '```json\n{"nothingToSave": true}\n```' },
    }),
  ].join('\n');
  const res = parseAgyStreamResult(streamOut);
  assert.equal(res.ok, true);
  assert.deepEqual(extractJsonObject(res.response), { nothingToSave: true });
});

test('hooks strictly isolate projects, re-inject once after /compact checkpoint, and honor kill switch', () => {
  const tmp = makeTmp();
  try {
    const home = path.join(tmp, 'home');
    const wsA = path.join(tmp, 'project-a');
    const wsB = path.join(tmp, 'project-b');
    fs.mkdirSync(wsA, { recursive: true });
    fs.mkdirSync(wsB, { recursive: true });

    const projA = resolveProject(wsA, { memoryHome: home, skipGitAlign: true });
    const projB = resolveProject(wsB, { memoryHome: home, skipGitAlign: true });
    registerProject(projA, home);
    registerProject(projB, home);

    upsertMemoryFile(projA.memoryDir, 'secret-a.md', {
      name: 'Only In Project A',
      description: 'Project A fact',
      type: 'project',
      body: 'Details A',
    });

    // SessionStart in Project A sees Project A memory + ZCode active-recall rules
    const startA = handleHookEvent(
      { hookEventName: 'SessionStart', workspacePaths: [wsA], conversationId: 's1' },
      { memoryHome: home }
    );
    assert.ok(startA.injectSteps);
    assert.match(startA.injectSteps[0].systemMessage.systemMessage, /Only In Project A/);
    assert.match(startA.injectSteps[0].systemMessage.systemMessage, /Read before acting when relevant/);
    assert.match(startA.injectSteps[0].systemMessage.systemMessage, /Verify against current reality/);

    // SessionStart in Project B sees NOTHING from Project A
    const startB = handleHookEvent(
      { hookEventName: 'SessionStart', workspacePaths: [wsB], conversationId: 's2' },
      { memoryHome: home }
    );
    assert.deepEqual(startB, {});

    // PreInvocation without CHECKPOINT returns {} (zero cache impact)
    const log = path.join(tmp, 'transcript.jsonl');
    fs.writeFileSync(
      log,
      JSON.stringify({
        step_index: 0,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        content: '<USER_REQUEST>\nUse pnpm\n</USER_REQUEST>',
      }) + '\n',
      'utf8'
    );
    assert.equal(latestCheckpointStep(log), null);
    assert.equal(parseTranscriptTurns(log).turns.length, 1);

    const spawned = [];
    const preNoop = handleHookEvent(
      { hookEventName: 'PreInvocation', workspacePaths: [wsA], conversationId: 's1', transcriptPath: log },
      { memoryHome: home, spawnExtract: (...a) => spawned.push(a) }
    );
    assert.deepEqual(preNoop, {});
    assert.equal(spawned.length, 0);

    // Append SYSTEM CHECKPOINT -> PreInvocation re-injects once + triggers extract
    fs.appendFileSync(
      log,
      JSON.stringify({ step_index: 42, source: 'SYSTEM', type: 'CHECKPOINT', content: '# Resuming' }) + '\n',
      'utf8'
    );
    const preCompact = handleHookEvent(
      { hookEventName: 'PreInvocation', workspacePaths: [wsA], conversationId: 's1', transcriptPath: log },
      { memoryHome: home, spawnExtract: (...a) => spawned.push(a) }
    );
    assert.ok(preCompact.injectSteps);
    assert.equal(spawned.length, 1);

    // Next turn still at step 42 -> returns {} again
    const preAfter = handleHookEvent(
      { hookEventName: 'PreInvocation', workspacePaths: [wsA], conversationId: 's1', transcriptPath: log },
      { memoryHome: home, spawnExtract: (...a) => spawned.push(a) }
    );
    assert.deepEqual(preAfter, {});

    // Kill switch disables all hooks
    saveConfig({ enabled: false }, home);
    const disabledStart = handleHookEvent(
      { hookEventName: 'SessionStart', workspacePaths: [wsA], conversationId: 's3' },
      { memoryHome: home }
    );
    assert.deepEqual(disabledStart, {});
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('v1.1.0 upgrades: incremental checkpoint scan, directMemoryWrite guard, coalescing queue & Dream budget cap', async () => {
  const tmp = makeTmp();
  try {
    const home = path.join(tmp, 'home');
    const ws = path.join(tmp, 'repo-v11');
    fs.mkdirSync(ws, { recursive: true });
    const proj = resolveProject(ws, { memoryHome: home, skipGitAlign: true });
    registerProject(proj, home);

    // 1. Incremental scanCheckpointDelta advances byteOffset and only scans appended tail
    const log = path.join(tmp, 'inc.jsonl');
    fs.writeFileSync(
      log,
      JSON.stringify({ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'Hello world' }) + '\n',
      'utf8'
    );
    const s1 = scanCheckpointDelta(log, 0);
    assert.equal(s1.checkpointStep, null);
    assert.ok(s1.nextByteOffset > 0);

    fs.appendFileSync(
      log,
      JSON.stringify({ step_index: 15, source: 'SYSTEM', type: 'CHECKPOINT', content: '# Compact' }) + '\n',
      'utf8'
    );
    const s2 = scanCheckpointDelta(log, s1.nextByteOffset);
    assert.equal(s2.checkpointStep, 15);
    assert.ok(s2.nextByteOffset > s1.nextByteOffset);

    const s3 = scanCheckpointDelta(log, s2.nextByteOffset);
    assert.equal(s3.checkpointStep, null);
    assert.equal(s3.nextByteOffset, s2.nextByteOffset);

    // 2. Direct memory write skips redundant LLM extraction
    const directLog = path.join(tmp, 'direct.jsonl');
    fs.writeFileSync(
      directLog,
      [
        JSON.stringify({ step_index: 1, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'Save this note to memory' }),
        JSON.stringify({
          step_index: 2,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          content: 'Saved.',
          tool_calls: [{ name: 'write_file', args: { Path: path.join(proj.memoryDir, 'manual.md'), Content: 'hi' } }],
        }),
      ].join('\n') + '\n',
      'utf8'
    );
    let promptCalls = 0;
    const directRes = await runExtraction({
      projectDir: proj.projectDir,
      projectName: proj.name,
      workspacePath: ws,
      sessionId: 'sess-direct',
      transcriptPath: directLog,
      memoryHome: home,
      runPrompt: async () => {
        promptCalls++;
        return { ok: true, response: '{"nothingToSave":true}' };
      },
      fetchModels: async () => ({ raw: [{ id: 'gemini-4-neon-low', family: 'Gemini 4 Neon', effort: 'Low' }], families: [] }),
    });
    assert.equal(directRes.status, 'direct-memory-write');
    assert.equal(promptCalls, 0);

    // 3. Coalescing queue: if lock is busy, runExtraction writes extract.pending and returns coalesced
    const lockPath = path.join(proj.stateDir, 'extract.lock');
    const pendingPath = path.join(proj.stateDir, 'extract.pending');
    assert.equal(acquireLock(lockPath), true);
    const coalRes = await runExtraction({
      projectDir: proj.projectDir,
      projectName: proj.name,
      workspacePath: ws,
      sessionId: 'sess-coal',
      transcriptPath: log,
      force: true,
      memoryHome: home,
    });
    assert.equal(coalRes.status, 'coalesced');
    assert.equal(fs.existsSync(pendingPath), true);
    releaseLock(lockPath);

    // Next lock holder automatically drains extract.pending after its own pass
    const normalLog = path.join(tmp, 'normal.jsonl');
    fs.writeFileSync(
      normalLog,
      JSON.stringify({ step_index: 1, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'Remember we use pnpm' }) + '\n',
      'utf8'
    );
    const seenPrompts = [];
    const drainRes = await runExtraction({
      projectDir: proj.projectDir,
      projectName: proj.name,
      workspacePath: ws,
      sessionId: 'sess-main',
      transcriptPath: normalLog,
      memoryHome: home,
      runPrompt: async ({ prompt }) => {
        seenPrompts.push(prompt);
        return { ok: true, response: '{"nothingToSave":true,"summary":"none"}' };
      },
      fetchModels: async () => ({ raw: [{ id: 'gemini-4-neon-low', family: 'Gemini 4 Neon', effort: 'Low' }], families: [] }),
    });
    assert.equal(drainRes.status, 'ok');
    assert.equal(fs.existsSync(pendingPath), false, 'pending marker drained');
    assert.equal(seenPrompts.length, 2, 'ran both primary pass and coalesced pass');

    // 4. Dream prompt character budget caps huge memory sets cleanly
    const hugeFiles = Array.from({ length: 30 }, (_, i) => ({
      filename: `mem-${i}.md`,
      updatedAt: '2026-12-03T00:00:00Z',
      content: 'x'.repeat(10_000),
    }));
    const dreamPrompt = buildDreamPrompt({
      projectName: 'huge',
      workspacePath: ws,
      memoryFilesWithContent: hugeFiles,
      agentsMdContent: 'y'.repeat(15_000),
      todayIso: '2026-12-03',
      recentSessionCount: 5,
    });
    assert.ok(dreamPrompt.length < 95_000, `dreamPrompt stayed bounded (${dreamPrompt.length} chars)`);
    assert.match(dreamPrompt, /truncated at 6000 chars/);
    assert.match(dreamPrompt, /omitted to stay within Dream prompt budget/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('v1.2.0 upgrades: merge-safe extraction, smart batching gate, compact-reinject log, log rotation & stale project cleanup', async () => {
  const tmp = makeTmp();
  try {
    const home = path.join(tmp, 'home');
    const ws = path.join(tmp, 'repo-v12');
    fs.mkdirSync(ws, { recursive: true });
    const proj = resolveProject(ws, { memoryHome: home, skipGitAlign: true });
    registerProject(proj, home);

    // 1. Smart batching gate unit checks
    assert.equal(
      shouldDeferExtraction([{ role: 'user', content: '没有 .git 怎么办？', createdAt: new Date().toISOString() }]).defer,
      true
    );
    assert.equal(
      shouldDeferExtraction([{ role: 'user', content: '记住这个项目测试环境在 99 端口' }]).reason,
      'explicit-intent'
    );
    assert.equal(
      shouldDeferExtraction([
        { role: 'user', content: '第一句短问答' },
        { role: 'user', content: '第二句短问答' },
      ]).reason,
      'volume-met'
    );
    assert.equal(
      shouldDeferExtraction([{ role: 'user', content: '一条普通的短问答', createdAt: '2026-01-01T00:00:00Z' }], {
        nowMs: Date.parse('2026-01-01T00:10:00Z'),
      }).reason,
      'age-met'
    );
    assert.equal(
      shouldDeferExtraction([{ role: 'user', content: '一条普通的短问答' }], { force: true }).reason,
      'forced'
    );

    // 2. Deferred extraction leaves watermark untouched; next turn batches both + injects existing file body for merge safety
    upsertMemoryFile(proj.memoryDir, 'env-ref.md', {
      name: '测试环境',
      description: '99 测试环境与账号',
      type: 'reference',
      body: 'URL: https://mp.cxtc.com:99\nAccount: tester01',
    });

    const chatLog = path.join(tmp, 'chat.jsonl');
    fs.writeFileSync(
      chatLog,
      JSON.stringify({
        step_index: 1,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        created_at: new Date().toISOString(),
        content: '这个工具怎么用？',
      }) + '\n',
      'utf8'
    );
    let capturedPrompt = '';
    let calls = 0;
    const deferred = await runExtraction({
      projectDir: proj.projectDir,
      projectName: proj.name,
      workspacePath: ws,
      sessionId: 'sess-batch',
      transcriptPath: chatLog,
      memoryHome: home,
      runPrompt: async ({ prompt }) => {
        calls++;
        capturedPrompt = prompt;
        return { ok: true, response: '{"nothingToSave":true}' };
      },
      fetchModels: async () => ({ raw: [{ id: 'gemini-4-neon-low', family: 'Gemini 4 Neon', effort: 'Low' }], families: [] }),
    });
    assert.equal(deferred.status, 'deferred');
    assert.equal(calls, 0);

    // Second short turn flushes both turns together AND prompt contains existing file body
    fs.appendFileSync(
      chatLog,
      JSON.stringify({
        step_index: 2,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        created_at: new Date().toISOString(),
        content: '再补一句测试地址也加了 97 端口',
      }) + '\n',
      'utf8'
    );
    const flushed = await runExtraction({
      projectDir: proj.projectDir,
      projectName: proj.name,
      workspacePath: ws,
      sessionId: 'sess-batch',
      transcriptPath: chatLog,
      memoryHome: home,
      runPrompt: async ({ prompt }) => {
        calls++;
        capturedPrompt = prompt;
        return { ok: true, response: '{"nothingToSave":true}' };
      },
      fetchModels: async () => ({ raw: [{ id: 'gemini-4-neon-low', family: 'Gemini 4 Neon', effort: 'Low' }], families: [] }),
    });
    assert.equal(flushed.status, 'ok');
    assert.equal(calls, 1);
    assert.match(capturedPrompt, /这个工具怎么用/, 'deferred first turn was preserved and batched');
    assert.match(capturedPrompt, /Account: tester01/, 'existing memory body fed into prompt for merge safety');
    assert.match(capturedPrompt, /CRITICAL MERGE RULE/);

    // 3. PreInvocation compact-reinject writes worker.log entry & forces extraction
    fs.appendFileSync(
      chatLog,
      JSON.stringify({ step_index: 30, source: 'SYSTEM', type: 'CHECKPOINT', content: '# Compact' }) + '\n',
      'utf8'
    );
    let spawnedOpts = null;
    handleHookEvent(
      { hookEventName: 'PreInvocation', workspacePaths: [ws], conversationId: 'sess-batch', transcriptPath: chatLog },
      {
        memoryHome: home,
        spawnExtract: (_p, _s, _t, _h, opts) => {
          spawnedOpts = opts;
        },
      }
    );
    assert.equal(spawnedOpts?.force, true);
    const workerLogText = fs.readFileSync(path.join(proj.stateDir, 'worker.log'), 'utf8');
    assert.match(workerLogText, /compact-reinject session=sess-batch checkpointStep=30 injected=true/);

    // 4. Worker log auto-rotation trims >128KB down to 200 lines
    const bigLogDir = path.join(tmp, 'log-rot');
    fs.mkdirSync(bigLogDir, { recursive: true });
    const seedLines = Array.from({ length: 1500 }, (_, i) => `[2026-12-03T00:00:00Z] line-${i} ${'a'.repeat(100)}`).join('\n') + '\n';
    fs.writeFileSync(path.join(bigLogDir, 'worker.log'), seedLines, 'utf8');
    appendWorkerLog(bigLogDir, 'latest-entry');
    const rotated = fs.readFileSync(path.join(bigLogDir, 'worker.log'), 'utf8').trim().split(/\r?\n/);
    assert.equal(rotated.length, 200);
    assert.match(rotated[rotated.length - 1], /latest-entry/);

    // 5. Stale workspace detection & project removal
    fs.rmSync(ws, { recursive: true, force: true });
    const listed = listRegisteredProjects(home);
    assert.equal(listed[0].workspaceExists, false);
    removeProject(proj.id, { deleteFiles: true, memoryHome: home });
    assert.equal(listRegisteredProjects(home).length, 0);
    assert.equal(fs.existsSync(proj.projectDir), false);

    // 6. ZCode index-content HTML comment stripping & exact truncation preview
    const withComment = '<!-- internal comment -->\n# MEMORY.md\n\n- [project] [Keep](a.md) — ok\n```md\n<!-- keep inside code -->\n```';
    const cleanedIdx = formatMemoryIndexForInjection(withComment);
    assert.doesNotMatch(cleanedIdx, /internal comment/);
    assert.match(cleanedIdx, /keep inside code/);

    const hugeIdxLines = ['# MEMORY.md', ...Array.from({ length: 205 }, (_, i) => `- [project] [Item ${i + 1}](m${i + 1}.md) — detail ${i + 1}`)];
    const truncIdx = formatMemoryIndexForInjection(hugeIdxLines.join('\n'));
    assert.match(truncIdx, /6 of 206 lines were cut off, starting at line 201/);
    assert.match(truncIdx, /Item 200/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
