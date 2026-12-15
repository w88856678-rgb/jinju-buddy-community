import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'csv-parse/sync';
import { parse as browserParse } from 'csv-parse/browser/esm/sync';
import { checkText } from '../scripts/check-prepared.mjs';
import { convert } from '../scripts/import-prepared.mjs';

const sample = readFileSync(new URL('../examples/prepared/template.csv', import.meta.url), 'utf8');
const [header, first, second, third] = sample.trim().split('\n');
const rows = convert(sample)
  .data.trim()
  .split('\n')
  .map((line) => JSON.parse(line));
const stringify = (data) => data.map((row) => JSON.stringify(row)).join('\n');

test('JSONL 标识的全角、空格与控制字符不会绕过编号检查', () => {
  const invalid = [rows[0], { ...rows[1], id: ' ｄｅｍｏ-１ ' }, { ...rows[2], id: 'demo-\u200b3', priority: 0 }];
  const report = checkText(stringify(invalid));
  assert.equal(report.count, 1);
  assert.match(report.errors.join('\n'), /第 2 行.*第 1 行/);
  assert.match(report.errors.join('\n'), /第 3 行.*id.*priority/);
  assert.deepEqual(checkText(stringify([{ ...rows[0], priority: undefined }])).errors, []);
});

test('一次给出 CSV 中多行错误，不在报告中回显发言、姓名或编号', () => {
  const malformed = [
    header,
    first,
    second.replace('demo-2', 'demo-1').replace(',1,2,1,', ',1,0,0,'),
    '',
    third.replace('从一个问题开始', '长'.repeat(90)),
  ].join('\n');
  assert.throws(
    () => convert(malformed),
    (err) => {
      assert.match(err.message, /第 3 行.*第 2 行/);
      assert.match(err.message, /第 3 行.*order.*priority/);
      assert.match(err.message, /第 5 行.*LED/);
      assert.doesNotMatch(err.message, /demo-1|主持人|故事|长长/);
      return true;
    },
  );
});

test('同一虚构表格在命令行和浏览器解析库中保留相同的原表行号', () => {
  const csv = [header, first.replace('今天我们先听一个故事。', '"今天,\n先听一个故事。"'), '', second, third].join(
    '\r\n',
  );
  for (const fn of [parse, browserParse]) {
    const records = fn(csv, { bom: true, trim: true, skip_empty_lines: true, info: true });
    assert.deepEqual(
      records.map((r) => r.info.lines),
      [1, 3, 5, 6],
    );
  }
});
