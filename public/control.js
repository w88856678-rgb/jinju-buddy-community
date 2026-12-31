import { connect } from './socket.js';
import { fitLedText } from './led-fit.js';
import { layoutText } from './quote-rules.js';
const $ = (id) => document.getElementById(id),
  canvas = document.createElement('canvas').getContext('2d');
let polishEnabled = false,
  polishTimer,
  revision = 0,
  sentRevision = -1,
  sendingDraft = false,
  suggestion;
let preparedEpoch;
// A ratio change or screen acknowledgment can arrive without a new quote version.
let stageRevision = 0, presenceRevision = 0;
let stage,
  refreshing = false,
  dirty = false,
  booted = false,
  deskConnected = false,
  recorder,
  manuallyStopping = false;
function notice(t = '') {
  $('notice').textContent = t;
}
async function api(path, body, raw = false) {
  const r = await fetch('/api/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body !== undefined && !raw ? { 'Content-Type': 'application/json' } : {},
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw Object.assign(Error(data.error || '操作失败'), { status: r.status });
  return data;
}
function message(e) {
  notice(e.message);
}
function node(tag, text) {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  return n;
}
function presence(data) {
  presenceRevision++;
  $('presence').textContent = deskConnected ? data.ack + ' / ' + data.screens + ' 屏回执' : '控台正在连接';
}
let draftRatio, previewBase;
const settings=$('display-settings'), ratioInput=$('ratio');
function cancelRatio() {
  draftRatio=previewBase=undefined;
  sendPreview();
}
ratioInput.onchange=()=>{
  previewBase=stage?.screen.ratio ?? 'default';
  draftRatio=ratioInput.value;
  sendPreview();
};
$('ratio-reset').onclick=cancelRatio;
settings.ontoggle=()=>{ if(!settings.open)cancelRatio(); };
function sendPreview() {
  if (stage) {
    const p = { ...stage, now: stage.now + performance.now() - stage.receivedAt };
    const frame=document.querySelector('iframe');
    const current=stage.screen.ratio ?? 'default', ratio=draftRatio ?? current;
    const value=ratio==='16:9'?'16 / 9':ratio==='4:1'?'4 / 1':'';
    // A second desk may have applied this exact preview. Follow later changes.
    if (ratio === current) draftRatio = previewBase = undefined;
    const conflict = draftRatio !== undefined && previewBase !== current;
    frame.style.setProperty('--screen-ratio',value);
    $('rehearsal-screen').style.setProperty('--screen-ratio',value);
    p.screen={...stage.screen,ratio};
    ratioInput.value=ratio;
    $('ratio-note').textContent=ratio===current?'与观众屏一致':'仅监看和备稿试排已切换，观众屏未变。';
    if(conflict){
      $('ratio-note').textContent='另一控台已切换画幅，请取消预览后重新选择。';
    }
    $('ratio-reset').disabled=ratio===current;
    $('ratio-apply').disabled=ratioInput.disabled || ratio===current || conflict;
    frame.contentWindow?.postMessage(p, location.origin);
  }
}
addEventListener('message', (e) => {
  if (
    e.source === document.querySelector('iframe').contentWindow &&
    e.origin === location.origin &&
    e.data?.type === 'preview-ready'
  )
    sendPreview();
});
function drawStage(data, atRequest = stageRevision) {
  if (stage && (data.screen.version < stage.screen.version ||
      (data.screen.version === stage.screen.version && atRequest !== stageRevision))) return;
  stageRevision++;
  $('artwork-reset').disabled=!data.screen.artwork;
  stage = { type: 'stage', screen: data.screen, now: data.now ?? Date.now(), receivedAt: performance.now() };
  sendPreview();
}
function renderPrepared(p) {
  $('prep').hidden = !p?.count;
  if (!p?.count) return;
  preparedEpoch = p.epoch;
  const select = $('route');
  if (select.options.length !== p.routes.length)
    select.replaceChildren(...p.routes.map((r) => new Option(r.label, r.id)));
  select.value = p.route;
  const states = new Map(p.states.map((s) => [s.id, s]));
  $('shelf').replaceChildren(
    ...p.shelf.map((card) => {
      const state = states.get(card.id) || {},
        row = node('article');
      row.className = 'card';
      const button = node('button', state.sent ? '再次上屏' : state.status === 'ready' ? '发送' : '听准后发送');
      button.disabled = state.status === 'blocked';
      const ref = { id: card.id, epoch: p.epoch, token: state.token || p.epoch };
      button.onclick = async () => {
        button.disabled = true;
        try {
          await publish('prepared', { ref, manual: state.status !== 'ready', repeatOf: state.sentVersion });
        } catch (e) {
          message(e);
        } finally {
          await reload();
        }
      };
      row.append(
        node('strong', card.text),
        button,
        node('small', state.reason || { ready: '已匹配', hint: '听到相似发言' }[state.status] || '备稿'),
      );
      return row;
    }),
  );
}
$('route').onchange = async (e) => {
  try {
    await api('route', { route: e.target.value, epoch: preparedEpoch });
    await reload();
  } catch (e) {
    message(e);
  }
};
function render(data) {
  renderPrepared(data.prepared);
  polishEnabled = data.polish;
  $('count').textContent = data.count;
  $('cards').replaceChildren(
    ...data.cards.map((c) => {
      const row = node('article');
      row.className = 'card';
      const take = node('button', '选入手写框');
      take.type = 'button';
      take.onclick = () => {
        const draft = $('draft');
        if (draft.value !== c.text) {
          if (draft.value.trim() && revision !== sentRevision &&
              !window.confirm('手写框中有尚未确认发送的内容。用候选句替换吗？')) return;
          draft.value = c.text;
          editDraft();
        }
        draft.focus();
      };
      const detail = node('details');
      detail.append(node('summary', '查看原话'), node('p', c.source));
      row.append(node('strong', c.text), take, node('small', c.speaker + ' · ' + c.method), detail);
      return row;
    }),
  );
  if (!data.count) $('cards').append(node('small', '候选会在发言定稿后出现。'));
  $('transcript').replaceChildren(...data.transcript.map((s) => node('p', s.speaker + '　' + s.text)));
  $('transcript').scrollTop = $('transcript').scrollHeight;
  for(const item of data.history){
    if(item.kind==='quote')latestSent=Math.max(latestSent,item.version);
  }
  showArrivals();
  $('history').replaceChildren(
    ...data.history.map((h) => node('li', new Date(h.at).toLocaleTimeString() + '　' + h.label)),
  );
  if (!recorder) {
    $('mic').disabled = !data.asr;
    $('mic').title = data.asr ? '' : '配置语音适配器后即可收音';
  }
}
async function reload() {
  if (refreshing) {
    dirty = true;
    return;
  }
  refreshing = true;
  try {
    do {
      dirty = false;
      const stageAtRequest = stageRevision;
      const presenceAtRequest = presenceRevision;
      const data = await api('desk');
      $('login').hidden = true;
      $('work').hidden = false;
      render(data);
      drawStage(data, stageAtRequest);
      if (presenceAtRequest === presenceRevision && data.screen.version === stage.screen.version)
        presence(data);
    } while (dirty);
  } catch (e) {
    if (e.status === 401) {
      $('login').hidden = false;
      $('rehearsal').open = false;
      settings.open=false;
      clearRecap();
      $('work').hidden = true;
    } else message(e);
  } finally {
    refreshing = false;
  }
}
async function boot() {
  await reload();
  if (booted || !$('login').hidden) return;
  booted = true;
  connect(
    '/ws/control',
    (msg) => {
      if (msg.type === 'stage') {
        drawStage(msg);
        presence(msg);
      } else if (msg.type === 'status') presence(msg);
      else if (msg.type === 'partial')
        $('partial').textContent = (msg.speaker ? msg.speaker + '　' : '') + msg.text;
      else {
        if (msg.type === 'transcript') $('partial').textContent = '';
        void reload();
      }
    },
    (ok) => {
      presenceRevision++;
      deskConnected = ok;
      if (ok) void reload();
      else $('presence').textContent = '控台正在重连';
    },
  );
}
function form(id, action) {
  $(id).addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = e.submitter;
    if (button?.disabled) return;
    if (button) button.disabled = true;
    try {
      await action();
    } catch (err) {
      message(err);
    } finally {
      if (button) button.disabled = false;
      if (id === 'manual') draftChanged();
      if (id === 'ratio-form') sendPreview();
    }
  });
}
form('login-form', async () => {
  await api('login', { key: $('key').value });
  $('key').value = '';
  notice();
  await boot();
});
form('ratio-form', async () => {
  const ratio=ratioInput.value;
  if (!stage || ratioInput.disabled || ratio===stage.screen.ratio || previewBase!==stage.screen.ratio) return;
  const atRequest = stageRevision;
  ratioInput.disabled=true;
  try {
    try {
      await api('ratio',{ratio,previous:previewBase});
    } catch(error) {
      if(error.status===409){cancelRatio();await reload();}
      throw error;
    }
    if (stageRevision === atRequest) {
      stage.screen = { ...stage.screen, ratio };
      stageRevision++;
    }
    cancelRatio();
    notice(stage.screen.ratio === ratio ? '观众屏画幅已更新' : '画幅已有其他更新，请核对当前监看区。');
  } finally { ratioInput.disabled=false; }
});
form('paste', async () => {
  const text = $('source').value;
  if (!text.trim()) return;
  await api('transcript', { speaker: $('speaker').value, text });
  if ($('source').value === text) $('source').value = '';
  notice('已接收发言');
  await reload();
});
function fitted(text) {
  const approved = layoutText(text);
  if (!approved) return null;
  return fitLedText(text, (s, size) => {
    canvas.font = '700 ' + size + 'px ' + getComputedStyle(document.body).fontFamily;
    return canvas.measureText(s).width;
  }) || approved;
}
function draftChanged() {
  const raw = $('draft').value.trim(),
    fit = fitted(raw);
  $('fit').textContent = raw ? (fit ? fit.lines.join(' ／ ') : '超过两行，请精简后发送') : '';
  $('publish').disabled = sendingDraft || !fit;
}
function editDraft() {
  const mine = ++revision,
    original = $('draft').value;
  clearTimeout(polishTimer);
  suggestion = null;
  $('suggestion').hidden = true;
  draftChanged();
  if (!polishEnabled || original.trim().length < 4) return;
  polishTimer = setTimeout(async () => {
    try {
      const result = await api('polish', { text: original });
      if (mine !== revision || $('draft').value !== original) return;
      if (result.lines && result.lines.join('\n') !== fitted(original)?.lines.join('\n')) {
        suggestion = result.lines.join('\n');
        $('suggestion').querySelector('span').textContent = result.lines.join(' ／ ');
        $('suggestion').hidden = false;
      } else if (result.message && !fitted(original)) $('fit').textContent = result.message;
    } catch (e) {
      if (mine === revision && !fitted(original)) $('fit').textContent = e.message;
    }
  }, 360);
}
$('draft').addEventListener('input', editDraft);
$('apply-draft').onclick = () => {
  if (suggestion) {
    $('draft').value = suggestion;
    ++revision;
    suggestion = null;
    $('suggestion').hidden = true;
    draftChanged();
  }
};
function id() {
  return (
    crypto.randomUUID?.() ||
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) => v.toString(16).padStart(2, '0')).join('')
  );
}
async function publish(kind, fields = {}) {
  const atRequest = stageRevision;
  const result = await api('publish', { kind, id: id(), ...fields });
  drawStage(result, atRequest);
  notice('已发送');
  await reload();
}
form('manual', async () => {
  // Revalidating an edit must not enable a second send while the first is pending.
  if (sendingDraft) return;
  const mine = revision;
  sendingDraft = true;
  draftChanged();
  try {
    await publish('quote', { text: $('draft').value });
    sentRevision = mine;
    if (revision !== mine) notice('上一条已发送，新编辑的内容仍在手写框中。');
  } finally {
    sendingDraft = false;
  }
});
for (const k of ['hello', 'idle'])
  $(k).onclick = async () => {
    const b = $(k);
    b.disabled = true;
    try {
      await publish(k);
    } catch (e) {
      message(e);
    } finally {
      b.disabled = false;
    }
  };
