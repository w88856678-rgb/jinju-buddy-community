import { spawnSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPrepared } from '../server/prepared.js';
import { checkFile } from '../scripts/check-prepared.mjs';

const file = (name) => fileURLToPath(new URL('../examples/prepared/' + name + '.jsonl', import.meta.url));
async function sandbox(t) {
  const dir = await mkdtemp(join(tmpdir(), 'buddy-sample-'));
  t.after(async () => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('自检同时报告多处错误，并保留原行号，不回显逐字稿', async (t) => {
  const dir = await sandbox(t);
  const path = join(dir, 'draft.jsonl');
  const row = { ...loadPrepared(file('annual'))[0], source_context: '不应在终端显示的逐字稿' };
  await writeFile(path, ['', '[', JSON.stringify(row), JSON.stringify(row), '{}'].join('\n'));
  const result = checkFile(path).errors.join('\n');
  for (const line of [2, 3, 4, 5]) assert.match(result, new RegExp('第 ' + line + ' 行'));
  assert.ok(result.includes('id 与第 3 行重复'));
  assert.ok(result.includes('备稿缺少有效原话'));
  assert.ok(!result.includes(row.source_context));
});
test('自检支持带 BOM 的文件和 Windows 换行，拦截空文件、过长文字及环节冲突', async (t) => {
  const path = join(await sandbox(t), 'draft.jsonl');
  const [a, b] = loadPrepared(file('annual'));
  await writeFile(path, '\uFEFF' + [a, b].map((r) => JSON.stringify(r)).join('\r\n') + '\r\n');
  assert.deepEqual(checkFile(path), { count: 2, groups: 1, errors: [] });
  assert.equal(loadPrepared(path).length, 2);
  await writeFile(path, '  \n');
  assert.equal(checkFile(path).errors.length, 1);
  await writeFile(
    path,
    [a, { ...b, segment: '另一个环节', lines: ['长'.repeat(200)] }].map((r) => JSON.stringify(r)).join('\n'),
  );
  const errors = checkFile(path).errors.join('\n');
  assert.ok(errors.includes('环节名称'));
  assert.ok(errors.includes('LED'));
});

test('自检拒绝损坏的编码，避免原话出现替换字符', async (t) => {
  const path = join(await sandbox(t), 'invalid.jsonl');
  await writeFile(path, Buffer.from([0xff, 0xff]));
  assert.match(checkFile(path).errors[0], /UTF-8/);
});

test('命令行批量检查会报告文件和行号，失败时返回非零状态', async (t) => {
  const script = fileURLToPath(new URL('../scripts/check-prepared.mjs', import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
  const dir = await sandbox(t);
  const path = join(dir, 'invalid.jsonl');
  const [a] = loadPrepared(file('annual'));
  await writeFile(path, [JSON.stringify(a), '  ', JSON.stringify({ ...a, id: 'b', order: 2 })].join('\n'));
  assert.equal(run().status, 2);
  assert.equal(run(file('annual')).status, 0);
  const result = run(path, file('panel'));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /invalid\.jsonl/);
  assert.match(result.stderr, /第 2 行/);
  assert.ok(!result.stderr.includes(a.source_context));
  assert.match(result.stdout, /6 条备稿/);
});

test('服务与预检一致，拒绝空文件、损坏编码和整批中的冲突记录', async t => {
  const path = join(await sandbox(t), 'example.jsonl');
  const [one, two] = loadPrepared(file('annual'));
  assert.deepEqual(loadPrepared(), []);
  await writeFile(path, '  \r\n');
  assert.throws(() => loadPrepared(path), /未找到备稿/);
  await writeFile(path, Buffer.from([0xff]));
  assert.throws(() => loadPrepared(path), /UTF-8/);
  const conflict = { ...two, id: ' ' + one.id + ' ' };
  await writeFile(path, '\ufeff\n' + [one, conflict].map(r => JSON.stringify(r)).join('\r\n'));
  const report = checkFile(path);
  assert.match(report.errors[0], /第 3 行.*第 2 行/);
  assert.throws(() => loadPrepared(path), err => err.message === report.errors.join('\n'));
  await writeFile(path, '\ufeff' + [one, two].map(r => JSON.stringify(r)).join('\r\n'));
  assert.deepEqual(loadPrepared(path), [one, two]);
});

test('启动时只打印错误位置，不回显损坏的备稿、文件名或堆栈', async t => {
  const dir = await sandbox(t);
  const path = join(dir, 'draft-not-for-display.jsonl');
  const main = fileURLToPath(new URL('../server/main.js', import.meta.url));
  await writeFile(path, '\nSYNTHETIC-PHRASE-DO-NOT-PRINT');
  const result = spawnSync(process.execPath, [main], {
    cwd: dir, timeout: 5000, encoding: 'utf8',
    env: { PORT: '0', BUDDY_PREPARED_FILE: path, BUDDY_DATA_DIR: join(dir, 'live') },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /第 2 行/);
  assert.doesNotMatch(result.stderr, /SYNTHETIC|draft-not-for-display|SyntaxError|main\.js/);
  assert.equal(result.stdout, '');
});
