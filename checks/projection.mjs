// Local-only test. No real show files or device input are used.
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { createDesk } from '../server/service.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const dir = await mkdtemp(join(tmpdir(), 'desk-ratio-'));
const desk = createDesk({dir, adapter:{}});
desk.server.listen(0, '127.0.0.1');
await once(desk.server, 'listening');
const base = 'http://127.0.0.1:' + desk.server.address().port;
let browser;
try {
  browser = await chromium.launch({executablePath:process.env.TEST_CHROMIUM || undefined});
  const ctx = await browser.newContext({reducedMotion:'reduce', viewport:{width:1360,height:900}});
  ctx.setDefaultTimeout(5000);
  const first = await ctx.newPage(), peer = await ctx.newPage(), stage = await ctx.newPage();
  const errors = [];
  for (const p of [first, peer, stage]) p.on('pageerror', err => errors.push(err.message));
  const ratio = (p, selector, target) => p.waitForFunction(([selector, width]) => {
    const box = document.querySelector(selector)?.getBoundingClientRect();
    return box?.height && Math.abs(box.width / box.height - width) < 0.025;
  }, [selector, target]);
  const check = async (preview, live) => {
    await ratio(first, 'iframe', preview);
    await ratio(first, '#rehearsal-screen', preview);
    await ratio(stage, '#scene', live);
  };
  await stage.goto(base + '/stage');
  for (const p of [first, peer]) {
    await p.goto(base + '/control');
    await p.locator('#display-settings summary').click();
  }
  const lines = ['小河边的风', '屋檐下的雨'];
  const data = lines.map((text, i) => JSON.stringify({
    id:'pond-'+i, speaker:'示例', segment:'开场', segment_order:1, order:i+1,
    lines:[text], match_anchor:text, source_context:text,
  })).join('\n');
  const input = first.locator('#rehearsal-file');
  const select = buffer => input.setInputFiles({name:'demo.jsonl',mimeType:'text/plain',buffer});
  await first.locator('#rehearsal summary').click();
  await select(Buffer.from(data));
  await first.locator('#rehearsal-next').click();
  const preview = first.locator('#rehearsal-screen');
  assert.equal(await preview.innerText(), lines[1]);
  await first.selectOption('#ratio', '16:9');
  await check(16/9, 4);
  await first.click('#ratio-reset');
  await check(4, 4);

  const apply = async value => {
    await peer.selectOption('#ratio', value);
    await peer.click('#ratio-apply');
    await peer.waitForFunction(() => !document.querySelector('#ratio').disabled);
  };
  await first.selectOption('#ratio', '16:9');
  await apply('16:9');
  await check(16/9, 16/9);
  await apply('4:1');
  await check(4, 4);
  assert.equal(await first.locator('#ratio').inputValue(), '4:1');

  await first.selectOption('#ratio', '16:9');
  await apply('default');
  await first.locator('#ratio-note').getByText(/另一控台/).waitFor();
  assert.ok(await first.locator('#ratio-apply').isDisabled());
  await check(16/9, 4);
  await first.locator('#display-settings summary').click();
  await check(4, 4);
  assert.equal(await preview.innerText(), lines[1]);
  const [chooser] = await Promise.all([first.waitForEvent('filechooser'), input.click()]);
  await chooser.setFiles([]);
  assert.equal(await preview.innerText(), lines[1]);
  await select(Buffer.from(data + '\nBROKEN-SYNTHETIC-TEXT'));
  await first.locator('#rehearsal-errors').getByText(/第 3 行/).waitFor();
  assert.match(await first.locator('#rehearsal-status').innerText(), /仍为上次/);
  assert.doesNotMatch(await first.locator('#rehearsal-errors').innerText(), /BROKEN/);
  assert.equal(await preview.innerText(), lines[1]);
  assert.equal(await first.locator('#rehearsal-index').innerText(), '2 / 2');
  await select(Buffer.from(data));
  await preview.getByText(lines[0]).waitFor();
  assert.equal(await input.inputValue(), '');
  assert.equal(await first.locator('#rehearsal-errors').textContent(), '');
  await first.locator('#rehearsal-reset').click();
  assert.equal(await preview.textContent(), '');
  await select(Buffer.from(data));
  await preview.getByText(lines[0]).waitFor();
  await first.locator('#rehearsal summary').click();
  await first.waitForFunction(() => !document.querySelector('#rehearsal-screen').textContent);
  assert.equal(await first.locator('#rehearsal-source').textContent(), '');
  console.log('File cancellation, invalid replacement, same-file retry and clearing passed');
  assert.equal((await (await fetch(base + '/api/screen')).json()).screen.kind, 'idle');
  const wide = 'W'.repeat(15);
  const two = [wide, '纸船'];
  await first.locator('#rehearsal summary').click();
  await select(Buffer.from(JSON.stringify({
    ...JSON.parse(data.split('\n')[0]), lines:two, match_anchor:wide, source_context:wide+'纸船',
  })));
  await preview.locator('div').waitFor();
  assert.equal(await preview.textContent(), two.join('\n'));
  const fits = row => row.evaluate(e => e.scrollWidth <= e.clientWidth + 1);
  assert.ok(await fits(preview.locator('div')));
  await first.fill('#draft', 'i'.repeat(40));
  assert.ok(await first.locator('#publish').isDisabled());
  await first.fill('#draft', two.join('\n'));
  await first.click('#publish');
  await stage.getByText(wide, {exact:true}).waitFor();
  for (const [width,height] of [[1440,900],[375,720],[1024,230]]) {
    await stage.setViewportSize({width,height});
    const rows = stage.locator('#lines .quote div');
    assert.deepEqual(await rows.allTextContents(), two);
    assert.ok(await fits(rows.first()));
    assert.ok(await fits(rows.last()));
    assert.ok(await stage.locator('.quote').evaluate(e => e.scrollHeight <= e.clientHeight + 1));
  }
  assert.equal((await (await fetch(base + '/api/screen')).json()).screen.text, two.join('\n'));
  console.log('Wide unbroken text, explicit breaks and three viewport sizes passed');
  const date = '集合时间2026-12-23';
  await first.fill('#draft', date);
  assert.equal(await first.locator('#fit').textContent(), date);
  await first.click('#publish');
  await stage.getByText(date, {exact:true}).waitFor();
  assert.equal((await (await fetch(base + '/api/screen')).json()).screen.text, date);
  console.log('Numeric date matched across draft, live display and saved text');
  assert.deepEqual(errors, []);
  console.log('Local rehearsal, live ratio updates, cancellation and competing desks passed');
} finally {
  await browser?.close();
  await desk.close();
  await rm(dir, {recursive:true,force:true});
}