form('art', async () => {
  const f = $('file').files[0];
  if (!f || f.size > 4194304) throw Error('请选择小于或等于 4 MB 的图片');
  await api('artwork', f, true);
  notice('观众屏形象已更新');
});
form('qr', () => publish('qr', { url: $('url').value }));
async function stopMic() {
  const r = recorder;
  if (!r) return;
  manuallyStopping = true;
  if (r.node && r.ws?.readyState === WebSocket.OPEN) {
    await new Promise((resolve) => {
      const t = setTimeout(resolve, 200);
      r.flushed = () => {
        clearTimeout(t);
        resolve();
      };
      r.node.port.postMessage('flush');
    });
    if (r.ws.readyState === WebSocket.OPEN) r.ws.send('end');
  } else r.ws?.close();
  r.media?.getTracks().forEach((t) => t.stop());
  await r.ctx?.close().catch(() => {});
  recorder = undefined;
  $('mic').textContent = '开始收音';
  $('mic').disabled = false;
}
async function startMic() {
  if (!navigator.mediaDevices?.getUserMedia) throw Error('请在本机地址或 HTTPS 控台使用麦克风');
  manuallyStopping = false;
  const r = (recorder = {});
  $('mic').disabled = true;
  try {
    r.media = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
    r.ctx = new AudioContext();
    await r.ctx.resume();
    await r.ctx.audioWorklet.addModule('/pcm-worklet.js');
    r.node = new AudioWorkletNode(r.ctx, 'pcm-16k');
    const muted = r.ctx.createGain();
    muted.gain.value = 0;
    r.node.connect(muted).connect(r.ctx.destination);
    r.ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws/audio');
    r.ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.type === 'error') {
        notice(m.message);
        return;
      }
      if (m.type !== 'ready' || recorder !== r) return;
      r.node.port.onmessage = ({ data }) => {
        if (data === 'flushed') {
          r.flushed?.();
          return;
        }
        if (r.ws.readyState === WebSocket.OPEN) r.ws.send(data);
      };
      r.ctx.createMediaStreamSource(r.media).connect(r.node);
      $('mic').textContent = '暂停收音';
      $('mic').disabled = false;
      notice();
    };
    r.ws.onclose = () => {
      if (recorder === r && !manuallyStopping) {
        notice('收音连接已关闭，可重新开始或手写金句');
        void stopMic();
      }
    };
  } catch (e) {
    await stopMic();
    throw e;
  }
}
$('mic').onclick = () => {
  (recorder ? stopMic() : startMic()).catch(message);
};
draftChanged();
void boot();

