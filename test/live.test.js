import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import sharp from 'sharp';
import { createDesk } from '../server/service.js';
import { propose, layout } from '../server/cards.js';

async function venue(t, adapter = {}, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'community-rehearsal-'));
  let app, url;
  async function start() {
    app = createDesk({ dir, adapter, ...options });
    app.server.listen(0, '127.0.0.1');
    await once(app.server, 'listening');
    url = 'http://127.0.0.1:' + app.server.address().port;
  }
  await start();
  t.after(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });
  const get = async (path) => (await fetch(url + '/api/' + path)).json();
  const post = (path, data, headers = { 'Content-Type': 'application/json' }) =>
    fetch(url + '/api/' + path, {
      method: 'POST',
      headers,
      body: Buffer.isBuffer(data) ? data : JSON.stringify(data),
    });
  return {
    get,
    post,
    get url() {
      return url;
    },
    async restart() {
      await app.close();
      await start();
    },
    async wire(role) {
      const ws = new WebSocket(url.replace('http:', 'ws:') + '/ws/' + role);
      const log = [];
      ws.on('message', (raw) => log.push(JSON.parse(raw)));
      await once(ws, 'open');
      return { ws, log };
    },
  };
}
async function until(f) {
  for (let i = 0; i < 150; i++) {
    const v = await f();
    if (v) return v;
    await sleep(20);
  }
  assert.fail('等待现场状态超时');
}
test('逐字稿保留证据，两行内的候选等工作人员发送；同一操作重试只上屏一次', async (t) => {
  const app = await venue(t),
    viewers = await Promise.all([app.wire('stage'), app.wire('stage')]);
  const text = '回访从每月一次改为每周一次。';
  assert.equal((await app.post('transcript', { speaker: '嘉宾 A', text })).status, 202);
  await until(async () => (await app.get('desk')).count === 1);
  assert.equal((await app.get('screen')).screen.kind, 'idle');
  const card = (await app.get('desk')).cards[0];
  assert.equal(card.source, text);
  assert.equal(card.speaker, '嘉宾 A');
  const command = { kind: 'quote', text, id: randomUUID() };
  for (let i = 0; i < 2; i++) assert.equal((await app.post('publish', command)).status, 200);
  for (const v of viewers) {
    await until(() => v.log.some((m) => m.screen?.version === 1));
    v.ws.send(JSON.stringify({ ack: 1 }));
  }
  await until(async () => (await app.get('desk')).ack === 2);
  assert.equal((await app.get('desk')).history.length, 1);
  assert.equal(
    (await app.post('publish', { kind: 'quote', text: '观众需要读得清楚'.repeat(12), id: randomUUID() })).status,
    422,
  );
  viewers.forEach((v) => v.ws.close());
});
test('自选形象重启后保留，两屏共用完整可解码的图片，上传不改变金句计时', async (t) => {
  const app = await venue(t);
  const bytes = await sharp({
    create: { width: 32, height: 20, channels: 4, background: { r: 205, g: 80, b: 62, alpha: 0.8 } },
  })
    .png()
    .toBuffer();
  await app.post('publish', { kind: 'quote', text: '听到原话再发送', id: randomUUID() });
  const old = (await app.get('screen')).screen;
  const { hash } = await (await app.post('artwork', bytes, { 'Content-Type': 'image/png' })).json();
  const s = (await app.get('screen')).screen;
  assert.equal(s.artwork, hash);
  assert.equal(s.publishedAt, old.publishedAt);
  assert.equal(s.version, old.version);
  assert.equal((await app.post('artwork', Buffer.from('plain text'), {})).status, 400);
  const pub = await (await fetch(app.url + '/assets/' + hash)).arrayBuffer();
  assert.equal((await sharp(Buffer.from(pub)).metadata()).format, 'webp');
  await app.restart();
  assert.equal((await app.get('screen')).screen.artwork, hash);
});
test('模型可接入或放弃；不完整的证据回落到原句，正确保留数字', async () => {
  const source = '每周有37位居民参加。';
  assert.equal(
    (
      await propose(
        { extractQuote: async () => ({ quote: '每天有93位居民', evidence: '从未说过的话' }) },
        source,
        '嘉宾',
      )
    )[0].method,
    '原文摘录',
  );
  assert.equal(
    (
      await propose(
        { extractQuote: async () => ({ quote: '每周37位居民参加', evidence: source }) },
        source,
        '嘉宾',
      )
    )[0].method,
    '模型建议',
  );
  assert.equal((await propose({ extractQuote: async () => null }, source, '嘉宾')).length, 0);
  assert(layout('每周37位居民参加').lines.join('').includes('37'));
});
test('音频适配器收到 PCM，临时稿留在控台，结束时的最后一句仍进入候选', async (t) => {
  let received = 0;
  const app = await venue(t, {
    async openTranscription({ sampleRate, onPartial, onFinal }) {
      assert.equal(sampleRate, 16000);
      onPartial({ speaker: '发言人 2', text: '我们先听' });
      return {
        write(buf) {
          received += buf.length;
        },
        async end() {
          onFinal({ speaker: '发言人 2', text: '我们先听大家的反馈。' });
        },
      };
    },
  });
  const a = await app.wire('audio');
  await until(() => a.log.some((m) => m.type === 'ready'));
  a.ws.send(Buffer.alloc(1280));
  a.ws.send('end');
  await until(async () => (await app.get('desk')).count === 1);
  assert.equal(received, 1280);
  assert.equal((await app.get('desk')).transcript[0].speaker, '发言人 2');
  assert.equal((await app.get('screen')).screen.kind, 'idle');
});
test('总结二维码持续到人工切场，跨站请求无法修改现场', async (t) => {
  const app = await venue(t);
  assert.equal(
    (await app.post('publish', { kind: 'qr', id: randomUUID(), url: 'https://example.org/recap' })).status,
    200,
  );
  const s = (await app.get('screen')).screen;
  assert.equal(s.kind, 'qr');
  assert.equal((await fetch(app.url + '/assets/' + s.image)).headers.get('content-type'), 'image/png');
  assert.equal(
    (
      await app.post(
        'publish',
        { kind: 'idle', id: randomUUID() },
        { Origin: 'https://example.org', 'Content-Type': 'application/json' },
      )
    ).status,
    403,
  );
  await app.restart();
  assert.equal((await app.get('screen')).screen.kind, 'qr');
});

