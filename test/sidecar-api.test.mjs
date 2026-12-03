import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createMemoryApiServer } from '../sidecars/memory_ui/main.mjs';
import { registerProject } from '../src/config.mjs';
import { resolveProject } from '../src/paths.mjs';

test('Sidecar REST API enforces token auth and supports full ZCode-style CRUD + config + dream', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-mem-api-'));
  const home = path.join(tmp, 'home');
  const ws = path.join(tmp, 'xtc-strategic');
  fs.mkdirSync(ws, { recursive: true });
  const proj = resolveProject(ws, { memoryHome: home, skipGitAlign: true });
  registerProject(proj, home);

  const mockModels = {
    raw: [{ id: 'gemini-4-neon-low', label: 'Gemini 4 Neon (Low)', family: 'Gemini 4 Neon', effort: 'Low' }],
    families: [
      {
        family: 'Gemini 4 Neon',
        efforts: [{ effort: 'Low', id: 'gemini-4-neon-low', label: 'Gemini 4 Neon (Low)' }],
      },
    ],
  };

  let dreamCalled = 0;
  const { server, token } = createMemoryApiServer({
    memoryHome: home,
    fetchModels: async () => mockModels,
    runDream: async () => {
      dreamCalled++;
      return { status: 'ok', summary: 'Merged 2 duplicates' };
    },
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  const headers = { 'Content-Type': 'application/json', 'X-AgMem-Token': token };

  try {
    // Unauthenticated request rejected
    const unauth = await fetch(`${base}/api/state`);
    assert.equal(unauth.status, 403);

    // State returns project + dynamic models
    const stateRes = await fetch(`${base}/api/state`, { headers });
    assert.equal(stateRes.status, 200);
    const state = await stateRes.json();
    assert.equal(state.projects.length, 1);
    assert.equal(state.projects[0].name, 'xtc-strategic');
    assert.equal(state.projects[0].workspaceExists, true);
    assert.equal(state.activeExtractModelId, 'gemini-4-neon-low');

    // Update config (model + toggle)
    const cfgRes = await fetch(`${base}/api/config`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ extractModelId: 'gemini-4-neon-low', dreamMinSessions: 3 }),
    });
    const cfgData = await cfgRes.json();
    assert.equal(cfgData.config.dreamMinSessions, 3);

    // Create memory file
    const pid = encodeURIComponent(proj.id);
    const createRes = await fetch(`${base}/api/projects/${pid}/file`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Test Env 99',
        type: 'reference',
        description: 'XTC 99 test URL',
        body: 'URL: https://mp.cxtc.com:99',
      }),
    });
    const created = await createRes.json();
    assert.equal(created.ok, true);

    // List files shows MEMORY.md + newly created file
    const listRes = await fetch(`${base}/api/projects/${pid}/files`, { headers });
    const listed = await listRes.json();
    assert.equal(listed.files.length, 2);
    assert.equal(listed.files[0].filename, 'MEMORY.md');

    // Read & edit file
    const readRes = await fetch(`${base}/api/projects/${pid}/file?name=${encodeURIComponent(created.filename)}`, {
      headers,
    });
    const fileData = await readRes.json();
    assert.match(fileData.content, /mp\.cxtc\.com:99/);

    // Trigger Dream
    const dreamRes = await fetch(`${base}/api/projects/${pid}/dream`, { method: 'POST', headers });
    const dreamData = await dreamRes.json();
    assert.equal(dreamData.status, 'ok');
    assert.equal(dreamCalled, 1);

    // Fetch worker activity logs
    fs.mkdirSync(proj.stateDir, { recursive: true });
    fs.writeFileSync(
      path.join(proj.stateDir, 'worker.log'),
      '[2026-12-03T01:00:00Z] extract ok session=s1\n[2026-12-03T02:00:00Z] dream ok\n',
      'utf8'
    );
    const logsRes = await fetch(`${base}/api/projects/${pid}/logs?limit=10`, { headers });
    assert.equal(logsRes.status, 200);
    const logsData = await logsRes.json();
    assert.equal(logsData.lines.length, 2);
    assert.match(logsData.lines[0], /dream ok/);

    // Delete file
    const delRes = await fetch(`${base}/api/projects/${pid}/file?name=${encodeURIComponent(created.filename)}`, {
      method: 'DELETE',
      headers,
    });
    assert.equal(delRes.status, 200);

    // Delete project & its isolated directory
    const delProjRes = await fetch(`${base}/api/projects/${pid}?deleteFiles=1`, {
      method: 'DELETE',
      headers,
    });
    assert.equal(delProjRes.status, 200);
    const stateAfterDel = await (await fetch(`${base}/api/state`, { headers })).json();
    assert.equal(stateAfterDel.projects.length, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