let recapRequest=0, earlier=null, newest=null, latestSent=0;
const composingQuotes=new WeakSet();
function clearRecap(){
  recapRequest++;
  earlier=newest=null;
  $('recap-preview').open=false;
  $('recap-text').textContent='';
  $('recap-list').replaceChildren();
  $('recap').hidden=true;
  $('recap-save').disabled=true;
  $('recap-open').hidden=false;
  $('recap-refresh').hidden=true;
  $('recap-new').hidden=true;
  $('recap-status').textContent='';
  $('recap-load').textContent='';
}
function showArrivals(){
  $('recap-new').hidden=$('recap-refresh').hidden || latestSent <= (newest?.version ?? 0);
}
function countQuotes(){
  const list=$('recap-list');
  const checked=list.querySelectorAll('input:checked');
  const texts=[];
  let pending=false, blank=0;
  for(const choice of checked){
    const edit=choice.closest('div').querySelector('textarea');
    if(composingQuotes.has(edit))pending=true;
    else if(edit.value.trim())texts.push(edit.value.trim());
    else blank++;
  }
  // The list is newest first. Read the visible edits again on download, so
  // neither an earlier copy nor an uncommitted candidate can enter the file.
  const body=pending || !texts.length ? '' : texts.reverse().join('\n\n')+'\n';
  $('recap-save').disabled=!body;
  $('recap-status').textContent='已加载 '+list.childElementCount+' 句，已勾选 '+checked.length+' 句。'+
    (blank?'已排除 '+blank+' 句空白内容。':'')+
    (pending?'请先完成选字或取消勾选，再核对下载内容。':'将下载 '+texts.length+' 句。');
  $('recap-text').textContent=$('recap-preview').open ? body : '';
  return body;
}
function recapRow(entry){
  const row=node('div'), choice=node('input'), label=node('label'), edit=node('textarea');
  choice.type='checkbox';
  label.append(choice,document.createTextNode(new Date(entry.at).toLocaleString()));
  edit.rows=2;edit.value=entry.text;edit.maxLength=640;
  edit.autocomplete='off';
  edit.spellcheck=false;
  edit.setAttribute('aria-label','导出副本 '+entry.version);
  choice.onchange=countQuotes;
  edit.addEventListener('compositionstart',()=>{
    composingQuotes.add(edit);
    countQuotes();
  });
  edit.addEventListener('compositionend',()=>{
    composingQuotes.delete(edit);
    countQuotes();
  });
  edit.oninput=event=>{
    if(event.isComposing)composingQuotes.add(edit);
    countQuotes();
  };
  row.append(label,edit);
  return row;
}
async function moreQuotes(refresh=false){
  const request=++recapRequest;
  const anchor=refresh ? newest : null;
  let before=anchor ? null : earlier;
  const list=$('recap-list');
  $('recap-open').hidden=true;
  $('recap').hidden=false;
  $('recap-refresh').disabled=$('recap-more').disabled=true;
  $('recap-load').textContent='正在读取…';
  try{
    // Collect a complete run back to the newest already visible version. On
    // failure, do not move either cursor or recreate any edited textarea.
    const fresh=[];
    for(;;){
      const page=await api('sent-quotes'+(before?'?before='+before:''));
      if(request!==recapRequest)return;
      if(!anchor){
        fresh.push(...page.items);
        before=page.next;
        break;
      }
      const index=page.items.findIndex(item=>item.version===anchor.version && item.at===anchor.at);
      if(index>=0){
        fresh.push(...page.items.slice(0,index));
        break;
      }
      if(!page.next || page.next<=anchor.version || (before && page.next>=before)){
        $('recap-load').textContent='未能对齐原记录。请先下载已核对的副本，再重新打开列表。';
        return;
      }
      fresh.push(...page.items);
      before=page.next;
    }
    const fragment=document.createDocumentFragment();
    for(const entry of fresh)fragment.append(recapRow(entry));
    if(anchor){
      list.prepend(fragment);
      if(fresh.length)list.scrollTop=0;
    }else{
      list.append(fragment);
      earlier=before;
    }
    if(fresh.length && (!newest || anchor)){
      newest={version:fresh[0].version,at:fresh[0].at};
    }
    $('recap-more').hidden=earlier===null;
    $('recap-refresh').hidden=false;
    showArrivals();
    countQuotes();
    $('recap-load').textContent=!list.childElementCount?'还没有已发送的金句。':
      refresh?(fresh.length?'新增 '+fresh.length+' 句，均未勾选。':'没有更新的记录。'):'';
  }catch{
    if(request===recapRequest){
      $('recap-load').textContent='读取失败，已保留当前选择和修改。请重新登录或重试。';
      if($('recap-refresh').hidden)$('recap-more').hidden=false;
    }
  }finally{
    if(request===recapRequest)$('recap-more').disabled=$('recap-refresh').disabled=false;
  }
}
$('recap-open').onclick=$('recap-more').onclick=()=>moreQuotes();
$('recap-refresh').onclick=()=>moreQuotes(true);
$('recap-close').onclick=clearRecap;
$('history').parentElement.ontoggle=e=>{if(e.target===e.currentTarget && !e.target.open)clearRecap()};
$('recap-preview').ontoggle=()=>{if(!$('recap').hidden)countQuotes()};
$('recap-save').onclick=()=>{
  const body=countQuotes();
  if(!body)return;
  const link=node('a');
  link.href=URL.createObjectURL(new Blob([body],{type:'text/plain;charset=utf-8'}));
  link.download='selected-quotes.txt';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
};
window.addEventListener('pagehide',clearRecap);

$('artwork-reset').onclick=async()=>{
  const previous=stage?.screen.artwork;
  if(!previous || !confirm('所有观众屏将切回默认形象，当前金句继续显示。确定切换？'))return;
  try{
    await api('artwork/reset',{previous});
    $('file').value='';
    notice('已切回默认形象');
  }catch(e){message(e)}
  await reload();
};
