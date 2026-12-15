import http from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { WebSocketServer, WebSocket } from 'ws';
import sharp from 'sharp';
import QRCode from 'qrcode';
import { PreparedDesk } from './prepared.js';
import { openStore } from './state.js';
import { layout, propose } from './cards.js';
import { fitManualDraft } from './draft-fit.js';

const publicDir = new URL('../public/', import.meta.url);
const staticFiles = new Set([
  'control.html',
  'stage.html',
  'base.css',
  'control.js',
  'rehearsal.js',
  'rehearsal-worker.js',
  'preflight.js',
  'quote-rules.js',
  'csv-sync.js',
  'stage.js',
  'socket.js',
  'pcm-worklet.js',
  'led-fit.js',
]);
const mime = { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript' };
const error = (status, message) => Object.assign(Error(message), { status });
const clean = (value) => (typeof value === 'string' ? value.trim() : '');
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
function textField(value, max, name) {
  const text = clean(value);
  if (!text || text.length > max) throw error(400, name + '长度不合适');
  return text;
}
async function body(req, limit) {
  if (Number(req.headers['content-length']) > limit) {
    req.resume();
    throw error(413, '文件或文本太大');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw error(413, '文件或文本太大');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function jsonBody(req) {
  try {
    return JSON.parse((await body(req, 20000)).toString());
  } catch (e) {
    if (e.status) throw e;
    throw error(400, '请求内容无法读取');
  }
}
function originOK(req) {
  try {
    return !req.headers.origin || new URL(req.headers.origin).host === req.headers.host;
  } catch {
    return false;
  }
}
const localHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;
const localAddress = /^(?:127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/;
const send = (ws, msg) => {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
};

export function createDesk({ dir, key, adapter = {}, preparedRows = [] }) {
  const store = openStore(dir),
    sockets = new WebSocketServer({ noServer: true, maxPayload: 32768 });
  const desks = new Set(),
    screens = new Map(),
    audio = new Set(),
    sessions = new Map(),
    loginAttempts = new Map();
  let expiry,
    lastPublished = store.screen().version,
    closed = false;
  function authorized(req) {
    if (
      !key &&
      !req.headers.forwarded &&
      !req.headers['x-forwarded-for'] &&
      localAddress.test(req.socket.remoteAddress) &&
      localHost.test(req.headers.host || '')
    )
      return true;
    const cookie = req.headers.cookie?.match(/(?:^|;\s*)desk=([0-9a-f]{48})(?:;|$)/)?.[1];
    return cookie && (sessions.get(cookie) || 0) > Date.now();
  }
  const info = () => ({
    screens: screens.size,
    ack: [...screens.values()].filter((n) => n === lastPublished).length,
  });
  function deskEvent(msg) {
    for (const client of desks) send(client, msg);
  }
  const prepared = new PreparedDesk(preparedRows, 'live', () => deskEvent({ type: 'prepared' }));
  let wordSeq = 0;
  function utterance() {
    return { id: ++wordSeq, startMs: Date.now(), stream: 'audio@' + prepared.epoch };
  }
  function hear(phrase, speaker, text, final) {
    if (preparedRows.length && clean(text))
      prepared.observe(
        { ...phrase, endMs: Date.now(), speaker: clean(speaker), body: clean(text).slice(0, 1200) },
        final,
      );
  }
  function broadcast() {
    const packet = { type: 'stage', screen: store.screen(), now: Date.now() };
    for (const client of screens.keys()) send(client, packet);
    deskEvent({ ...packet, ...info() });
  }
  function countdown() {
    clearTimeout(expiry);
    const stage = store.screen();
    if (!['quote', 'hello'].includes(stage.kind)) return;
    const end = stage.publishedAt + (stage.kind === 'quote' ? 10000 : 1800);
    const finish = () => {
      if (store.screen().version !== stage.version) return;
      lastPublished = stage.version + 1;
      store.put({ kind: 'idle', version: lastPublished, publishedAt: Date.now() });
      broadcast();
    };
    if (end <= Date.now()) finish();
    else expiry = setTimeout(finish, end - Date.now());
  }
  countdown();
  const jobs = new Set();
  async function addTranscript(sender, value, phrase = utterance()) {
    const text = textField(value, 1200, '发言'),
      speaker = clean(sender).slice(0, 60) || '发言人';
    hear(phrase, sender, text, true);
    const segment = store.addSegment(speaker, text);
    deskEvent({ type: 'transcript', id: segment, speaker, text });
    const task = propose(adapter, text, speaker).then((cards) => {
      if (closed) return;
      store.addCards(segment, cards);
      deskEvent({ type: 'cards' });
    });
    jobs.add(task);
    task.finally(() => jobs.delete(task)).catch(() => {});
    return segment;
  }
  function response(res, status, data, headers = {}) {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    });
    res.end(JSON.stringify(data));
  }
  async function handle(req, res) {
    const path = (req.url || '/').split('?')[0],
      method = req.method;
    if (method === 'GET') {
      if (path === '/api/screen') return response(res, 200, { screen: store.screen(), now: Date.now() });
      if (path === '/api/sent-quotes') {
        if (!authorized(req)) throw error(401, '请输入控台口令');
        const params=new URL(req.url,'http://localhost').searchParams;
        const before=Number(params.get('before') ?? Number.MAX_SAFE_INTEGER);
        if (!Number.isSafeInteger(before) || before<1) throw error(400,'分页位置无效');
        const rows=store.sentQuotes(before);
        const items=rows.slice(0,50);
        return response(res,200,{items, next:rows.length>50 ? items.at(-1).version : null});
      }
      if (path === '/api/desk') {
        if (!authorized(req)) throw error(401, '请输入控台口令');
        return response(res, 200, {
          ...store.desk(),
          prepared: prepared.view(true),
          screen: store.screen(),
          now: Date.now(),
          ...info(),
          polish: typeof adapter.polishDraft === 'function',
          asr: typeof adapter.openTranscription === 'function',
        });
      }
      if (/^\/assets\/[a-f0-9]{64}$/.test(path)) {
        const hash = path.slice(8),
          asset = store.asset(hash);
        if (!asset) throw error(404, '图片不存在');
        res.writeHead(200, {
          'Content-Type': asset.mime,
          'Cache-Control': 'public, max-age=31536000, immutable',
          'X-Content-Type-Options': 'nosniff',
        });
        return res.end(Buffer.from(asset.bytes));
      }
      const file =
        { '/': 'control.html', '/control': 'control.html', '/stage': 'stage.html' }[path] || path.slice(1);
      if (!staticFiles.has(file)) throw error(404, '页面不存在');
      const source = file === 'csv-sync.js' ? import.meta.resolve('csv-parse/browser/esm/sync') : file;
      const bytes = await readFile(new URL(source, publicDir));
      res.writeHead(200, {
        'Content-Type': mime[file.split('.').pop()],
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
      });
      return res.end(bytes);
    }
    if (method !== 'POST' || !originOK(req)) throw error(403, '无权修改此控台');
    if (path === '/api/login') {
      if (!key) throw error(403, '远程控台尚未设置口令');
      const ip = req.socket.remoteAddress,
        now = Date.now(),
        previous = loginAttempts.get(ip);
      if (previous?.count >= 8 && previous.until > now) throw error(429, '请稍后再试');
      const input = clean((await jsonBody(req)).key);
      if (!timingSafeEqual(Buffer.from(digest(input), 'hex'), Buffer.from(digest(key), 'hex'))) {
        loginAttempts.set(ip, { count: previous?.until > now ? previous.count + 1 : 1, until: now + 60000 });
        throw error(403, '口令不正确');
      }
      loginAttempts.delete(ip);
      for (const [sid, end] of sessions) if (end < now) sessions.delete(sid);
      const sid = randomBytes(24).toString('hex');
      sessions.set(sid, now + 12 * 3600000);
      return response(
        res,
        200,
        { ok: true },
        {
          'Set-Cookie':
            'desk=' +
            sid +
            '; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200' +
            (req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''),
        },
      );
    }
    if (!authorized(req)) throw error(403, '需要控台权限');
    if (path === '/api/ratio') {
      const {ratio, previous} = await jsonBody(req);
      if (!['default', '4:1', '16:9'].includes(ratio)) throw error(400, '请选择受支持的画幅');
      if (previous !== undefined && previous !== store.screen().ratio) {
        throw error(409, '其他控台已更改画幅，请重新预览');
      }
      store.setRatio(ratio);
      broadcast();
      return response(res, 200, {ratio});
    }
    if (path === '/api/artwork/reset') {
      const {previous} = await jsonBody(req);
      if (previous !== store.screen().artwork) throw error(409, '形象已变化，请先核对监看区');
      store.setArtwork(null);
      broadcast();
      return response(res, 200, {hash:null});
    }
    if (path === '/api/artwork') {
      const source = await body(req, 4 * 1024 * 1024);
      let out;
      try {
        const image = sharp(source, { limitInputPixels: 16_000_000, failOn: 'error' }),
          meta = await image.metadata();
        if (!['png', 'webp', 'jpeg'].includes(meta.format) || meta.pages > 1) throw Error();
        out = await image
          .rotate()
          .resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 92, alphaQuality: 100 })
          .toBuffer();
      } catch {
        throw error(400, '请上传静态 PNG、WebP 或 JPEG 图片');
      }
      const hash = digest(out);
      store.storeAsset(hash, out, 'image/webp');
      store.setArtwork(hash);
      broadcast();
      return response(res, 200, { hash });
    }
    if (path === '/api/route') {
      const { route, epoch } = await jsonBody(req);
      return response(res, 200, prepared.switch(route, epoch));
    }
    if (path === '/api/polish') {
      if (typeof adapter.polishDraft !== 'function') throw error(409, '请先配置手写整理适配器');
      const source = textField((await jsonBody(req)).text, 1200, '手写稿');
      const controller = new AbortController();
      const close = () => controller.abort();
      res.once('close', close);
      let timer;
      try {
        const expired = new Promise((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(error(504, '整理超时，仍可编辑原稿'));
          }, 4500);
        });
        const proposal = await Promise.race([
          adapter.polishDraft({ text: source, signal: controller.signal }),
          expired,
        ]);
        return response(res, 200, fitManualDraft(source, proposal));
      } finally {
        clearTimeout(timer);
        res.off('close', close);
      }
    }
    if (path === '/api/transcript') {
      const data = await jsonBody(req);
      const segment = await addTranscript(data.speaker, data.text);
      return response(res, 202, { segment });
    }
    if (path === '/api/publish') {
      const data = await jsonBody(req),
        id = clean(data.id);
      if (!/^[\w-]{8,80}$/.test(id)) throw error(400, '缺少操作编号');
      if (store.hasCommand(id)) return response(res, 200, { screen: store.screen(), now:Date.now() });
      const selected =
        data.kind === 'prepared' ? prepared.resolveForSend(data.ref, data.manual === true, data.repeatOf) : null;
      const kind = selected ? 'quote' : data.kind;
      if (!['quote', 'idle', 'hello', 'qr'].includes(kind)) throw error(400, '未知画面');
      const fields = {};
      let label = { idle: '待场', hello: '打招呼', qr: '总结二维码' }[kind];
      if (kind === 'quote') {
        const chosen = textField(selected?.text ?? data.text, 640, '金句'),
          fitted = layout(chosen);
        if (!fitted) throw error(422, '金句超过两行，请精简后发送');
        Object.assign(fields, { text: chosen, layout: fitted });
        label = chosen;
      }
      if (kind === 'qr') {
        let url;
        try {
          url = new URL(textField(data.url, 600, '回顾链接'));
        } catch {
          throw error(400, '请输入完整的网页链接');
        }
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
          throw error(400, '请输入公开的 HTTP 或 HTTPS 网页链接');
        const originalVersion = store.screen().version;
        const bytes = await QRCode.toBuffer(url.href, { width: 440, margin: 4, errorCorrectionLevel: 'M' });
        if (store.hasCommand(id)) return response(res, 200, {screen:store.screen(),now:Date.now()});
        if (originalVersion !== store.screen().version) {
          throw error(409, '生成二维码期间现场已切换，请确认当前画面后重试');
        }
        fields.image = digest(bytes);
        store.storeAsset(fields.image, bytes, 'image/png');
      }
      const next = { ...fields, kind, version: store.screen().version + 1, publishedAt: Date.now() };
      if (store.publish(id, next, label)) {
        if (selected) prepared.sent(selected.prepared, next.version);
        lastPublished = next.version;
        countdown();
        broadcast();
        deskEvent({ type: 'history' });
      }
      return response(res, 200, { screen: store.screen(), now:Date.now() });
    }
    throw error(404, '操作不存在');
  }
  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (!res.headersSent) response(res, e.status || 500, { error: e.status ? e.message : '操作未完成，请重试' });
    });
  });
  server.on('upgrade', (req, socket, head) => {
    const path = (req.url || '').split('?')[0];
    if (
      !['/ws/stage', '/ws/control', '/ws/audio'].includes(path) ||
      !originOK(req) ||
      (path !== '/ws/stage' && !authorized(req))
    ) {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    sockets.handleUpgrade(req, socket, head, (ws) => {
      ws.on('error', () => ws.terminate());
      if (path === '/ws/control') {
        desks.add(ws);
        send(ws, { type: 'status', ...info() });
        ws.on('close', () => desks.delete(ws));
        return;
      }
      if (path === '/ws/stage') {
        screens.set(ws, -1);
        send(ws, { type: 'stage', screen: store.screen(), now: Date.now() });
        deskEvent({ type: 'status', ...info() });
        ws.on('message', (buffer) => {
          try {
            const v = JSON.parse(buffer).ack;
            if (Number.isSafeInteger(v) && v === lastPublished) {
              screens.set(ws, v);
              deskEvent({ type: 'status', ...info() });
            }
          } catch {}
        });
        ws.on('close', () => {
          screens.delete(ws);
          deskEvent({ type: 'status', ...info() });
        });
        return;
      }
      if (!adapter.openTranscription || audio.size) {
        send(ws, { type: 'error', message: audio.size ? '已有收音连接' : '请先配置语音适配器' });
        ws.close();
        return;
      }
      audio.add(ws);
      let stream,
        finished = false;
      const shutdown = async () => {
        if (finished) return;
        finished = true;
        try {
          await stream?.end?.();
        } catch {
        } finally {
          audio.delete(ws);
          if (ws.readyState === WebSocket.OPEN) ws.close();
        }
      };
      ws.on('close', shutdown);
      const fail = () => {
        send(ws, { type: 'error', message: '收音中断，请重新开始；仍可手写上屏' });
        void shutdown();
      };
      ws.on('error', fail);
      let phrase;
      const onPartial = ({ speaker, text }) => {
        phrase ??= utterance();
        hear(phrase, speaker, text, false);
        deskEvent({ type: 'partial', speaker: clean(speaker).slice(0, 60), text: clean(text).slice(0, 1200) });
      };
      const onFinal = ({ speaker, text }) => {
        const complete = phrase || utterance();
        phrase = undefined;
        if (!closed) void addTranscript(speaker, text, complete).catch(() => {});
      };
      Promise.resolve()
        .then(() => adapter.openTranscription({ sampleRate: 16000, onPartial, onFinal, onError: fail }))
        .then(async (transport) => {
          if (!transport || typeof transport.write !== 'function' || typeof transport.end !== 'function')
            throw Error();
          if (finished) {
            await transport.end();
            return;
          }
          stream = transport;
          ws.on('message', (frame, binary) => {
            if (finished) return;
            try {
              if (binary) {
                const write = stream.write(Buffer.from(frame));
                Promise.resolve(write).catch(fail);
              } else if (frame.toString() === 'end') void shutdown();
            } catch {
              fail();
            }
          });
          send(ws, { type: 'ready' });
        })
        .catch(fail);
    });
  });
  return {
    server,
    async close() {
      closed = true;
      clearTimeout(expiry);
      for (const ws of sockets.clients) ws.terminate();
      await Promise.allSettled(jobs);
      sockets.close();
      await new Promise((r) => server.close(r));
      store.db.close();
    },
  };
}
