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
import { registerProject, saveConfig } from '../src/config.mjs';
import { handleHookEvent } from '../src/hook-entry.mjs';
import {
  createHistorySnapshot,
  deleteMemoryFile,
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
import { latestCheckpointStep, parseTranscriptTurns } from '../src/transcript.mjs';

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
    assert.match(indexText, /\[测试规范\]\(test-policy\.md\)/);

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

    // SessionStart in Project A sees Project A memory
    const startA = handleHookEvent(
      { hookEventName: 'SessionStart', workspacePaths: [wsA], conversationId: 's1' },
      { memoryHome: home }
    );
    assert.ok(startA.injectSteps);
    assert.match(startA.injectSteps[0].systemMessage.systemMessage, /Only In Project A/);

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
