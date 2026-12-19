import { inspectQuote } from './quote-rules.js';

function inspectText(raw, lineAt = (index) => index + 1, onValid, acceptRow) {
  const errors = [],
    ids = new Map(),
    slots = new Map(),
    groups = new Map();
  let count = 0;
  const fail = (n, msg) => errors.push('第 ' + n + ' 行 · ' + msg);
  // Keep physical line numbers, including padding at the file boundaries.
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
    const before = errors.length;
    const invalid = [];
    for (const key of ['id', 'speaker', 'segment', 'source_context', 'match_anchor']) {
      if (typeof row[key] !== 'string' || !row[key].trim()) invalid.push(key);
    }
    if (!invalid.includes('id')) {
      const id = row.id.normalize('NFKC').trim();
      if (!id || /[\p{Cc}\p{Cf}]/u.test(row.id)) invalid.push('id');
      else if (ids.has(id)) fail(n, 'id 与第 ' + ids.get(id) + ' 行重复');
      else ids.set(id, n);
    }
    const numeric = ['segment_order', 'order'];
    if (row.priority !== undefined) numeric.push('priority');
    for (const key of numeric) {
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
    const slot = row.segment_order + '/' + row.order;
    if (slots.has(slot)) fail(n, '环节内顺序与第 ' + slots.get(slot) + ' 行重复');
    else slots.set(slot, n);
    const group = groups.get(row.segment_order);
    if (group && group.label !== row.segment) fail(n, '与第 ' + group.line + ' 行的环节名称不一致');
    else if (!group) groups.set(row.segment_order, { label: row.segment, line: n });
    let fit;
    try {
      fit = inspectQuote(row);
    } catch (err) {
      fail(
        n,
        ['备稿断行不适合 LED', '备稿缺少有效原话'].includes(err.message) ? err.message : '未通过控台格式检查',
      );
      continue;
    }
    if (errors.length === before) {
      count++;
      acceptRow?.(row);
      onValid?.({ line: n, segment: row.segment, lines: fit.layout.lines, size: fit.layout.size });
    }
  }
  if (!count && !errors.length) errors.push('未找到备稿');
  return { count, groups: groups.size, errors };
}

export function checkText(raw, lineAt, onValid) {
  return inspectText(raw, lineAt, onValid);
}

// Unlike the preview, the live desk needs the original records. Release them
// only after the entire file passes the same checks, without a second parse.
export function parsePreparedText(raw) {
  const rows = [];
  const { errors } = inspectText(raw, undefined, undefined, row => rows.push(row));
  if (errors.length) {
    const summary = errors.slice(0, 50);
    if (errors.length > summary.length) summary.push('另有 ' + (errors.length - summary.length) + ' 处错误');
    throw Error(summary.join('\n'));
  }
  return rows;
}

const names = ['编号', '发言人', '环节', '环节序号', '句序', '优先级', '第一行', '第二行', '匹配片段', '原话'];
const integer = (text) =>
  /^[1-9][0-9]*$/u.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : null;

function inspectCsv(raw, parse, onValid) {
  let rows;
  try {
    rows = parse(raw, { bom: true, skip_empty_lines: true, trim: true, info: true });
  } catch (err) {
    // Parser exceptions can contain entire source records.
    return { errors: ['第 ' + (err.lines || 1) + ' 行附近的列数或引号不匹配'] };
  }
  const header = rows.shift()?.record;
  if (header?.length !== names.length || !names.every((name) => header.includes(name))) {
    return { errors: ['请使用模板中的全部十列，不要添加、重复或省略列名'] };
  }
  const lineNumbers = [];
  const data =
    rows
      .map(({ record, info }) => {
        const get = (key) => record[header.indexOf(key)].trim();
        const priority = integer(get('优先级') || '1');
        lineNumbers.push(info.lines);
        const lines = [get('第一行')];
        if (get('第二行')) lines.push(get('第二行'));
        return JSON.stringify({
          id: get('编号'),
          speaker: get('发言人'),
          segment: get('环节'),
          segment_order: integer(get('环节序号')),
          order: integer(get('句序')),
          priority,
          lines,
          match_anchor: get('匹配片段'),
          source_context: get('原话'),
        });
      })
      .join('\n') + '\n';
  return { data, ...checkText(data, (i) => lineNumbers[i], onValid) };
}

export function convertCsv(raw, parse) {
  const report = inspectCsv(raw, parse);
  if (report.errors.length) throw Error(report.errors.join('\n'));
  return { data: report.data, count: report.count, groups: report.groups };
}

export function previewText(raw, format, parse) {
  const cards = [];
  const append = (card) => cards.push(card);
  const report = format === 'csv' ? inspectCsv(raw, parse, append) : checkText(raw, undefined, append);
  if (report.errors.length) return { errors: report.errors };
  return { cards, groups: report.groups, errors: [] };
}
