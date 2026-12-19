import { parse } from 'csv-parse/sync';
import fs, { readFileSync, openSync, closeSync, linkSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { convertCsv } from '../public/preflight.js';

export const convert = (raw) => convertCsv(raw, parse);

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
  let created = false, published = false;
  try {
    // Opening and writing separately lets us clean up even on a partial write.
    const fd = openSync(temp, 'wx', 0o600);
    created = true;
    try {
      fs.writeFileSync(fd, data);
    } finally {
      closeSync(fd);
    }
    linkSync(temp, output);
    published = true;
  } catch (err) {
    if (err.code === 'EEXIST') throw Error('输出文件已存在，请另选文件名');
    throw Error('无法写入文件，请确认目标目录存在、可写且支持硬链接');
  } finally {
    if (created) {
      try {
        unlinkSync(temp);
      } catch (err) {
        if (err.code !== 'ENOENT') {
          const status = published ? '备稿已生成' : '导入未完成';
          throw Error(status + '，临时备稿未能清除，请检查输出目录中的 .tmp 文件。');
        }
      }
    }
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
