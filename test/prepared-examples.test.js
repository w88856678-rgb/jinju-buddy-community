import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDesk } from '../server/service.js';
import { loadPrepared } from '../server/prepared.js';
import { checkFile } from '../scripts/check-prepared.mjs';

const file = (name) => fileURLToPath(new URL('../examples/prepared/' + name + '.jsonl', import.meta.url));
async function sandbox(t) {
  const dir = await mkdtemp(join(tmpdir(), 'buddy-sample-'));
  t.after(async () => rm(dir, { recursive: true, force: true }));
  return dir;
}

for (const name of ['annual', 'panel', 'volunteer']) {
  test(name + ' · 逐条验证原话匹配、人工确认和观众端画面', async (t) => {
    assert.deepEqual(checkFile(file(name)), { count: 6, groups: 3, errors: [] });
    const preparedRows = loadPrepared(file(name));
    const desk = createDesk({ dir: await sandbox(t), preparedRows, adapter: {} });
    desk.server.listen(0, '127.0.0.1');
    await once(desk.server, 'listening');
    try {
      const root = 'http://127.0.0.1:' + desk.server.address().port + '/api/';
      async function api(route, data) {
        const response = await fetch(
          root + route,
          data
            ? {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data),
              }
            : {},
        );
        assert.ok(response.ok, route + ' HTTP ' + response.status);
        return response.json();
      }
      for (const row of preparedRows) {
        const before = await api('desk');
        const route = String(row.segment_order);
        if (before.prepared.route !== route) await api('route', { route, epoch: before.prepared.epoch });
        const initial = (await api('screen')).screen.version;
        await api('transcript', { speaker: row.speaker, text: row.source_context });
        const { prepared } = await api('desk');
        const state = prepared.states.find((s) => s.id === row.id);
        assert.equal(state?.status, 'ready', row.id);
        assert.equal((await api('screen')).screen.version, initial);
        await api('publish', {
          id: randomUUID(),
          kind: 'prepared',
          ref: { id: row.id, epoch: prepared.epoch, token: state.token },
        });
        const { screen } = await api('screen');
        assert.equal(screen.kind, 'quote');
        assert.equal(screen.text, row.lines.join('\n'));
      }
    } finally {
      await desk.close();
    }
  });
}
