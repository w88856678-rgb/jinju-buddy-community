import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PreparedDesk } from '../server/prepared.js';

// Use the same layout and quote checks as the live service. Never print manuscript text.
export function checkFile(path) {
  let raw;
  try {
    raw = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path));
  } catch (err) {
    const message =
      err.code === 'ERR_ENCODING_INVALID_ENCODED_DATA'
        ? '文件编码有误，请另存为 UTF-8'
        : '无法读取文件，请检查路径和权限';
    return { count: 0, groups: 0, errors: [message] };
  }
  return checkText(raw);
}

export function checkText(raw, lineAt = (index) => index + 1) {
  const errors = [],
    ids = new Map(),
    slots = new Map(),
    groups = new Map();
  let count = 0;
  const fail = (n, msg) => errors.push('第 ' + n + ' 行 · ' + msg);
  // Trim at the file boundaries as loadPrepared does, keeping original line numbers.
  const lines = raw.split(/\r?\n/u);
  const first = lines.findIndex((s) => s.trim());
  const last = lines.findLastIndex((s) => s.trim());
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) {
      if (line.length && index > first && index < last) fail(lineAt(index), '行内只有空白，请移除多余空格');
      continue;
    }
    const n = lineAt(index);
    let row;
    try {
      row = JSON.parse(index === first ? line.trimStart() : line);
    } catch {
      fail(n, 'JSON 语法有误，每行请只写一个对象');
      continue;
    }
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      fail(n, '请填写一个备稿对象');
      continue;
    }
    const invalid = [];
    for (const key of ['id', 'speaker', 'segment', 'source_context', 'match_anchor']) {
      if (typeof row[key] !== 'string' || !row[key].trim()) invalid.push(key);
    }
    for (const key of ['segment_order', 'order']) {
      if (!Number.isSafeInteger(row[key]) || row[key] < 1) invalid.push(key);
    }
    if (
      !Array.isArray(row.lines) ||
      row.lines.length < 1 ||
      row.lines.length > 2 ||
      !row.lines.every((s) => typeof s === 'string' && s.trim() && !/[\n\r]/u.test(s))
    )
      invalid.push('lines');
    if (invalid.length) {
      fail(n, '缺少或格式不正确的字段 ' + invalid.join('、'));
      continue;
    }
    const before = errors.length;
    const slot = row.segment_order + '/' + row.order;
    if (ids.has(row.id)) fail(n, 'id 与第 ' + ids.get(row.id) + ' 行重复');
    else ids.set(row.id, n);
    if (slots.has(slot)) fail(n, '环节内顺序与第 ' + slots.get(slot) + ' 行重复');
    else slots.set(slot, n);
    const group = groups.get(row.segment_order);
    if (group && group.label !== row.segment) fail(n, '与第 ' + group.line + ' 行的环节名称不一致');
    else if (!group) groups.set(row.segment_order, { label: row.segment, line: n });
    try {
      new PreparedDesk([row], 'live', () => {});
    } catch (err) {
      fail(
        n,
        ['备稿断行不适合 LED', '备稿缺少有效原话'].includes(err.message) ? err.message : '未通过控台格式检查',
      );
      continue;
    }
    if (errors.length === before) count++;
  }
  if (!count && !errors.length) errors.push('未找到备稿');
  return { count, groups: groups.size, errors };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const paths = process.argv.slice(2);
  if (!paths.length) {
    console.error('请指定备稿文件。例如 node scripts/check-prepared.mjs examples/prepared/annual.jsonl');
    process.exitCode = 2;
  }
  for (const path of paths) {
    const { count, groups, errors } = checkFile(path);
    if (errors.length) {
      console.error(path + ' · 检查未通过\n' + errors.join('\n'));
      process.exitCode = 1;
    } else console.log(path + ' · ' + groups + ' 个环节，' + count + ' 条备稿，检查通过');
  }
}
