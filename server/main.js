import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadPrepared } from './prepared.js';
import { createDesk } from './service.js';

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 4178);
let preparedRows;
try {
  preparedRows = loadPrepared(process.env.BUDDY_PREPARED_FILE);
} catch (error) {
  console.error('备稿检查未通过，未启动现场服务。');
  console.error(error.message);
  process.exit(1);
}
const adapter = process.env.BUDDY_ADAPTER ? await import(pathToFileURL(resolve(process.env.BUDDY_ADAPTER))) : {};
const desk = createDesk({
  preparedRows,
  dir: resolve(process.env.BUDDY_DATA_DIR || 'data'),
  key: process.env.BUDDY_OPERATOR_KEY,
  adapter,
});
desk.server.listen(port, host, () =>
  console.log('金句 Buddy 已启动，控台 /control，观众屏 /stage，端口 ' + desk.server.address().port),
);
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => desk.close());
