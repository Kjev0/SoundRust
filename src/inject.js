// SoundRust page script: ad-hiding CSS, SoundCloud promo hiding, F1 settings panel (toggles + play color).
(() => {
  const isTop = window.top === window;
  // Logged in, SoundCloud renders pages inside a same-origin iframe (soundcloud.com/n/...): patch that too,
  // but skip third-party (ad/embed) iframes.
  if (!isTop && location.hostname !== 'soundcloud.com') return;

  const store = localStorage;
  let adblock = store.getItem('soundrust.adblock') !== '0';
  let promos = store.getItem('soundrust.promos') !== '0'; // hide SoundCloud's own Go+/Artist Pro upsells
  let play = store.getItem('soundrust.playColor'); // '#rrggbb', or null for SoundCloud's orange
  // `ipc` comes from wry (Windows/Linux) or a WebMessageListener (Android), which may not exist in every frame.
  const sendAdblock = () => window.ipc?.postMessage(adblock ? 'adblock:on' : 'adblock:off');
  if (isTop) sendAdblock();

  // The waveform is drawn on <canvas> with orange stops (255,119,0 / 255,85,0 / 255,51,0),
  // so CSS can't reach it: swap any such orange as it's handed to the canvas.
  const playRgb = () => [1, 3, 5].map((i) => parseInt(play.slice(i, i + 2), 16)).join(',');
  const recolor = (c) => {
    if (!play || typeof c !== 'string') return c;
    const m = c.match(/^rgba?\(\s*255\s*,\s*(\d+)\s*,\s*0\s*(?:,\s*([\d.]+)\s*)?\)$/);
    if (!m || m[1] < 40 || m[1] > 140) return c;
    return `rgba(${playRgb()},${m[2] ?? 1})`;
  };
  // Takes a window so the top page can also patch same-origin iframes the init script didn't reach.
  const patchCanvas = (w) => {
    const ctx2d = w.CanvasRenderingContext2D.prototype;
    if (ctx2d.__soundrust) return;
    ctx2d.__soundrust = true;
    const fillDesc = Object.getOwnPropertyDescriptor(ctx2d, 'fillStyle');
    const addStop = w.CanvasGradient.prototype.addColorStop;
    w.CanvasGradient.prototype.addColorStop = function (offset, color) { return addStop.call(this, offset, recolor(color)); };
    for (const prop of ['fillStyle', 'strokeStyle']) {
      const d = Object.getOwnPropertyDescriptor(ctx2d, prop);
      Object.defineProperty(ctx2d, prop, { ...d, set(v) { d.set.call(this, recolor(v)); } });
    }
    // Waveforms paint the played part over the bars with 'source-atop'. On track pages that part
    // is white, not orange, so the color match above misses it: paint every such fill in the play color.
    const fillRect = ctx2d.fillRect;
    ctx2d.fillRect = function (...args) {
      if (!play || this.globalCompositeOperation !== 'source-atop') return fillRect.apply(this, args);
      const prev = fillDesc.get.call(this);
      fillDesc.set.call(this, play);
      fillRect.apply(this, args);
      fillDesc.set.call(this, prev);
    };
  };
  patchCanvas(window);

  // Volume/bass booster, 100-600%. Every AudioContext gets one chain (bass shelf -> gain) in front of its speakers.
  // SoundCloud plays tracks through its own Web Audio graph (for fades), so its connect() to the speakers is
  // redirected into the chain; a second createMediaElementSource on its element would throw.
  let volume = +store.getItem('soundrust.volume') || 100;
  let bass = +store.getItem('soundrust.bass') || 100;
  const chains = new Map(); // AudioContext -> { shelf, gain }
  const sourced = new WeakSet(); // media elements already fed into an AudioContext
  let ownCtx, lastMedia;
  const applyBoost = () => {
    for (const { shelf, gain } of chains.values()) {
      gain.gain.value = volume / 100;
      shelf.gain.value = 20 * Math.log10(bass / 100); // 600% = +15.6 dB below 120 Hz
    }
  };
  // Tracks SoundCloud plays without Web Audio. An element can never leave a graph once routed, and DRM or
  // cross-origin audio plays silent through one, so only plain blob:/same-origin audio, and only once boosted.
  // shortcut: if SoundCloud later routes an element we routed, its createMediaElementSource throws; fine while
  // it decides fading per session, revisit if tracks stop playing after toggling the boost mid-session.
  const boost = (el) => {
    if (!el || sourced.has(el) || el.mediaKeys || (volume === 100 && bass === 100)) return;
    const src = el.currentSrc;
    if (!src || !(src.startsWith('blob:') || new URL(src).origin === location.origin || el.crossOrigin)) return;
    ownCtx ??= new AudioContext();
    ownCtx.createMediaElementSource(el).connect(ownCtx.destination); // the patched connect inserts the chain
    ownCtx.resume();
  };
  const setBoost = () => { applyBoost(); boost(lastMedia); };
  const patchAudio = (w) => {
    const node = w.AudioNode.prototype;
    if (node.__soundrust) return;
    node.__soundrust = true;
    const { connect, disconnect } = node;
    const chainFor = (ctx) => {
      let c = chains.get(ctx);
      if (!c) {
        c = { shelf: new w.BiquadFilterNode(ctx, { type: 'lowshelf', frequency: 120 }), gain: new w.GainNode(ctx) };
        connect.call(c.shelf, c.gain);
        connect.call(c.gain, ctx.destination);
        chains.set(ctx, c);
        applyBoost();
      }
      return c.shelf;
    };
    // Only live AudioContexts ('baseLatency'), not OfflineAudioContexts used for analysis.
    const speakers = (dest) => dest?.context && dest === dest.context.destination && 'baseLatency' in dest.context;
    node.connect = function (dest, ...rest) {
      return connect.call(this, speakers(dest) ? chainFor(dest.context) : dest, ...rest);
    };
    node.disconnect = function (dest, ...rest) {
      return disconnect.call(this, ...(dest === undefined ? [] : [speakers(dest) ? chainFor(dest.context) : dest]), ...rest);
    };
    const create = w.AudioContext.prototype.createMediaElementSource;
    w.AudioContext.prototype.createMediaElementSource = function (el) {
      const src = create.call(this, el);
      sourced.add(el);
      return src;
    };
    const play = w.HTMLMediaElement.prototype.play;
    w.HTMLMediaElement.prototype.play = function () {
      lastMedia = this;
      // By 'playing', SoundCloud has routed the element (sourced) or a DRM track has its mediaKeys set.
      this.addEventListener('playing', () => boost(this), { once: true });
      return play.call(this);
    };
  };
  patchAudio(window);

  // "Download" in every track's ⋯ menu. Both UIs put a Report link there that carries the track id
  // (content_urn=soundcloud:tracks:<id>), so the item is a restyled copy of it. The file is the stream
  // SoundCloud plays, joined into one file; DRM-encrypted streams are not touched.
  const DL_ICON = '<svg viewBox="0 0 16 16" width="24" height="24" aria-hidden="true"><path fill="currentColor" d="M8 15A7 7 0 108 1a7 7 0 000 14zm3.47-7.53l1.06 1.06L8 13.06 3.47 8.53l1.06-1.06 2.72 2.72V3h1.5v7.19l2.72-2.72z"/></svg>';
  const toast = (doc, text) => {
    let t = doc.getElementById('soundrust-toast');
    if (!t) {
      t = doc.createElement('div');
      t.id = 'soundrust-toast';
      t.setAttribute('role', 'status');
      t.style.cssText = 'position:fixed;left:16px;bottom:72px;z-index:2147483647;padding:10px 14px;border-radius:8px;' +
        'background:#1b1b1b;color:#eee;font:13px/1.4 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.5)';
      doc.documentElement.append(t);
    }
    t.textContent = text;
    clearTimeout(t.__hide);
    t.__hide = setTimeout(() => t.remove(), 5000);
  };
  // The page's own API calls carry its client_id; the login cookie (if any) unlocks the logged-in streams.
  const clientId = () => {
    for (const w of new Set([window, window.top])) {
      for (const e of w.performance.getEntriesByType('resource')) {
        const m = e.name.match(/api-v2\.soundcloud\.com\/.*[?&]client_id=([\w-]+)/);
        if (m) return m[1];
      }
    }
    throw new Error('SoundCloud has not loaded yet, try again in a moment');
  };
  const downloadTrack = async (id, doc) => {
    const cid = clientId();
    const token = document.cookie.match(/(?:^|; )oauth_token=([^;]+)/)?.[1];
    const api = async (url) => {
      const r = await fetch(url + (url.includes('?') ? '&' : '?') + 'client_id=' + cid,
        { headers: token ? { Authorization: 'OAuth ' + token } : {} });
      if (!r.ok) throw new Error('SoundCloud answered ' + r.status);
      return r.json();
    };
    const track = await api(`https://api-v2.soundcloud.com/tracks/${id}`);
    const name = `${track.user?.username} - ${track.title}`.replace(/[\\/:*?"<>|]/g, '_');
    // Best first: highest quality, then MP3 (segments join into a plain .mp3), then a single progressive file.
    // 'audio/mpegurl' is an adaptive master playlist (abr_*), not audio, and opus segments don't join cleanly.
    const mimeOf = (t) => t.format.mime_type.split(';')[0];
    const score = (t) => ({ hq: 8, sq: 4 }[t.quality] || 0) + (mimeOf(t) === 'audio/mpeg') * 2
      + (t.format.protocol === 'progressive');
    const pick = (track.media?.transcodings || [])
      .filter((t) => !t.snipped && ['hls', 'progressive'].includes(t.format.protocol)
        && ['audio/mpeg', 'audio/mp4'].includes(mimeOf(t)))
      .sort((a, b) => score(b) - score(a))[0];
    if (!pick) throw new Error('this track is DRM-protected or a preview, so it cannot be downloaded');
    const { url } = await api(`${pick.url}?track_authorization=${track.track_authorization}`);
    const mime = mimeOf(pick);
    let parts;
    if (pick.format.protocol === 'progressive') {
      toast(doc, `Downloading ${name}…`);
      parts = [await (await fetch(url)).blob()];
    } else {
      const playlist = await (await fetch(url)).text();
      const init = playlist.match(/#EXT-X-MAP:URI="([^"]+)"/)?.[1];
      const urls = (init ? [init] : []).concat(playlist.split('\n').filter((l) => l && !l.startsWith('#')))
        .map((u) => new URL(u, url).href);
      parts = [];
      for (const [i, u] of urls.entries()) {
        toast(doc, `Downloading ${name}… ${Math.round((i / urls.length) * 100)}%`);
        const r = await fetch(u);
        if (!r.ok) throw new Error('a part failed to download (' + r.status + ')');
        parts.push(await r.blob());
      }
    }
    const blob = new Blob(parts, { type: mime });
    const file = name + (mime === 'audio/mpeg' ? '.mp3' : '.m4a');
    if (window.soundrustFiles) {
      // Android: a WebView ignores <a download>, so the app writes the file to Downloads itself.
      const data = await new Promise((ok, fail) => {
        const r = new FileReader();
        r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1));
        r.onerror = () => fail(r.error);
        r.readAsDataURL(blob);
      });
      window.soundrustFiles.postMessage(JSON.stringify({ name: file, mime, data }));
    } else {
      const a = doc.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = file;
      doc.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }
    toast(doc, `Saved ${file} to Downloads`);
  };
  const addDownloadItem = (report, doc) => {
    const list = report.parentElement;
    // Skip if added already, or if SoundCloud offers its own download for this track.
    if (!list || list.querySelector('.soundrust-dl, .sc-button-download, [aria-label^="Download"]')) return;
    const id = report.href.match(/tracks%3A(\d+)/)[1];
    const item = report.cloneNode(true);
    item.classList.add('soundrust-dl');
    item.classList.remove('sc-button-report');
    for (const attr of ['href', 'target', 'rel', 'aria-describedby']) item.removeAttribute(attr);
    item.title = 'Download';
    item.setAttribute('aria-label', 'Download');
    const label = [...item.querySelectorAll('*')].filter((e) => !e.children.length && e.textContent.trim()).pop();
    if (label) label.textContent = 'Download';
    const oldIcon = item.querySelector('svg');
    // In the new UI the Report icon sits in a red box; replace the box so the icon matches the other items.
    (oldIcon?.parentElement.classList.contains('MuiBox-root') ? oldIcon.parentElement : oldIcon)
      ?.replaceWith(Object.assign(doc.createElement('span'), { innerHTML: DL_ICON }).firstChild);
    // Close the menu: the new UI closes on Escape, the classic one when its ⋯ button is clicked again.
    item.addEventListener('click', (e) => {
      e.preventDefault();
      item.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      setTimeout(() => doc.querySelector('.sc-button-more.sc-button-selected')?.click()); // after this click settles
      downloadTrack(id, doc).catch((err) => toast(doc, 'Download failed: ' + err.message));
    });
    report.before(item);
  };
  const REPORT = 'a[href*="content_urn=soundcloud%3Atracks%3A"]';
  const watchMenus = (doc) => {
    if (doc.__soundrustMenus) return;
    doc.__soundrustMenus = true;
    new MutationObserver((records) => {
      for (const r of records) {
        for (const n of r.addedNodes) {
          if (n.nodeType !== 1) continue;
          if (n.matches(REPORT)) addDownloadItem(n, doc);
          else for (const a of n.querySelectorAll(REPORT)) addDownloadItem(a, doc);
        }
      }
    }).observe(doc, { childList: true, subtree: true });
  };
  watchMenus(document);

  const adCss = document.createElement('style');
  adCss.textContent = `
    .sc-promoted, .soundList__item:has(.sc-promoted), [class*="adBanner"], [class*="adSlot"],
    [id^="google_ads"], iframe[src*="doubleclick"], .sidebarModule.ads, .upsellBanner,
    .frame-ads { display: none !important; }`;
  const applyAdCss = () => { adCss.media = adblock ? 'all' : 'not all'; };

  // SoundCloud's own upsells. Class names come from SoundCloud's bundles (classic pages); the logged-in
  // pages (soundcloud.com/n/...) use generated class names, so the last lines match by "upsell" or by link target.
  const PROMO_CSS = `
    .l-product-banners, .banner.m-promotion, .header__upsellWrapper, .header__creatorUpsell,
    .header__creatorUpsellBordered, .header__fanUpsell, .goUpsell, .proUpsell, .upsellContainer,
    .listenConsumerSubUpsell, .playlistConsumerSubUpsell, .fullHero__playerConsumerSubUpsell,
    .nextProTrial, .nextProAnnualPromotionBanner, .nextProReferralBanner, .go99centSalePromotionBanner,
    .studentSalePromotionBanner, .lapsedSubscriptionBanner, .trackMonetizationBanner,
    .trackMonetizationSidebarUpsell, .fakeMonetizationTab__upsell, .moreMenu__proUpsell,
    .profileMenu__partnerOffers, .profileMenu__premium, .quotaMeter__upsellButton, .quotaMeter__upsellText,
    .whyAds__upsell, .widgetCustomization__upsell, .embedPanel__upsellTabLink, .tierIndicator__goPlus,
    .sidebarModule.mobileApps, .mobileApps, iframe[src*="artist-events.soundcloud.com"],
    .sidebarModule:has(iframe[src*="/embeds/credit-tracker"]), iframe[src*="/embeds/credit-tracker"],
    [class*="upsell" i]:not([class*="m-upsell"]), [data-testid*="upsell" i],
    a[href="/go"], a[href^="/go?"], a[href^="/go/"], a[href="/pro"], a[href^="/pro?"], a[href^="/pro/"],
    a[href*="checkout.soundcloud.com"] { display: none !important; }`;

  // The track-page waveform (logged in) is SVG: played bars are a <g> clipped by "#waveform-progress-…-played".
  const playCssText = () => play
    ? `.playbackTimeline__progressBar, .playbackTimeline__progressHandle
         { background-color: ${play} !important; border-color: ${play} !important; }
       g[clip-path$="-played)"] { fill: ${play} !important; }`
    : '';
  const styleText = () => playCssText() + (promos ? PROMO_CSS : '');
  const style = document.createElement('style');
  const frameStyles = new Set(); // copies of `style` the top page put into SoundCloud iframes
  const applyStyle = () => {
    style.textContent = styleText();
    for (const s of frameStyles) {
      if (s.isConnected) s.textContent = style.textContent;
      else frameStyles.delete(s);
    }
  };
  const applyPlay = () => {
    applyStyle();
    window.dispatchEvent(new Event('resize')); // makes SoundCloud redraw waveforms with the new color
  };

  // The panel lives in the top page; other SoundCloud frames pick up its changes through storage events.
  window.addEventListener('storage', (e) => {
    if (e.key === 'soundrust.playColor') { play = e.newValue; applyPlay(); }
    if (e.key === 'soundrust.adblock') { adblock = e.newValue !== '0'; applyAdCss(); }
    if (e.key === 'soundrust.promos') { promos = e.newValue !== '0'; applyStyle(); }
    if (e.key === 'soundrust.volume') { volume = +e.newValue || 100; setBoost(); }
    if (e.key === 'soundrust.bass') { bass = +e.newValue || 100; setBoost(); }
  });
  const injectCss = () => {
    applyAdCss();
    applyPlay();
    document.head.append(adCss, style);
  };

  // F1 pressed while a page iframe has focus: hand it to the top page's panel. Flag keeps it to one listener.
  const forwardF1 = (w) => {
    if (w.__soundrustF1) return;
    w.__soundrustF1 = true;
    w.addEventListener('keydown', (e) => {
      if (e.key !== 'F1') return;
      e.preventDefault();
      window.top.dispatchEvent(new window.top.KeyboardEvent('keydown', { key: 'F1' }));
    }, true);
  };

  if (!isTop) {
    forwardF1(window);
    document.addEventListener('DOMContentLoaded', injectCss);
    return;
  }

  const host = document.createElement('div');
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
    <style>
      .panel { position: fixed; top: 16px; right: 16px; z-index: 2147483647; width: 240px; padding: 14px;
        background: #1b1b1b; color: #eee; font: 13px/1.4 system-ui, sans-serif; border-radius: 8px;
        box-shadow: 0 6px 24px rgba(0,0,0,.5); display: none; }
      .panel.open { display: block; }
      h1 { font-size: 14px; margin: 0 0 10px; }
      label { display: flex; align-items: center; justify-content: space-between; margin: 6px 0; }
      button { width: 100%; margin-top: 6px; padding: 6px; background: #333; color: #eee; border: 1px solid #555;
        border-radius: 4px; cursor: pointer; font: inherit; }
      button:hover { background: #444; }
      button:focus-visible, input:focus-visible { outline: 2px solid #888; }
      .hint { color: #999; font-size: 11px; }
      .range { flex-wrap: wrap; }
      .range input { width: 100%; margin: 4px 0 0; }
    </style>
    <div class="panel" role="dialog" aria-label="SoundRust settings">
      <h1>SoundRust</h1>
      <label>Ad blocker <input type="checkbox" class="ab"></label>
      <div class="hint">Reload (F5) for it to fully apply.</div>
      <label>Hide SoundCloud promos (Go+, Artist Pro) <input type="checkbox" class="promos"></label>
      <label>Play color <input type="color" class="play"></label>
      <button class="reset">Reset to orange</button>
      <label class="range">Volume boost <output class="vol-out"></output>
        <input type="range" class="vol" min="100" max="600" step="10"></label>
      <label class="range">Bass boost <output class="bass-out"></output>
        <input type="range" class="bass" min="100" max="600" step="10"></label>
    </div>`;
  const $ = (s) => root.querySelector(s);
  const panel = $('.panel'), ab = $('.ab'), promosInput = $('.promos'), playInput = $('.play');
  ab.checked = adblock;
  promosInput.checked = promos;
  playInput.value = play || '#ff5500';

  promosInput.onchange = () => {
    promos = promosInput.checked;
    store.setItem('soundrust.promos', promos ? '1' : '0');
    applyStyle();
  };

  ab.onchange = () => {
    adblock = ab.checked;
    store.setItem('soundrust.adblock', adblock ? '1' : '0');
    applyAdCss();
    sendAdblock();
  };
  playInput.oninput = () => {
    play = playInput.value;
    store.setItem('soundrust.playColor', play);
    applyPlay();
  };
  const volInput = $('.vol'), bassInput = $('.bass');
  const showBoost = () => {
    volInput.value = volume;
    bassInput.value = bass;
    $('.vol-out').value = volume + '%';
    $('.bass-out').value = bass + '%';
  };
  showBoost();
  volInput.oninput = bassInput.oninput = () => {
    volume = +volInput.value;
    bass = +bassInput.value;
    store.setItem('soundrust.volume', volume);
    store.setItem('soundrust.bass', bass);
    showBoost();
    setBoost();
  };
  $('.reset').onclick = () => {
    play = null;
    store.removeItem('soundrust.playColor');
    playInput.value = '#ff5500';
    applyPlay();
  };

  // Logged in, track pages render in a same-origin iframe (soundcloud.com/n/...) that WebView2
  // doesn't always run init scripts in, so patch each one as it loads.
  document.addEventListener('load', (e) => {
    if (e.target.tagName !== 'IFRAME') return;
    try {
      const w = e.target.contentWindow;
      patchCanvas(w);
      patchAudio(w);
      watchMenus(w.document);
      forwardF1(w);
      if (!w.document.__soundrustCss && w.document.head) {
        w.document.__soundrustCss = true;
        const s = w.document.createElement('style');
        s.textContent = styleText();
        w.document.head.append(s);
        frameStyles.add(s);
      }
    } catch { /* cross-origin frame: not ours */ }
  }, true);

  window.addEventListener('keydown', (e) => {
    if (e.key !== 'F1') return;
    e.preventDefault();
    panel.classList.toggle('open');
  }, true);

  document.addEventListener('DOMContentLoaded', () => {
    injectCss();
    document.documentElement.append(host);
  });
})();
