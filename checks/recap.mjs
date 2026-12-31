// Exercise the export panel on a temporary desk with fictional text only.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDesk} from '../server/service.js';

const {chromium} = createRequire(import.meta.url)('playwright');
const dir = await mkdtemp(join(tmpdir(), 'recap-'));
const desk = createDesk({dir, adapter:{}});
let browser;
try {
  desk.server.listen(0, '127.0.0.1');
  await once(desk.server, 'listening');
  const base = 'http://127.0.0.1:' + desk.server.address().port;
  const publish = async text => {
    const res = await fetch(base + '/api/publish', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({kind:'quote', id:randomUUID(), text}),
    });
    assert.ok(res.ok);
  };
  browser = await chromium.launch({executablePath:process.env.TEST_CHROMIUM || undefined});
  const page = await browser.newPage({viewport:{width:375, height:800}});
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const get = key => page.locator('#recap-' + key);
  const rows = get('list').locator('textarea');
  const checks = get('list').locator('input');
  const values = () => rows.evaluateAll(nodes => nodes.map(node => node.value));
  const waitForCount = count => page.waitForFunction(
    expected => document.querySelector('#recap-list').childElementCount === expected, count);
  const download = async () => {
    const [file] = await Promise.all([page.waitForEvent('download'), get('save').click()]);
    return readFile(await file.path(), 'utf8');
  };
  for (let i=1; i<=51; i++) await publish('纸船' + i);
  await page.goto(base + '/control');
  await page.getByText('上屏记录', {exact:true}).click();
  await get('open').click();
  await waitForCount(50);
  await checks.first().check();
  await rows.first().fill('已修改的副本');
  await rows.nth(1).fill('未勾选的修改');
  const original = await values();
  for (let i=52; i<=103; i++) await publish('纸船' + i);
  await get('new').waitFor();

  // Interrupt the second page. Partial reads must not change the list or cursor.
  const older = '**/api/sent-quotes?before=*';
  await page.route(older, route => route.fulfill({status:503, json:{error:'模拟中断'}}));
  await get('refresh').click();
  await get('load').getByText(/读取失败/).waitFor();
  assert.deepEqual(await values(), original);
  await rows.first().fill('保留修改');
  assert.match(await get('load').textContent(), /读取失败/);
  assert.equal(await download(), '保留修改\n');
  await page.unroute(older);
  await get('refresh').click();
  await waitForCount(102);
  await get('new').waitFor({state:'hidden'});
  assert.equal(await checks.first().isChecked(), false);
  assert.equal(await checks.nth(52).isChecked(), true);
  assert.equal(await rows.nth(53).inputValue(), '未勾选的修改');
  await get('more').click();
  await waitForCount(103);
  await get('refresh').click();
  await get('load').getByText(/没有更新/).waitFor();
  const expected = Array.from({length:103}, (_, i) => '纸船' + (103-i));
  expected[52] = '保留修改';
  expected[53] = '未勾选的修改';
  assert.deepEqual(await values(), expected);
  await checks.first().check();
  await checks.last().check();
  assert.equal(await download(), '纸船1\n\n保留修改\n\n纸船103\n');

  // Only the checked, nonblank edits appear in the oldest-first text file.
  const preview = get('preview').locator('summary');
  await preview.click();
  await get('text').waitFor();
  assert.equal(await get('text').textContent(), await download());
  await rows.first().fill('   ');
  assert.match(await get('status').textContent(), /已排除 1 句/);
  assert.equal(await get('text').textContent(), '纸船1\n\n保留修改\n');
  await rows.last().evaluate(edit => {
    edit.dispatchEvent(new CompositionEvent('compositionstart', {bubbles:true}));
    edit.value = 'hou';
    edit.dispatchEvent(new InputEvent('input', {isComposing:true, bubbles:true}));
  });
  assert.ok(await get('save').isDisabled());
  assert.match(await get('status').textContent(), /完成选字/);
  assert.equal(await get('text').textContent(), '');
  await checks.last().uncheck();
  assert.equal(await download(), '保留修改\n');
  await checks.last().check();
  assert.ok(await get('save').isDisabled());
  await rows.last().evaluate(edit => {
    edit.value = '候鸟\n归来';
    edit.dispatchEvent(new CompositionEvent('compositionend', {bubbles:true}));
  });
  const final = '候鸟\n归来\n\n保留修改\n';
  assert.equal(await get('text').textContent(), final);
  assert.equal(await download(), final);
  await preview.click();
  await page.waitForFunction(() => !document.querySelector('#recap-text').textContent);
  assert.equal(await download(), final);
  await preview.click();
  await get('text').waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  // A late response after clearing must never repopulate the export panel.
  await publish('岸边的纸船');
  let resume;
  const hold = new Promise(resolve => { resume=resolve; });
  const latest = '**/api/sent-quotes';
  await page.route(latest, async route => { await hold; await route.continue(); });
  const pending = page.waitForRequest(latest);
  await get('refresh').click();
  await pending;
  await get('close').click();
  const done = page.waitForResponse(latest);
  resume();
  await (await done).finished();
  await page.unroute(latest);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await rows.count(), 0);
  assert.equal(await get('text').textContent(), '');
  assert.equal(await get('preview').evaluate(el => el.open), false);
  assert.ok(await get('save').isDisabled());
  assert.deepEqual(errors, []);
  console.log('Cross-page refresh, failed read, retry, ordering and clearing passed');
} finally {
  await browser?.close();
  await desk.close();
  await rm(dir, {recursive:true, force:true});
}