test('备稿按环节匹配，工作人员可以再次发送，嘉宾改口后旧卡失效', async (t) => {
  const phrase = '先把问题写在纸上',
    item = {
      id: 'card-1',
      lines: [phrase],
      match_anchor: phrase,
      source_context: phrase + '。',
      speaker: '嘉宾 A',
      segment: '讨论',
      segment_order: 1,
      order: 1,
    };
  const app = await venue(t, {}, { preparedRows: [item] });
  const desk = () => app.get('desk');
  const initial = (await desk()).prepared;
  await app.post('route', { route: '1', epoch: initial.epoch });
  await app.post('transcript', { speaker: '嘉宾 A', text: phrase + '。' });
  const prep = (await desk()).prepared,
    state = prep.states.find((s) => s.id === item.id);
  assert.equal(state.status, 'ready');
  const ref = { id: item.id, epoch: prep.epoch, token: state.token },
    cmd = { kind: 'prepared', ref, id: randomUUID() };
  assert.equal((await app.post('publish', cmd)).status, 200);
  assert.equal((await app.post('publish', cmd)).status, 200);
  assert.equal((await app.post('publish', { ...cmd, id: randomUUID(), repeatOf: 1 })).status, 200);
  await app.post('transcript', { speaker: '嘉宾 A', text: '刚才我说错了，改成先听大家说。' });
  assert.equal((await app.post('publish', { ...cmd, id: randomUUID(), repeatOf: 2 })).status, 409);
});
test('手写整理只给建议，显示保留原数字的稿件', async (t) => {
  const app = await venue(t, { polishDraft: async () => ({ lines: ['提案获得42票'] }) });
  const accepted = await (await app.post('polish', { text: '提案获得42票，这里请大家记住。' })).json();
  assert.deepEqual(accepted.lines, ['提案获得42票']);
  const altered = await (await app.post('polish', { text: '提案获得37票。' })).json();
  assert(!altered.lines?.join('').includes('42'));
  assert.equal((await app.get('screen')).screen.kind, 'idle');
});
test('设置口令后，未登录的控台读不到逐字稿，观众仍可看画面', async (t) => {
  const key = randomUUID(),
    app = await venue(t, {}, { key });
  assert.equal((await fetch(app.url + '/api/desk')).status, 401);
  assert.equal((await fetch(app.url + '/api/screen')).status, 200);
  assert.equal((await app.post('login', { key: 'incorrect' })).status, 403);
  const signed = await app.post('login', { key });
  assert.equal(signed.status, 200);
  assert.equal(
    (await fetch(app.url + '/api/desk', { headers: { Cookie: signed.headers.get('set-cookie').split(';')[0] } }))
      .status,
    200,
  );
});

