import { displayFontSize } from './led-fit.js';
const measure = document.createElement('canvas').getContext('2d');
const el = (name) => document.getElementById('rehearsal-' + name);
const panel = document.getElementById('rehearsal');
let worker,
  index = 0,
  cards = [];

function stopCheck() {
  worker?.terminate();
  worker = undefined;
}

function clearPreview() {
  stopCheck();
  cards = [];
  index = 0;
  el('file').value = '';
  for (const name of ['screen', 'source', 'index', 'errors', 'status']) el(name).replaceChildren();
  for (const name of ['result', 'errors', 'reset']) el(name).hidden = true;
}

function showCard(next) {
  if (next < 0 || next >= cards.length) return;
  index = next;
  const card = cards[index];
  el('source').textContent = '第 ' + card.line + ' 行 · ' + card.segment;
  const text = document.createElement('div');
  text.textContent = card.lines.join('\n');
  measure.font = '700 ' + card.size + 'px ' + getComputedStyle(el('screen')).fontFamily;
  const size = displayFontSize(card, line => measure.measureText(line).width);
  text.style.fontSize = (size / 512) * 100 + 'cqw';
  el('screen').replaceChildren(text);
  el('index').textContent = index + 1 + ' / ' + cards.length;
  el('back').disabled = index === 0;
  el('next').disabled = index + 1 === cards.length;
  el('result').hidden = false;
}

function finish({ errors, groups, cards: preview }) {
  stopCheck();
  if (errors.length) {
    const visible = errors.slice(0, 50);
    const retained = cards.length ? '下方仍为上次通过检查的备稿。' : '';
    el('status').textContent =
      '发现 ' + errors.length + ' 处问题' + (errors.length > 50 ? '，仅列前 50 处' : '') +
      '。请修正后重选文件。' + retained;
    for (const error of visible) {
      const li = document.createElement('li');
      li.textContent = error;
      el('errors').append(li);
    }
    el('errors').hidden = false;
    return;
  }
  cards = preview;
  el('status').textContent = '检查通过 · ' + groups + ' 个环节，' + cards.length + ' 条备稿。仅预览。';
  showCard(0);
}

el('file').onchange = (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  // Release the original file and allow a retry with the same name. Only swap
  // cards once the new file has passed all checks.
  event.target.value = '';
  stopCheck();
  el('errors').replaceChildren();
  el('errors').hidden = true;
  el('reset').hidden = false;
  if (!/\.(csv|jsonl)$/i.test(file.name) || file.size > 2 * 1024 * 1024) {
    return finish({ errors: ['请选择不超过 2 MB 的 .csv 或 .jsonl 文件。'] });
  }
  el('status').textContent = cards.length
    ? '正在检查新文件，下方仍为上次通过检查的备稿。'
    : '正在本地检查…';
  const failed = () => finish({ errors: ['预览无法运行，请更新浏览器或使用命令行自检。'] });
  try {
    const active = new Worker(new URL('./rehearsal-worker.js', import.meta.url), { type: 'module' });
    worker = active;
    active.onmessage = ({ data }) => {
      if (worker === active) finish(data);
    };
    active.onerror = active.onmessageerror = () => {
      if (worker === active) failed();
    };
    active.postMessage(file);
  } catch {
    failed();
  }
};
el('back').onclick = () => showCard(index - 1);
el('next').onclick = () => showCard(index + 1);
el('reset').onclick = () => clearPreview();
panel.ontoggle = () => {
  if (!panel.open) clearPreview();
};
window.addEventListener('pagehide', () => clearPreview());
