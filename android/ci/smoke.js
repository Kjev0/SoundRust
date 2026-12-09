// CI smoke test: drives the SoundRust WebView over DevTools (port 9222, forwarded by smoke.sh), screenshots via adb.
const { execSync } = require('child_process');
const fs = require('fs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (name) => fs.writeFileSync(`shots/${name}.png`, execSync('adb exec-out screencap -p'));

(async () => {
  const page = (await (await fetch('http://127.0.0.1:9222/json')).json()).find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const pending = new Map();
  ws.onmessage = (m) => {
    const r = JSON.parse(m.data);
    if (pending.has(r.id)) { pending.get(r.id)(r); pending.delete(r.id); }
  };
  const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    return r.result?.exceptionDetails ? 'EXC ' + r.result.exceptionDetails.exception?.description : r.result?.result?.value;
  };
  const log = async (label, expr) => console.log(label + ':', JSON.stringify(await ev(expr)));

  await log('start', `({ url: location.href, ua: navigator.userAgent, ipc: typeof window.ipc, files: typeof window.soundrustFiles })`);
  await ev(`document.querySelector('#onetrust-reject-all-handler')?.click()`);
  await ev(`dispatchEvent(new KeyboardEvent('keydown', { key: 'F1' }))`);
  await sleep(1000);
  shot('2-panel');
  await ev(`dispatchEvent(new KeyboardEvent('keydown', { key: 'F1' }))`);

  await send('Page.navigate', { url: 'https://soundcloud.com/forss/flickermood' });
  await sleep(15000);
  shot('3-track');
  await log('track page', `({ url: location.href, report: document.querySelectorAll('a[href*="report-content"]').length,
    more: [...document.querySelectorAll('button, [role=button]')].filter((b) => /more/i.test((b.getAttribute('aria-label') || '') + b.title + b.className)).map((b) => b.outerHTML.slice(0, 200)).slice(0, 5) })`);
  await ev(`[...document.querySelectorAll('button, [role=button]')].find((b) => /more/i.test((b.getAttribute('aria-label') || '') + b.title + b.className) && b.offsetParent && !b.disabled)?.click()`);
  await sleep(2000);
  shot('4-menu');
  await log('menu', `({ download: !!document.querySelector('.soundrust-dl'), menus: [...document.querySelectorAll('[role=menu], .dropdownMenu, .moreActions')].map((m) => m.innerText.slice(0, 200)) })`);
  await ev(`document.querySelector('.soundrust-dl')?.click()`);
  for (let i = 0; i < 40; i++) {
    await sleep(1000);
    const t = await ev(`document.getElementById('soundrust-toast')?.textContent || ''`);
    if (/Saved|failed/.test(t)) { console.log('toast:', t); break; }
  }
  await sleep(3000);
  shot('5-after-download');
  ws.close();
})();
