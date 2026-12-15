import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkText } from '../public/preflight.js';
export { checkText };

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
