import { layoutText } from '../public/quote-rules.js';
import { displayFontSize, quoteText } from '../public/led-fit.js';
import { previewText } from '../public/preflight.js';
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

test('预览与命令行检查同一批虚构备稿，不向界面传回原话或发言人', () => {
  const csv = [header, first, '', second, third].join('\n');
  const data = previewText(csv, 'csv', browserParse);
  assert.equal(data.groups, 2);
  assert.equal(data.cards.length, 3);
  assert.deepEqual(
    data.cards.map((c) => c.line),
    [2, 4, 5],
  );
  assert.deepEqual(
    data.cards.map((c) => c.lines),
    rows.map((r) => r.lines),
  );
  assert.ok(data.cards.every((c) => Number.isFinite(c.size)));
  assert.doesNotMatch(JSON.stringify(data), /主持人|我的习惯是|source_context|match_anchor/);
  const jsonl = previewText(convert(csv).data, 'jsonl');
  assert.deepEqual(
    jsonl.cards.map((c) => c.lines),
    data.cards.map((c) => c.lines),
  );
});

test('检查失败仅返回行号和错误，不显示不完整预览', () => {
  const data = previewText([header, first, first].join('\n'), 'csv', browserParse);
  assert.ok(data.errors.length);
  assert.equal(data.cards, undefined);
  assert.doesNotMatch(JSON.stringify(data), /主持人|故事/);
  assert.deepEqual(previewText('', 'jsonl'), { errors: ['未找到备稿'] });
});

test('投影字体偏宽时等比缩小字号，保留两行顺序和已核准的文字', () => {
  const lines = Object.freeze(['纸船', 'W'.repeat(15)]);
  const layout = Object.freeze({lines, size:36});
  const measure = (text, size) => text.length * size;
  const adjusted = displayFontSize(layout, measure);
  assert.ok(adjusted > 0 && adjusted < layout.size);
  assert.ok(lines.every(line => measure(line, adjusted) <= 384));
  assert.equal(displayFontSize({lines:['纸船'],size:40}, measure), 40);
  assert.equal(displayFontSize({lines:['风'.repeat(12)],size:32}, measure), 32);
});

test('日期保留原分隔符并在同一行显示，范围、小数和百分比仍按原规则处理', () => {
  for (const day of ['2026-12-23', '2026/12/23', '2026.12.23', '２０２６－１２－２３', '2026年12月23日']) {
    const copy = '下一场纸船工坊定在' + day;
    assert.equal(quoteText(copy + '。'), copy);
    const fitted = layoutText(copy);
    assert.ok(fitted.lines.some(line => line.includes(day)));
    assert.equal(fitted.lines.join(''), copy);
  }
  assert.equal(quoteText('3-5人一组，增加3.5%。'), '3至5人一组增加百分之3点5');
  assert.equal(quoteText('2026-12-23\n10:30-12:30'), '2026-12-23\n10∶30至12∶30');
});

test('两个完整日期之间可以断行，备稿检查与屏幕文字一致', () => {
  const range = '2026-12-23 — 2026-12-28';
  assert.equal(quoteText(range), '2026-12-23至2026-12-28');
  const lines = layoutText(range).lines;
  assert.equal(lines.length, 2);
  assert.ok(lines[0].includes('2026-12-23') && lines[1].includes('2026-12-28'));
  const text = '集合时间2026-12-23';
  const row = {...rows[0], lines:[text], source_context:text, match_anchor:text};
  assert.deepEqual(previewText(JSON.stringify(row),'jsonl').cards[0].lines, [text]);
});
