import { parse } from 'csv-parse/sync';
import { readFileSync, writeFileSync, linkSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { checkText } from './check-prepared.mjs';

const names = ['编号', '发言人', '环节', '环节序号', '句序', '优先级', '第一行', '第二行', '匹配片段', '原话'];
const integer = (text) =>
  /^[1-9][0-9]*$/u.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : null;

export function convert(raw) {
  let rows;
  try {
    rows = parse(raw, { bom: true, skip_empty_lines: true, trim: true, info: true });
  } catch (err) {
    // Parser exceptions can contain entire source records.
    throw Error('第 ' + (err.lines || 1) + ' 行附近的列数或引号不匹配');
  }
  const header = rows.shift()?.record;
  if (header?.length !== names.length || !names.every((name) => header.includes(name))) {
    throw Error('请使用模板中的全部十列，不要添加、重复或省略列名');
  }
  const lineNumbers = [];
  const data =
    rows
      .map(({ record, info }) => {
        const get = (key) => record[header.indexOf(key)].trim();
        const priority = integer(get('优先级') || '1');
        if (!priority) throw Error('第 ' + info.lines + ' 行的优先级应为正整数');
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
  const report = checkText(data, (i) => lineNumbers[i]);
  if (report.errors.length) throw Error(report.errors.join('\n'));
  return { data, count: report.count, groups: report.groups };
}

export function importCsv(input, output) {
  let raw;
  try {
    raw = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(input));
  } catch {
    throw Error('请检查输入文件可读且使用 UTF-8 编码');
  }
  const { data, count, groups } = convert(raw);
  // Link a complete file into place. A pre-existing path is never replaced.
  const temp = output + '.' + randomUUID() + '.tmp';
  let created = false;
  try {
    writeFileSync(temp, data, { flag: 'wx', mode: 0o600 });
    created = true;
    linkSync(temp, output);
  } catch (err) {
    if (err.code === 'EEXIST') throw Error('输出文件已存在，请另选文件名');
    throw Error('无法写入文件，请确认目标目录存在、可写且支持硬链接');
  } finally {
    if (created) unlinkSync(temp);
  }
  return { count, groups };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 4) {
    console.error('用法：node scripts/import-prepared.mjs 输入.csv 输出.jsonl');
    process.exitCode = 2;
  } else {
    try {
      const { count, groups } = importCsv(...process.argv.slice(2));
      console.log('已生成 ' + groups + ' 个环节，共 ' + count + ' 条备稿');
    } catch (err) {
      console.error(err.message);
      process.exitCode = 1;
    }
  }
}
