import { connect } from './socket.js';
import { displayFontSize, fitLedText } from './led-fit.js';
const $ = (id) => document.getElementById(id),
  scene = $('scene'),
  actor = $('actor'),
  panel = $('lines'),
  ending = $('ending');
const preview = window.parent !== window && new URLSearchParams(location.search).has('preview');
const ctx = document.createElement('canvas').getContext('2d'),
  family = getComputedStyle(scene).fontFamily;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let current,
  readyVersion = -1,
  art,
  sequence = 0,
  timer,
  reveal,
  nowOffset = 0,
  connected = false,
  send = () => {};
const serverTime = () => performance.now() + nowOffset;
function idle() {
  readyVersion = -1;
  sequence++;
  clearTimeout(reveal);
  scene.dataset.kind = 'idle';
  panel.replaceChildren();
  ending.hidden = true;
  ending.querySelector('img').removeAttribute('src');
}
function setArtwork(hash) {
  if (art === hash) return;
  art = hash;
  const image = actor.querySelector('img'),
    mark = actor.querySelector('span');
  if (!hash) {
    image.hidden = true;
    mark.hidden = false;
    return;
  }
  const next = new Image();
  next.src = '/assets/' + hash;
  next
    .decode()
    .then(() => {
      if (art !== hash) return;
      image.src = next.src;
      image.hidden = false;
      mark.hidden = true;
    })
    .catch(() => {
      if (art === hash) {
        image.hidden = true;
        mark.hidden = false;
      }
    });
}
function expired(stage, elapsed) {
  return (stage.kind === 'quote' && elapsed >= 10000) || (stage.kind === 'hello' && elapsed >= 1800);
}
function ack(version) {
  // A scene can finish rendering while the tab is hidden. Retry on visibility,
  // but never report an older render or an ending that is still decoding.
  readyVersion = version;
  if (document.hidden || !connected) return;
  const seq = sequence;
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (seq !== sequence || document.hidden || !connected ||
          current?.version !== version || scene.dataset.kind !== current.kind) return;
      if (expired(current, serverTime() - current.publishedAt)) {
        idle();
        return;
      }
      send({ ack: version });
    }),
  );
}
function quote(stage, switching) {
  const measure = (text, size) => {
    ctx.font = '700 ' + size + 'px ' + family;
    return ctx.measureText(text).width;
  };
  const fitted = fitLedText(stage.text, measure) || stage.layout;
  const fontSize = displayFontSize(fitted, measure);
  const layer = document.createElement('div');
  layer.className = 'quote';
  layer.style.fontSize = (fontSize / 512) * 100 + 'cqw';
  for (const line of fitted.lines) {
    const row = document.createElement('div');
    row.textContent = line;
    layer.append(row);
  }
  for (const old of [...panel.children]) {
    if (switching && !reduced.matches) {
      const a = old.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-100%)' }], {
        duration: 180,
        fill: 'forwards',
      });
      a.finished.then(() => old.remove()).catch(() => old.remove());
    } else old.remove();
  }
  panel.append(layer);
  if (switching && !reduced.matches)
    layer.animate([{ transform: 'translateY(100%)' }, { transform: 'translateY(0)' }], {
      duration: 180,
      easing: 'ease-out',
    });
}
async function update(packet) {
  const s = packet.screen;
  if (!s || (current && s.version < current.version)) return;
  const ratios = { '4:1': '4 / 1', '16:9': '16 / 9' };
  if (Object.hasOwn(ratios, s.ratio)) scene.style.setProperty('--screen-ratio', ratios[s.ratio]);
  else scene.style.removeProperty('--screen-ratio');
  nowOffset = packet.now - performance.now();
  setArtwork(s.artwork);
  if (current && s.version === current.version) {
    if (readyVersion === s.version) ack(s.version);
    return;
  }
  const previous = scene.dataset.kind;
  current = s;
  readyVersion = -1;
  sequence++;
  const seq = sequence;
  clearTimeout(timer);
  clearTimeout(reveal);
  ending.hidden = true;
  const elapsed = Math.max(0, serverTime() - s.publishedAt);
  if (expired(s, elapsed)) {
    idle();
    return;
  }
  scene.dataset.kind = s.kind;
  if (s.kind === 'quote') {
    quote(s, previous === 'quote');
    if (!reduced.matches) {
      const shown = panel.lastElementChild;
      shown.animate([{ opacity: 1 }, { opacity: 0 }], {
        delay: Math.max(0, 9800 - elapsed),
        duration: Math.max(0, Math.min(200, 10000 - elapsed)),
        fill: 'forwards',
      });
    }
    timer = setTimeout(idle, Math.max(0, 10000 - elapsed));
  } else panel.replaceChildren();
  if (s.kind === 'hello') timer = setTimeout(idle, Math.max(0, 1800 - elapsed));
  if (s.kind === 'qr') {
    const qr = ending.querySelector('img');
    qr.src = '/assets/' + s.image;
    try {
      await qr.decode();
    } catch {
      return;
    }
    if (seq !== sequence) return;
    reveal = setTimeout(
      () => {
        if (seq !== sequence) return;
        ending.hidden = false;
        ack(s.version);
      },
      Math.max(0, 2160 - (serverTime() - s.publishedAt)),
    );
    return;
  }
  ack(s.version);
}
if (preview) {
  $('connection').hidden = true;
  addEventListener('message', (e) => {
    if (e.origin === location.origin && e.source === parent && e.data?.type === 'stage') update(e.data);
  });
  parent.postMessage({ type: 'preview-ready' }, location.origin);
} else {
  send = connect('/ws/stage', update, (ok) => {
    connected = ok;
    $('connection').hidden = ok;
    $('connection').textContent = '正在重连现场';
    if (ok) {
      sequence++;
      current = undefined;
      readyVersion = -1;
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && readyVersion >= 0) ack(readyVersion);
  });
}