test('画幅切换保留现有金句和计时，同步到两块屏并在重启后恢复', async t => {
  const app=await venue(t);
  const screens=[await app.wire('stage'),await app.wire('stage')];
  try {
    await app.post('publish',{kind:'quote',id:randomUUID(),text:'一起读书'});
    const before=(await app.get('screen')).screen;
    assert.equal((await app.post('ratio',{ratio:'16:9'})).status,200);
    for (const s of screens) await until(()=>s.log.some(packet=>packet.screen?.ratio==='16:9'));
    assert.deepEqual((await app.get('screen')).screen,{...before,ratio:'16:9'});
    assert.equal((await app.post('ratio',{ratio:'1:0'})).status,400);
    assert.equal((await app.get('desk')).history.length,1);
  } finally { screens.forEach(s=>s.ws.close()); }
  await app.restart();
  assert.equal((await app.get('screen')).screen.ratio,'16:9');
  assert.equal((await app.post('ratio',{ratio:'default'})).status,200);
  assert.equal((await app.get('screen')).screen.ratio,'default');
});

test('旧的画幅预览不能覆盖另一控台的确认结果',async t=>{
  const app=await venue(t);
  const before=(await app.get('screen')).screen;
  assert.equal((await app.post('ratio',{ratio:'4:1',previous:before.ratio})).status,200);
  assert.equal((await app.post('ratio',{ratio:'16:9',previous:before.ratio})).status,409);
  assert.equal((await app.get('screen')).screen.ratio,'4:1');
  assert.equal((await app.post('ratio',{ratio:'16:9',previous:'4:1'})).status,200);
});

test('二维码生成期间已经切场，迟到的结果不能盖掉新金句',async t=>{
  const {default:qr}=await import('qrcode');
  const app=await venue(t);
  let started,release;
  const waiting=new Promise(resolve=>started=resolve);
  const pending=new Promise(resolve=>release=resolve);
  t.mock.method(qr,'toBuffer',async()=>{started();await pending;return Buffer.from('stub');});
  const delayed=app.post('publish',{kind:'qr',url:'https://example.org/end',id:randomUUID()});
  await waiting;
  const next=await app.post('publish',{kind:'quote',text:'新的一页',id:randomUUID()});
  release();
  assert.equal(next.status,200);
  assert.equal((await delayed).status,409);
  const current=await app.get('desk');
  assert.equal(current.screen.text,'新的一页');
  assert.equal(current.history.length,1);
});

test('上屏记录只列已发布金句，跨页不重复，不返回其他发言或署名',async t=>{
  const app=await venue(t);
  const secured=await venue(t,{}, {key:'fixture-only'});
  assert.equal((await fetch(secured.url+'/api/sent-quotes')).status,401);
  assert.equal((await fetch(app.url+'/api/sent-quotes?before=-5')).status,400);
  await app.post('transcript',{speaker:'虚构发言人',text:'没有上屏的内容'});
  for(let i=1;i<=51;i++){
    const result=await app.post('publish',{kind:'quote',text:'春日读书会',id:randomUUID()});
    assert.equal(result.status,200);
  }
  await app.post('publish',{kind:'idle',id:randomUUID()});
  const first=await app.get('sent-quotes');
  assert.equal(first.items.length,50);
  assert.deepEqual(Object.keys(first.items[0]).sort(),['at','text','version']);
  await app.post('publish',{kind:'quote',text:'临时插入',id:randomUUID()});
  const rest=await app.get('sent-quotes?before='+first.next);
  assert.equal(rest.next,null);
  assert.deepEqual(rest.items.map(r=>r.version),[1]);
  assert.doesNotMatch(JSON.stringify([first,rest]),/临时插入|没有上屏|发言人|待场/);
});

test('切回默认形象不清除当前金句，也不接受过期形象指令', async t=>{
  const app=await venue(t);
  const image=await sharp({create:{width:8,height:8,channels:3,background:{r:1,g:2,b:3}}}).png().toBuffer();
  const {hash}=await (await app.post('artwork',image,{'Content-Type':'image/png'})).json();
  await app.post('publish',{kind:'quote',text:'画面保持',id:randomUUID()});
  const before=(await app.get('screen')).screen;
  assert.equal((await app.post('artwork/reset',{previous:'old'})).status,409);
  assert.equal((await app.post('artwork/reset',{previous:hash})).status,200);
  assert.deepEqual((await app.get('screen')).screen,{...before,artwork:null});
  await app.restart();
  assert.equal((await app.get('screen')).screen.artwork,null);
});
