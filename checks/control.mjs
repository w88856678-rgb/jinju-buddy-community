// Run with a local Playwright installation and Chromium. Uses only a temporary, fictional show.
import {createRequire} from 'node:module';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {createDesk} from '../server/service.js';
const {chromium}=createRequire(import.meta.url)('playwright');
const dir=await mkdtemp(join(tmpdir(),'quote-preview-'));
const desk=createDesk({dir,adapter:{}});
desk.server.listen(0,'127.0.0.1');
await once(desk.server,'listening');
const base='http://127.0.0.1:'+desk.server.address().port;
let browser;
try {
  browser=await chromium.launch({executablePath:process.env.TEST_CHROMIUM || undefined});
  const ctx=await browser.newContext({reducedMotion:'reduce'});
  ctx.setDefaultTimeout(5500);
  const control=await ctx.newPage();
  const screen=await ctx.newPage();
  const errors=[];
  for(const p of [control,screen])p.on('pageerror',e=>errors.push(e.message));
  const el=id=>control.locator('#'+id);
  // Hold the reconnect snapshot while the live socket delivers a new screen
  // count and a ratio update. The marker lets us wait for the late render.
  let releaseDesk, reads=0;
  const delayedDesk=new Promise(resolve=>{releaseDesk=resolve;});
  await control.route('**/api/desk', async route=>{
    if (++reads!==2) return route.continue();
    const response=await route.fetch();
    const snapshot=await response.json();
    await control.evaluate(()=>{window.snapshotReady=true;});
    await delayedDesk;
    await route.fulfill({response,json:{...snapshot,count:42}});
  });
  const switchRatio=async ratio=>{
    const response=await fetch(base+'/api/ratio',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ratio}),
    });
    assert.ok(response.ok);
    await control.waitForFunction(r=>document.querySelector('#ratio').value===r,ratio);
  };
  try {
    await control.goto(base+'/control');
    await control.waitForFunction(()=>window.snapshotReady);
    await screen.goto(base+'/stage');
    await control.waitForFunction(()=>document.querySelector('#presence').textContent==='1 / 1 屏回执');
    await switchRatio('16:9');
  } finally {
    releaseDesk();
  }
  await control.waitForFunction(()=>document.querySelector('#count').textContent==='42');
  assert.equal(await el('presence').textContent(),'1 / 1 屏回执');
  assert.equal(await el('ratio').inputValue(),'16:9');
  await control.unroute('**/api/desk');
  await switchRatio('default');
  console.log('Delayed refresh preserved live acknowledgments and ratio.');
  const ratio=async(target,width)=>{
    await target.waitForFunction(r=>{
      const e=document.querySelector('#scene').getBoundingClientRect();
      return Math.abs(e.width/e.height-r)<0.02;
    },width);
  };
  await ratio(screen,4);
  await control.locator('#display-settings summary').click();
  await el('ratio').selectOption('16:9');
  await control.waitForFunction(()=>{const box=document.querySelector('iframe').getBoundingClientRect();return box.height>box.width/2});
  await ratio(screen,4);
  await el('ratio-reset').click();
  assert.equal(await el('ratio').inputValue(),'default');
  await el('ratio').selectOption('16:9');
  await el('ratio-apply').click();
  await ratio(screen,16/9);
  await screen.reload();
  await ratio(screen,16/9);
  // Simulate a second projector tab that has rendered while hidden.
  const second = await ctx.newPage();
  second.on('pageerror', e => errors.push(e.message));
  await second.addInitScript(() => {
    window.hiddenForTest = true;
    Object.defineProperty(document, 'hidden', {get: () => window.hiddenForTest});
    const Socket = window.WebSocket;
    window.WebSocket = class extends Socket {
      constructor(...args) {
        super(...args);
        window.projector = this;
        window.sessions = (window.sessions || 0) + 1;
      }
    };
  });
  const setHidden = hidden => second.evaluate(value => {
    window.hiddenForTest = value;
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
  const frames = () => second.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))));
  const presence = text => control.waitForFunction(
    expected => document.querySelector('#presence').textContent === expected, text,
  );
  await second.goto(base + '/stage');
  await presence('1 / 2 屏回执');
  for (const line of ['水面上的纸船', '风里的纸飞机']) {
    await el('draft').fill(line);
    await el('publish').click();
    await screen.getByText(line, {exact:true}).waitFor();
    await second.getByText(line, {exact:true}).waitFor();
    await frames();
    await presence('1 / 2 屏回执');
  }
  await setHidden(false);
  await presence('2 / 2 屏回执');
  await setHidden(true);
  await second.evaluate(() => window.projector.close());
  await second.waitForFunction(() => window.sessions > 1 && window.projector.readyState === 1);
  await frames();
  await presence('1 / 2 屏回执');
  await setHidden(false);
  await presence('2 / 2 屏回执');
  assert.equal(await second.locator('#lines').innerText(), '风里的纸飞机');
  // Simulate timers suspended in a background tab past the quote deadline.
  await setHidden(true);
  await second.evaluate(() => window.projector.close());
  await second.waitForFunction(() => window.sessions > 2 && window.projector.readyState === 1);
  await frames();
  await presence('1 / 2 屏回执');
  await second.evaluate(() => {
    const now = performance.now.bind(performance);
    performance.now = () => now() + 11000;
  });
  await setHidden(false);
  await frames();
  assert.equal(await second.locator('#lines').innerText(), '');
  assert.equal((await (await fetch(base + '/api/desk')).json()).ack, 1);
  await second.close();
  await presence('1 / 1 屏回执');
  console.log('Hidden projector, latest scene, reconnect and visibility acknowledgments passed.');
  await screen.setViewportSize({width:375,height:700});
  await ratio(screen,16/9);
  const rect=await screen.locator('.quote div').last().evaluate(e=>[e.scrollWidth,e.clientWidth]);
  assert.ok(rect[0]<=rect[1]+1);
  await control.getByText('上屏记录',{exact:true}).click();
  await el('recap-open').click();
  const rows=el('recap-list');
  await rows.locator('textarea').first().waitFor();
  assert.ok(await el('recap-save').isDisabled());
  await rows.locator('input').first().check();
  await rows.locator('textarea').first().fill('纸飞机');
  await rows.locator('input').last().check();
  const [dl]=await Promise.all([control.waitForEvent('download'),el('recap-save').click()]);
  assert.equal(await readFile(await dl.path(),'utf8'),'水面上的纸船\n\n纸飞机\n');
  await el('recap-close').click();
  assert.equal(await rows.locator('input').count(),0);
  assert.equal((await (await fetch(base+'/api/sent-quotes')).json()).items[0].text,'风里的纸飞机');
  assert.deepEqual(errors,[]);
  console.log('Preview, ratio, resize and local recap passed.');
  await el('draft').fill('还在修改的草稿');
  await el('source').fill('小桥边的纸船顺流而下。');
  await control.locator('#paste button').first().click();
  const pick = control.locator('#cards button').first();
  control.once('dialog', d => d.dismiss());
  await pick.click();
  assert.equal(await el('draft').inputValue(), '还在修改的草稿');
  control.once('dialog', d => d.accept());
  await pick.click();
  assert.equal(await el('draft').inputValue(), '小桥边的纸船顺流而下。');

  let unblock;
  const gate = new Promise(resolve => { unblock = resolve; });
  const pending = control.waitForRequest('**/api/publish');
  let requests = 0;
  await control.route('**/api/publish', async route => {
    requests++;
    if (requests === 1) await gate;
    await route.continue();
  });
  try {
    await el('publish').click();
    await pending;
    await el('draft').fill('下一站是花园');
    assert.ok(await el('publish').isDisabled());
    await el('manual').evaluate(form => form.requestSubmit());
    assert.ok(await el('publish').isDisabled());
  } finally {
    unblock();
  }
  await control.waitForFunction(() => !document.querySelector('#publish').disabled);
  assert.equal(requests, 1);
  assert.equal(await el('draft').inputValue(), '下一站是花园');
  assert.match(await el('notice').textContent(), /上一条已发送/);
  control.once('dialog', d => d.dismiss());
  await pick.click();
  assert.equal(await el('draft').inputValue(), '下一站是花园');
  await el('publish').click();
  await control.waitForFunction(() => !document.querySelector('#publish').disabled);
  assert.equal(requests, 2);
  const latest = await (await fetch(base + '/api/sent-quotes')).json();
  assert.deepEqual(latest.items.slice(0,2).map(item => item.text), ['下一站是花园','小桥边的纸船顺流而下。']);
  await pick.click();
  assert.equal(await el('draft').inputValue(), '小桥边的纸船顺流而下。');
  await control.unroute('**/api/publish');
  await control.route('**/api/publish', route => route.fulfill({status:503, json:{error:'模拟失败'}}));
  await el('publish').click();
  await control.waitForFunction(() => !document.querySelector('#publish').disabled);
  assert.equal(await el('draft').inputValue(), '小桥边的纸船顺流而下。');
  assert.deepEqual(errors, []);
  console.log('Draft replacement, edits while pending, ordering and failed publish passed.');
} finally{
  await browser?.close();
  await desk.close();
  await rm(dir,{recursive:true,force:true});
}
