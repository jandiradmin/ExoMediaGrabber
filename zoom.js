// Увеличение картинок: наведите мышь на миниатюру — рядом появится большая версия, если она есть.
// На миниатюре — кнопки, те же действия с клавиатуры: S — скачать, O — открыть, C — копировать фото (Shift+C — ссылку), Esc — закрыть.
(() => {
  if (window.__mgZoom) return;
  window.__mgZoom = true;

  let cfg = mgMerge('zoom');
  chrome.storage.local.get('zoom').then((r) => { cfg = mgMerge('zoom', r.zoom); }).catch(() => {});
  chrome.storage.onChanged.addListener((c) => { if (c.zoom) { cfg = mgMerge('zoom', c.zoom.newValue); if (!active() && !saying) hide(); } });

  // Сайт — адрес верхней страницы вкладки, даже если мы во фрейме
  const site = (() => {
    try { const a = location.ancestorOrigins; return new URL(a?.length ? a[a.length - 1] : location.href).hostname; } catch { return ''; }
  })();
  const active = () => cfg.on && !cfg.hosts.some((h) => site === h || site.endsWith(`.${h}`));

  // ---- откуда взять большую версию
  const abs = (u) => { try { const x = new URL(u, document.baseURI); return /^(https?|blob|data):$/.test(x.protocol) ? x.href : ''; } catch { return ''; } };
  const IMG_FILE = /\.(jpe?g|png|webp|avif|gif|bmp)$/i;

  // Адрес миниатюры → адрес оригинала. host — на каких серверах работает правило
  const RULES = [
    [/(media-amazon|images-amazon|ssl-images-amazon)\.com$/, (u) => u.replace(/\._[^/]+_(?=\.\w+$)/, '')],
    [/(googleusercontent|ggpht)\.com$/, (u) => u.replace(/=([swh]\d+[^/=]*)$/, '=s0')],
    [/(ytimg|youtube)\.com$/, (u) => u.replace(/\/(hq720|(mq|hq|sd|maxres)?default|hq\d)(_\w+)?\.(jpg|webp)(\?.*)?$/, '/maxresdefault.$4')],
    [/twimg\.com$/, (u) => u.replace(/([?&]name=)\w+/, '$1orig').replace(/(profile_images\/.+)_(normal|bigger|mini|x96|\d+x\d+)(\.\w+)$/, '$1$3')],
    [/pinimg\.com$/, (u) => u.replace(/\/\d+x\d*(_RS)?\//, '/originals/')],
    [/^preview\.redd\.it$/, (u) => u.replace(/^https:\/\/preview\.redd\.it\/(?:.*-)?([a-z0-9]+\.\w+)\?.*$/, 'https://i.redd.it/$1')],
    [/wikimedia\.org$/, (u) => u.replace(/^https:\/\/[^/]+(\/.+?)\/thumb(\/.+\.(?:jpe?g|png|gif|webp))\/[^/?]+(\?.*)?$/i, 'https://upload.wikimedia.org$1$2')],
    [/ebayimg\.com$/, (u) => u.replace(/\/s-l\d+\./, '/s-l1600.')],
    [/etsystatic\.com$/, (u) => u.replace(/\/il_\d+x(\d+|N)\./, '/il_fullxfull.')],
    [/(alicdn|aliexpress-media)\.com$/, (u) => u.replace(/(\.(?:jpe?g|png|webp))_.+$/i, '$1')],
    [/walmartimages\.com$/, (u) => u.replace(/\?.*$/, '')],
    [/(cdn\.shopify\.com|\.myshopify\.com)$/, (u) => u.replace(/_(\d+x\d*|x\d+|pico|icon|thumb|small|compact|medium|large|grande)(_crop_\w+)?(@\dx)?(?=\.\w+(\?|$))/, '').replace(/([?&])(width|height|crop)=[^&]*/g, '$1')],
    [/^i\.imgur\.com$/, (u) => u.replace(/\/(\w{7})[sbtmlgh](\.\w+)/, '/$1$2')],
    [/staticflickr\.com$/, (u) => u.replace(/(_[a-z0-9]{10})(_[sqtmnwzc])?(\.jpg)$/i, '$1_b$3')],
    [/avatars\.githubusercontent\.com$/, (u) => u.replace(/([?&]s=)\d+/, '$1460')],
    [/(^|\.)(images\.unsplash|images\.pexels)\.com$/, (u) => u.replace(/\?.*$/, '?w=2400')],
    // WordPress и другие: photo-300x200.jpg → photo.jpg
    [/./, (u) => u.replace(/-\d{2,4}x\d{2,4}(?=\.(jpe?g|png|webp)(\?|$))/i, '')],
  ];
  function originals(url) {
    let host; try { host = new URL(url).hostname; } catch { return []; }
    return RULES.filter(([re]) => re.test(host)).map(([, fn]) => fn(url)).filter((u) => u !== url);
  }

  function bestFromSrcset(srcset) {
    let best = '', top = 0;
    for (const part of (srcset || '').split(/,\s+/)) {
      const [u, d = '1x'] = part.trim().split(/\s+/);
      const n = (parseFloat(d) || 1) * (d.endsWith('w') ? 1 : 1000);
      if (u && n > top) { top = n; best = u; }
    }
    return best;
  }
  const ATTRS = ['data-old-hires', 'data-zoom-image', 'data-full', 'data-full-src', 'data-large', 'data-large-src', 'data-hi-res',
    'data-original', 'data-src', 'data-lazy-src'];

  // Кандидаты, от лучших к худшим; грузим по очереди, пока не найдётся картинка крупнее миниатюры
  function candidates(t) {
    const list = [];
    const a = t.el.closest?.('a[href]');
    if (a) {
      try {
        const u = new URL(a.href);
        const q = /(^|\.)google\./.test(u.hostname) && u.searchParams.get('imgurl'); // поиск картинок Google
        if (q) list.push(q);
        if (IMG_FILE.test(u.pathname) && !/\/(wiki|File:)/.test(u.pathname)) list.push(a.href);
      } catch { /* не адрес */ }
    }
    const own = [];
    if (t.img) {
      try { // Amazon: { адрес: [ширина, высота], … }
        const d = Object.entries(JSON.parse(t.img.getAttribute('data-a-dynamic-image') || '{}')).sort((x, y) => y[1][0] - x[1][0])[0];
        if (d) own.push(d[0]);
      } catch { /* noop */ }
      for (const n of ATTRS) own.push(t.img.getAttribute(n));
      own.push(bestFromSrcset(t.img.srcset || t.img.getAttribute('data-srcset')));
      for (const s of t.img.parentElement?.localName === 'picture' ? t.img.parentElement.querySelectorAll('source') : []) own.push(bestFromSrcset(s.srcset));
    }
    own.push(t.src);
    const full = own.filter(Boolean).map(abs).filter(Boolean);
    for (const u of full) list.push(...originals(u));
    list.push(...full);
    const ok = (l) => [...new Set(l.map(abs).filter((u) => u && !/^data:image\/svg|\.svg(\?|$)/i.test(u)))].slice(0, 12);
    return { list: ok(list), quick: ok(full)[0] };
  }

  const load = (url) => new Promise((ok) => {
    const i = new Image();
    const done = (r) => { clearTimeout(timer); ok(r); };
    const timer = setTimeout(() => done(null), 10000);
    i.onload = () => done(i.naturalWidth > 1 ? { url, w: i.naturalWidth, h: i.naturalHeight } : null);
    i.onerror = () => done(null);
    i.src = url;
  });
  const found = new Map(); // ширина и кандидаты → большая версия (или null)
  // onBig зовётся по мере загрузки: сначала то, что сайт уже держит под рукой, потом оригинал
  async function findBig(t, stop, onBig) {
    const { list, quick } = candidates(t);
    const key = `${Math.round(t.w)}|${list.join('|')}`;
    if (found.has(key)) { if (found.get(key)) onBig(found.get(key)); return; }
    // «нет картинки» у YouTube и других — маленькая заглушка, поэтому сравниваем размер
    const fits = (r) => r && r.w > t.w * 1.25 && r.h > t.h * 1.1;
    let big = null;
    if (quick && quick !== list[0]) load(quick).then((r) => { if (!big && !stop() && fits(r)) onBig(r); });
    for (const url of list) {
      const r = await load(url);
      if (fits(r)) { big = r; break; }
      if (stop()) return;
    }
    if (found.size > 500) found.clear();
    found.set(key, big);
    if (big && !stop()) onBig(big);
  }

  // ---- картинка под курсором: <img> или фон блока, в том числе под прозрачными слоями сайта
  function thumbAt(x, y, path) {
    const list = document.elementsFromPoint(x, y);
    const deep = path?.[0];
    if (deep?.localName === 'img' && !list.includes(deep)) list.unshift(deep); // внутри веб-компонента
    for (const el of list.slice(0, 12)) {
      if (el === host || el === bar) continue;
      if (el.localName === 'video' || el === document.body || el === document.documentElement) return null;
      const cs = getComputedStyle(el);
      let src = '', img = null;
      if (el.localName === 'img') { img = el; src = el.currentSrc || el.src; } else {
        const m = /url\(\s*(['"]?)(.*?)\1\s*\)/.exec(cs.backgroundImage);
        if (m && /cover|contain|%|auto/.test(cs.backgroundSize) && !/repeat-[xy]/.test(cs.backgroundRepeat)) src = m[2];
      }
      if (src && !/^data:image\/svg|\.svg(\?|$)/i.test(src)) {
        const r = el.getBoundingClientRect();
        // значки и картинки почти на весь экран не увеличиваем
        if (r.width >= 40 && r.height >= 40 && r.width * r.height < innerWidth * innerHeight * 0.5) return { el, img, src: abs(src), w: r.width, h: r.height };
        if (img) return null;
      }
      // картинка с pointer-events: none (мышь видит только ссылку вокруг) в список не попадает — ищем внутри
      const w = el.clientWidth * el.clientHeight;
      if (!img && !src && w && w < innerWidth * innerHeight * 0.5) {
        for (const i of [...el.querySelectorAll('img')].slice(0, 20)) {
          const r = i.getBoundingClientRect();
          if (x < r.left || x > r.right || y < r.top || y > r.bottom || r.width < 40 || r.height < 40) continue;
          const c = getComputedStyle(i);
          const u = i.currentSrc || i.src;
          if (c.pointerEvents === 'none' && c.visibility === 'visible' && Number(c.opacity) > 0.1 && u && !/^data:image\/svg|\.svg(\?|$)/i.test(u)) return { el: i, img: i, src: abs(u), w: r.width, h: r.height };
        }
      }
      const alpha = /rgba?\([^)]*?(?:,\s*([\d.]+))?\)$/.exec(cs.backgroundColor);
      const opaque = cs.backgroundColor.startsWith('rgb(') || Number(alpha?.[1]) > 0.6;
      if (opaque && Number(cs.opacity) > 0.6) return null; // картинку закрывает что-то непрозрачное
    }
    return null;
  }

  // ---- окно с картинкой (мышь проходит сквозь него) и панель кнопок на миниатюре
  const mk = (css) => { const d = document.createElement('div'); d.style.cssText = `all:initial;position:fixed;z-index:2147483646;display:none;${css}`; return d; };
  const host = mk('pointer-events:none;');
  const view = host.attachShadow({ mode: 'closed' });
  view.innerHTML = `<style>
      .box { box-sizing:border-box; padding:6px; border-radius:12px; background:#fff; color:#33333c; box-shadow:0 4px 28px rgba(0,0,0,.4); font:500 12px/18px system-ui,-apple-system,sans-serif; }
      @media (prefers-color-scheme: dark) { .box { background:#1c1c22; color:#d8d8e0; } }
      img { display:block; border-radius:7px; object-fit:contain; }
      .cap { display:flex; gap:14px; justify-content:space-between; padding:5px 3px 0; height:18px; }
      .cap span { white-space:nowrap; } .name { overflow:hidden; text-overflow:ellipsis; }
    </style><div class="box"><img alt=""><div class="cap"><span class="name"></span><span class="size"></span></div></div>`;
  const pic = view.querySelector('img');

  const bar = mk('');
  const tools = bar.attachShadow({ mode: 'closed' });
  const svg = (d) => `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  tools.innerHTML = `<style>
      .bar { display:flex; gap:2px; width:max-content; padding:3px; border-radius:8px; background:rgba(20,20,26,.78); box-shadow:0 1px 6px rgba(0,0,0,.35); }
      button { all:unset; box-sizing:border-box; width:24px; height:24px; display:grid; place-items:center; cursor:pointer; border-radius:6px; color:#fff; }
      button:hover { background:#5b5bd6; }
      .small button:not([data-a=dl], [data-a=off]) { display:none; }
      [data-a=off] { margin-left:5px; position:relative; }
      [data-a=off]::before { content:''; position:absolute; left:-4px; top:4px; bottom:4px; width:1px; background:rgba(255,255,255,.35); }
      [data-a=off]:hover { background:#d43c3c; }
      .t { position:absolute; bottom:calc(100% + 5px); left:0; white-space:nowrap; padding:5px 9px; border-radius:7px; background:rgba(20,20,26,.92); color:#fff; font:500 12px system-ui,-apple-system,sans-serif; display:none; }
    </style><div class="bar">
      <button data-a="dl" aria-label="Скачать картинку (S)">${svg('<path d="M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 20h14"/>')}</button>
      <button data-a="open" aria-label="Открыть в новой вкладке (O)">${svg('<path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>')}</button>
      <button data-a="copy" aria-label="Копировать фото (C), ссылку (Shift+C)">${svg('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3"/>')}</button>
      <button data-a="off" aria-label="Отключить на этом сайте">${svg('<path d="M6 6l12 12M18 6L6 18"/>')}</button>
    </div><div class="t"></div>`;
  mgTr(tools);
  const tip = tools.querySelector('.t');

  let cur = null;   // миниатюра под мышью
  let shown = null; // { url, w, h, name } — что сейчас увеличено
  let seq = 0, waitTimer, tipTimer, saying = false;

  function hide() {
    seq++;
    clearTimeout(waitTimer);
    cur = shown = null;
    saying = false;
    host.style.display = bar.style.display = tip.style.display = 'none';
    pic.removeAttribute('src');
  }

  const nameOf = (t) => {
    const a = t.el.closest?.('a');
    return (t.img?.alt || t.el.title || t.el.ariaLabel || a?.title || a?.ariaLabel || '').trim().replace(/\s+/g, ' ');
  };

  function show(t, big) {
    const r = t.el.getBoundingClientRect();
    const gap = 12, edge = 8, padW = 12, padH = 12 + 23;
    // сторона, с которой картинка поместится крупнее
    const sides = [['right', innerWidth - r.right, innerHeight], ['left', r.left, innerHeight], ['bottom', innerWidth, innerHeight - r.bottom], ['top', innerWidth, r.top]]
      .map(([side, w, h]) => {
        const across = side === 'right' || side === 'left';
        const k = Math.min(1, (w - padW - edge - (across ? gap : edge)) / big.w, (h - padH - edge - (across ? edge : gap)) / big.h);
        return { side, k };
      }).sort((x, y) => y.k - x.k);
    const { side, k } = sides[0];
    const w = Math.round(big.w * k), h = Math.round(big.h * k);
    if (k <= 0 || w < t.w * 1.15) return; // места почти нет — увеличения не получится
    const W = w + padW, H = h + padH;
    const clamp = (v, size, all) => Math.max(edge, Math.min(all - size - edge, v));
    const x = side === 'right' ? r.right + gap : side === 'left' ? r.left - gap - W : clamp(r.left + r.width / 2 - W / 2, W, innerWidth);
    const y = side === 'bottom' ? r.bottom + gap : side === 'top' ? r.top - gap - H : clamp(r.top + r.height / 2 - H / 2, H, innerHeight);
    const name = nameOf(t);
    shown = { ...big, name };
    pic.src = big.url;
    pic.style.width = `${w}px`;
    pic.style.height = `${h}px`;
    view.querySelector('.box').style.width = `${W}px`;
    view.querySelector('.name').textContent = name;
    view.querySelector('.size').textContent = `${big.w}×${big.h}`;
    const fs = document.fullscreenElement;
    const parent = fs && !/^(VIDEO|IMG)$/.test(fs.tagName) ? fs : document.documentElement;
    if (host.parentNode !== parent) parent.append(host, bar);
    Object.assign(host.style, { display: 'block', left: `${x}px`, top: `${y}px` });
    tools.querySelector('.bar').style.display = '';
    tools.querySelector('.bar').className = r.width < 130 ? 'bar small' : 'bar';
    bar.style.display = r.width < 60 ? 'none' : 'block'; // на совсем маленькой картинке — только клавиши
    bar.style.left = `${Math.max(2, r.left + 6)}px`;
    bar.style.top = `${Math.min(innerHeight, r.bottom) - 36}px`;
  }

  function hover(t) {
    if (cur && t.el === cur.el && t.src === cur.src) return;
    hide();
    cur = t;
    const id = seq;
    waitTimer = setTimeout(() => findBig(t, () => id !== seq || !t.el.isConnected, (big) => show(t, big)), cfg.delay);
  }

  const held = (e) => !cfg.key || { Shift: e.shiftKey, Alt: e.altKey, Ctrl: e.ctrlKey, Meta: e.metaKey }[cfg.key];
  let frame = 0, last = null;
  function look(e) {
    last = e;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!last) return; // мышь уже ушла со страницы
      const { x, y, path, on, over } = last;
      if (over) return; // мышь на нашей панели
      const t = on && active() ? thumbAt(x, y, path) : null;
      if (t) hover(t); else if (cur) hide();
    });
  }
  document.addEventListener('mousemove', (e) => {
    if (!cfg.on || innerWidth < 300) return;
    const path = e.composedPath();
    look({ x: e.clientX, y: e.clientY, path, over: path.includes(bar), on: !e.buttons && (held(e) || !!shown) });
  }, { passive: true, capture: true });
  document.documentElement.addEventListener('mouseleave', () => { last = null; hide(); });
  addEventListener('scroll', () => { if (cur) hide(); }, { passive: true, capture: true });
  addEventListener('blur', () => { if (cur) hide(); });
  addEventListener('pagehide', hide);

  // ---- действия
  function say(text, ms = 2500) {
    saying = true;
    tip.textContent = text;
    tip.style.display = 'block';
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => { saying = false; tip.style.display = 'none'; if (!active()) hide(); }, ms);
  }
  const fail = (e) => say(/context invalidated/i.test(e.message) ? mgT('Расширение обновлено — перезагрузите страницу') : mgT`Ошибка: ${e.message}`);
  // Фото в буфер. Буфер принимает только PNG, поэтому перекодируем. Файл с чужого домена странице не отдадут — его берёт background
  async function photoPng(url) {
    let blob;
    if (/^(blob|data):/.test(url)) blob = await (await fetch(url)).blob();
    else {
      const r = await chrome.runtime.sendMessage({ type: 'image-data', url });
      if (!r?.ok) throw new Error(r?.error || 'no data');
      blob = new Blob([Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0))], { type: r.mime });
    }
    const bmp = await createImageBitmap(blob);
    const cv = new OffscreenCanvas(bmp.width, bmp.height);
    cv.getContext('2d').drawImage(bmp, 0, 0);
    bmp.close();
    return cv.convertToBlob({ type: 'image/png' });
  }
  async function copyLink(url) {
    try { await navigator.clipboard.writeText(url); } catch { // страница по http или фрейм без доступа к буферу
      const put = (e) => { e.clipboardData.setData('text/plain', url); e.preventDefault(); e.stopImmediatePropagation(); };
      addEventListener('copy', put, true);
      try { if (!document.execCommand('copy')) throw new Error('clipboard'); } finally { removeEventListener('copy', put, true); }
    }
  }
  async function act(a) {
    const s = shown;
    if (!s) return;
    try {
      if (a === 'dl') {
        if (s.url.startsWith('blob:')) { // такой адрес понятен только самой странице
          Object.assign(document.createElement('a'), { href: s.url, download: s.name.slice(0, 80) || 'image' }).click();
          return;
        }
        const r = await chrome.runtime.sendMessage({ type: 'download-image', url: s.url, name: s.name });
        say(r?.ok ? mgT`Скачивание: Загрузки/${r.path}` : mgT`Ошибка: ${r?.error || mgT('неизвестно')}`);
      } else if (a === 'open') {
        Object.assign(document.createElement('a'), { href: s.url, target: '_blank', rel: 'noopener' }).click();
      } else if (a === 'copy') {
        say(mgT('Копирую фото…'), 30000);
        try {
          // обещание вместо готового файла: запись начинается сразу, пока действует нажатие
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': photoPng(s.url) })]);
          say(mgT('Фото скопировано'));
        } catch (e) {
          if (/context invalidated/i.test(e.message)) throw e;
          await copyLink(s.url);
          say(mgT('Фото скопировать не удалось, скопирована ссылка'), 4000);
        }
      } else if (a === 'link') {
        await copyLink(s.url);
        say(mgT('Ссылка скопирована'));
      } else if (a === 'off') {
        say(mgT('Отключено на этом сайте. Вернуть можно в настройках расширения'), 4000);
        host.style.display = tools.querySelector('.bar').style.display = 'none';
        const { zoom } = await chrome.storage.local.get('zoom');
        const z = mgMerge('zoom', zoom);
        await chrome.storage.local.set({ zoom: { ...z, hosts: [...new Set([...z.hosts, site.replace(/^www\./, '')])] } });
      }
    } catch (e) { fail(e); }
  }
  const linkKey = (e) => e.shiftKey && cfg.key !== 'Shift'; // Shift может быть занят показом картинки
  // нажатия по панели не должны доходить до ссылки под ней
  for (const type of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'click', 'auxclick']) {
    bar.addEventListener(type, (e) => { e.stopPropagation(); if (type !== 'click') e.preventDefault(); });
  }
  tools.addEventListener('click', (e) => {
    const a = e.target.closest('button')?.dataset.a;
    e.preventDefault();
    if (a) act(a === 'copy' && linkKey(e) ? 'link' : a);
  });
  tools.addEventListener('mouseover', (e) => {
    if (saying) return;
    const label = e.target.closest?.('button')?.ariaLabel;
    tip.textContent = label || '';
    tip.style.display = label ? 'block' : 'none';
  });
  bar.addEventListener('mouseleave', () => { if (!saying) tip.style.display = 'none'; });

  const KEYS = { KeyS: 'dl', KeyO: 'open', KeyC: 'copy' };
  addEventListener('keydown', (e) => {
    if (!shown || !e.isTrusted) {
      // клавиша из настроек нажата, когда мышь уже стоит на картинке
      if (cfg.key && last && e.key === (cfg.key === 'Ctrl' ? 'Control' : cfg.key)) look({ ...last, on: true });
      return;
    }
    if (e.code === 'Escape') { const c = cur; hide(); cur = c; e.preventDefault(); e.stopImmediatePropagation(); return; }
    const t = e.composedPath()[0];
    if (e.ctrlKey || e.metaKey || (e.altKey && cfg.key !== 'Alt') || (linkKey(e) && e.code !== 'KeyC')) return;
    if (t?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName || '') || !KEYS[e.code]) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    act(linkKey(e) ? 'link' : KEYS[e.code]);
  }, true);
})();
