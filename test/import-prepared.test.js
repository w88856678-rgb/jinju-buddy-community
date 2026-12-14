import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { convert, importCsv } from '../scripts/import-prepared.mjs';
import { loadPrepared } from '../server/prepared.js';
const input = new URL('../examples/prepared/template.csv', import.meta.url);
const sample = readFileSync(input, 'utf8');
const [header, first, second] = sample.split('\n');

test('兼容 BOM、Windows 换行、带逗号的发言人和跨行原话', () => {
  const text = sample.replace('主持人', '"A, ""B"""').replace('今天我们先听一个故事。', '"今天,\n先听一个故事。"');
  const { data, count, groups } = convert('\ufeff' + text.replaceAll('\n', '\r\n'));
  const row = JSON.parse(data.split('\n')[0]);
  assert.equal(count, 3);
  assert.equal(groups, 2);
  assert.equal(row.speaker, 'A, "B"');
  assert.match(row.source_context, /今天,\r\n先听/);
});
test('行号对应 CSV 文件而非转换后的记录序号', () => {
  assert.throws(
    () => convert([header, first, '', second.replace('demo-2', 'demo-1')].join('\n')),
    /第 4 行.*第 2 行/,
  );
  assert.throws(() => convert(sample.replace('环节序号', '发言人')), /重复/);
  assert.throws(() => convert(sample.replace(',1,1,1,', ',1.3,1,1,')), /第 2 行/);
  assert.throws(() => convert(header + '\n'), /未找到/);
  assert.throws(
    () => convert(header + '\n"不可回显的内容'),
    (e) => !e.message.includes('不可回显') && /引号/.test(e.message),
  );
});
test('备稿可直接加载，失败不覆盖旧文件、不留临时备稿', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'csv-demo-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, 'cards.jsonl'),
    bad = join(dir, 'empty.csv');
  assert.deepEqual(importCsv(input, out), { count: 3, groups: 2 });
  assert.equal(loadPrepared(out)[2].segment, '讨论');
  const data = readFileSync(out, 'utf8');
  assert.throws(() => importCsv(input, out), /已存在/);
  writeFileSync(bad, header);
  assert.throws(() => importCsv(bad, out), /未找到/);
  assert.equal(readFileSync(out, 'utf8'), data);
  assert.equal(readdirSync(dir).length, 2);
});
