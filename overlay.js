// Панель с иконками (плеер, скачать, yt-dlp, дубляж, ссылка) поверх играющего <video> (во всех фреймах).
(() => {
  if (window.__mediaGrabberOverlay) return;
  window.__mediaGrabberOverlay = true;

  let enabled = true;
  let buttons = mgMerge('buttons'); // какие кнопки показывать
  let player = mgPlayer();
  chrome.storage.local.get('player').then((r) => { player = mgPlayer(r.player?.app); }).catch(() => {});
  chrome.storage.local.get('buttons').then((r) => { buttons = mgMerge('buttons', r.buttons); }).catch(() => {});
  chrome.storage.local.get('overlay').then((r) => { enabled = r.overlay !== false; }).catch(() => {});
  chrome.storage.onChanged.addListener((c) => {
    if (c.buttons) buttons = mgMerge('buttons', c.buttons.newValue);
    if (c.player) player = mgPlayer(c.player.newValue?.app);
    if (c.overlay) { enabled = c.overlay.newValue !== false; if (!enabled) hide(); }
  });

  const host = document.createElement('div');
  host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;top:0;left:0;display:none;';
  host.dataset.mgOverlay = ''; // по этой метке youtube-player.js узнаёт панель
  const root = host.attachShadow({ mode: 'closed' });
  const svg = (d) => `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const DOWN = '<path d="M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 20h14"/>';
  const DOWN_LEFT = '<path d="M8 4v11m-4-4 4 4 4-4M4 20h16"/>';
  root.innerHTML = `
    <style>
      .bar { display:flex; flex-wrap:wrap; box-sizing:border-box; gap:2px; align-items:center; padding:3px; border-radius:8px;
        background:rgba(20,20,26,.72); backdrop-filter:blur(6px); box-shadow:0 1px 6px rgba(0,0,0,.35);
        font:600 11px/1 system-ui,-apple-system,sans-serif; color:#fff; }
      button { all:unset; box-sizing:border-box; width:24px; height:24px; display:grid; place-items:center; cursor:pointer; border-radius:6px; color:#fff; }
      button:hover, button:focus-visible { background:#5b5bd6; }
      .q { padding:0 4px; opacity:.7; font-weight:500; }
      .t { position:absolute; top:calc(100% + 6px); left:0; white-space:nowrap; padding:6px 10px; border-radius:7px;
        background:rgba(20,20,26,.9); color:#fff; font:500 12px system-ui,sans-serif; display:none; }
    </style>
    <div class="bar">
      <button data-a="iina" aria-label="Открыть в плеере">${svg('<path d="M8 5l11 7-11 7z" fill="currentColor"/>')}</button>
      <button data-a="dl" aria-label="Скачать в Загрузки/&lt;название страницы&gt;/">${svg(DOWN)}</button>
      <button data-a="dla" aria-label="Скачать со звуком: лучшее видео + звук одним файлом">${svg(`${DOWN_LEFT}<path d="M16 5v6m0-6 4 1.5M16 11a1.6 1.6 0 1 1-1.6-1.6"/>`)}</button>
      <button data-a="dlv" aria-label="Скачать без звука: только видеодорожка">${svg(`${DOWN_LEFT}<path d="M15.5 5.5l5 5m0-5-5 5"/>`)}</button>
      <button data-a="ytdlp" aria-label="Скачать через yt-dlp">${svg('<path d="M12 10v8m-3.2-3.2L12 18l3.2-3.2"/><path d="M7 17a4.5 4.5 0 0 1-.6-8.9A6 6 0 0 1 18 9.2 4 4 0 0 1 17.5 17"/>')}</button>
      <button data-a="dub" aria-label="Дубляж: скачать и озвучить по-русски (видео на английском)">${svg('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>')}</button>
      <button data-a="sum" aria-label="Текст и вывод: субтитры видео одним текстом и краткий вывод">${svg('<path d="M4 5h16M4 10h16M4 15h9M4 20h6"/><path d="M18 14l1.2 2.8L22 18l-2.8 1.2L18 22l-1.2-2.8L14 18l2.8-1.2z" fill="currentColor" stroke="none"/>')}</button>
      <button data-a="pip" aria-label="Картинка в картинке (Alt/⌥+P)">${svg('<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="12" width="7" height="5" rx="1" fill="currentColor"/>')}</button>
      <button data-a="copy" aria-label="Копировать ссылку">${svg('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3"/>')}</button>
      <button data-a="name" aria-label="Копировать название с номером серии">${svg('<path d="M5 8V5h14v3M12 5v14M9 19h6"/>')}</button>
      <span class="q"></span>
    </div>
    <div class="t"></div>`;
  mgTr(root);
  const q = root.querySelector('.q');
  const btn = (a) => root.querySelector(`[data-a="${a}"]`);
  const tip = root.querySelector('.t');

  let current = null;
  let hideTimer = null;
  let tipTimer = null;

  const srcOf = (v) => {
    const s = v.currentSrc || v.src || v.querySelector('source[src]')?.src || '';
    return /^https?:/i.test(s) ? s : '';
  };

  // Instagram: видео играет через blob, ссылки на файлы собирает background.js
  const isIG = /(^|\.)instagram\.com$/i.test(location.hostname);
  const isBlob = (v) => /^blob:/i.test(v.currentSrc || v.src || '');
  if (isIG) {
    addEventListener('message', (e) => {
      if (e.source !== window || !e.data?.__mgIg || !Array.isArray(e.data.urls)) return;
      chrome.runtime.sendMessage({ type: 'ig-prog', urls: e.data.urls }).catch(() => {});
    });
    postMessage({ __mgIgReq: true }, location.origin);
  }

  // На главной YouTube ролик играет прямо в превью: нужна его ссылка, а не адрес ленты
  const pageOf = (v) => v.closest('ytd-video-preview')?.querySelector('a[href*="/watch"], a[href*="/shorts/"]')?.href || location.href;

  // direct — есть http-ссылка; ig — blob в Instagram; page — прочие blob/стримы (YouTube и т. п.)
  const modeOf = (v) => (srcOf(v) ? 'direct' : isBlob(v) ? (isIG ? 'ig' : 'page') : null);

  // Ссылки для видео: { main, name?, ig? }
  async function linksFor(v) {
    const direct = srcOf(v);
    if (direct) return { main: direct };
    if (!isBlob(v)) return null;
    if (!isIG) return { main: pageOf(v), page: true };
    const r = await chrome.runtime.sendMessage({ type: 'ig-resolve', duration: v.duration });
    if (!r?.ok) return null;
    const main = r.prog || r.video;
    return { main: main.url, name: main.name, ig: r };
  }

  // Название для плеера и для буфера: «Show S01E01»
  async function titleFor(v, url) {
    if (/(^|\.)(youtube(-nocookie)?\.com|youtu\.be)$/i.test(location.hostname)) {
      const t = (pageOf(v) !== location.href && v.closest('ytd-video-preview')?.querySelector('#video-title')?.textContent) || document.title;
      return t.replace(/^\(\d+\)\s*/, '').replace(/ - YouTube$/, '').replace(/\s+/g, ' ').trim();
    }
    const info = mgTitle.page();
    if (window !== top) Object.assign(info, await chrome.runtime.sendMessage({ type: 'page-title' }).catch(() => null));
    // Номера серии нет в адресе файла — спрашиваем плеер Playerjs этого фрейма (pip-hook.js отвечает сразу)
    document.dispatchEvent(new CustomEvent('mg-pjs-ask'));
    try { info.ep = JSON.parse(document.documentElement.dataset.mgPjs).id; } catch {}
    return mgTitle.make(url, info);
  }

  async function toClipboard(text) {
    try { await navigator.clipboard.writeText(text); } catch { // страница по http или фрейм без доступа к буферу
      const put = (e) => { e.clipboardData.setData('text/plain', text); e.preventDefault(); e.stopImmediatePropagation(); };
      addEventListener('copy', put, true);
      try { if (!document.execCommand('copy')) throw new Error('clipboard'); } finally { removeEventListener('copy', put, true); }
    }
  }

  function mount() {
    const fs = document.fullscreenElement;
    const parent = fs && fs.tagName !== 'VIDEO' ? fs : document.documentElement;
    if (host.parentNode !== parent) parent.append(host);
  }

  // Видимая часть плеера. Сам <video> может быть обрезан или уведён за край
  // (YouTube сдвигает его вверх, когда ролик закончился), поэтому пересекаем с обрезающими предками.
  function boxOf(v) {
    const start = v.closest('.html5-video-player') || v;
    const r = start.getBoundingClientRect();
    const b = { left: Math.max(0, r.left), top: Math.max(0, r.top), right: Math.min(innerWidth, r.right), bottom: Math.min(innerHeight, r.bottom) };
    let pos = getComputedStyle(start).position;
    for (let el = start.parentElement; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
      if (pos === 'fixed' || start === document.fullscreenElement) break;
      const cs = getComputedStyle(el);
      if (pos === 'absolute' && cs.position === 'static' && cs.transform === 'none') continue;
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
        const c = el.getBoundingClientRect();
        b.left = Math.max(b.left, c.left); b.top = Math.max(b.top, c.top);
        b.right = Math.min(b.right, c.right); b.bottom = Math.min(b.bottom, c.bottom);
      }
      pos = cs.position;
      if (el === document.fullscreenElement) break;
    }
    return b.right - b.left >= 160 && b.bottom - b.top >= 60 ? b : null;
  }

  // Что из интерфейса сайта лежит под панелью: кнопка/ссылка или шапка поверх видео
  function obstacle(v, b, x, y, w, h) {
    const area = (b.right - b.left) * (b.bottom - b.top);
    let low = null;
    for (const fy of [1, h / 2, h - 1]) {
      for (let fx = 1; fx < w; fx += 24) {
        const top = document.elementsFromPoint(x + fx, y + fy).find((e) => e !== host && e !== jobsHost);
        if (!top || top === v || top.contains(v)) continue;
        let el = top.closest('a,button,input,select,[role="button"],[role="link"],[role="slider"]');
        if (!el) {
          for (let p = top; p && !p.contains(v); p = p.parentElement) {
            if (/fixed|sticky/.test(getComputedStyle(p).position)) { el = p; break; }
          }
        }
        if (!el || el.contains(v)) continue;
        const r = el.getBoundingClientRect();
        if (r.width * r.height > area / 2) continue; // прозрачная ссылка на весь ролик — не помеха
        low = Math.max(low ?? 0, r.bottom);
      }
    }
    return low;
  }

  let placedKey = '';
  function place(v) {
    const b = boxOf(v);
    if (!b) { hide(); return false; }
    // Пока плеер не сдвинулся, панель стоит на месте — иначе она прыгала бы, когда сайт прячет свои кнопки
    const key = [v.currentSrc, v.ended, modeOf(v), b.left, b.top, b.right, b.bottom].join('|');
    if (host.style.display === 'block' && key === placedKey) return true;
    host.style.display = 'block';
    host.style.width = 'max-content';
    host.style.maxWidth = `${b.right - b.left - 20}px`;
    const { width: w, height: h } = host.getBoundingClientRect();
    const x = b.left + 10;
    const first = b.top + 10;
    const max = b.bottom - h - 10;
    if (first > max) { hide(); return false; }
    let y = first;
    for (let i = 0; i < 6; i++) {
      const low = obstacle(v, b, x, y, w, h);
      if (low === null) break;
      y = Math.max(y + 1, low + 8);
      if (y > max) { y = first; break; }
    }
    host.style.left = `${x}px`;
    host.style.top = `${y}px`;
    placedKey = key;
    return true;
  }

  function show(v) {
    current = v;
    mount();
    q.textContent = v.videoHeight ? `${v.videoHeight}p` : '';
    const mode = modeOf(v);
    const only = { dl: 'direct', dla: 'ig', dlv: 'ig' }; // остальные кнопки есть для любого видео
    const can = { iina: !!player, ytdlp: MG_MAC, dub: MG_MAC, pip: !!window.__mgPip, name: !isIG }; // посредник yt-dlp пока есть только для macOS
    let any = false;
    for (const b of root.querySelectorAll('button')) {
      const on = buttons[b.dataset.a] && can[b.dataset.a] !== false && (!only[b.dataset.a] || only[b.dataset.a] === mode);
      b.style.display = on ? '' : 'none';
      any ||= on;
    }
    q.style.display = buttons.q && q.textContent ? '' : 'none';
    if (!any) { hide(); return; }
    if (player) btn('iina').ariaLabel = mode === 'page' ? mgT`Открыть страницу в ${player.name}` : mgT`Открыть в ${player.name}`;
    btn('copy').ariaLabel = mode === 'page' ? mgT('Копировать ссылку на страницу') : mgT('Копировать ссылку');
    clearTimeout(hideTimer);
    place(v);
  }

  function hide() { host.style.display = 'none'; current = null; }

  let saying = false; // сообщение о результате важнее подсказки к кнопке
  function say(msg, ms = 2500) {
    saying = true;
    tip.textContent = msg;
    tip.style.display = 'block';
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => { saying = false; tip.style.display = 'none'; }, ms);
  }
  root.addEventListener('mouseover', (e) => {
    if (saying) return;
    const label = e.target.closest?.('button')?.ariaLabel;
    tip.textContent = label || '';
    tip.style.display = label ? 'block' : 'none';
  });
  host.addEventListener('mouseleave', () => { if (!saying) tip.style.display = 'none'; });

  const isMini = (v) => !!v.closest('[data-mg-mini]'); // мини-плеер YouTube (yt-mini.js): там свои кнопки
  function videoAt(x, y) {
    for (const v of document.querySelectorAll('video')) {
      const r = v.getBoundingClientRect();
      if (r.width < 160 || r.height < 90 || !modeOf(v) || isMini(v)) continue;
      const b = boxOf(v);
      if (b && x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) return v;
    }
    return null;
  }

  let pending = null;
  document.addEventListener('mousemove', (e) => {
    if (!enabled || document.documentElement.hasAttribute('data-mg-pip')) return; // это окно «картинка в картинке»
    if (e.composedPath().includes(host)) { clearTimeout(hideTimer); return; }
    if (pending) return;
    pending = requestAnimationFrame(() => {
      pending = null;
      // видео внутри веб-компонента (shadow DOM) querySelectorAll не видит, но оно есть в пути события
      const v = videoAt(e.clientX, e.clientY) || e.composedPath().find((n) => n.localName === 'video' && modeOf(n) && !isMini(n) && boxOf(n));
      if (v) show(v);
      else if (current) { clearTimeout(hideTimer); hideTimer = setTimeout(hide, 1200); }
    });
  }, { passive: true, capture: true });

  const reposition = () => { if (current) place(current); };
  addEventListener('scroll', reposition, { passive: true, capture: true });
  addEventListener('resize', reposition, { passive: true });
  document.addEventListener('fullscreenchange', () => { if (current) { mount(); place(current); } });

  // ---- yt-dlp: задачи идут долго, поэтому прогресс — в отдельном блоке внизу справа
  const jobsHost = document.createElement('div');
  jobsHost.style.cssText = 'all:initial;position:fixed;z-index:2147483647;right:12px;bottom:12px;';
  const jobsRoot = jobsHost.attachShadow({ mode: 'closed' });
  jobsRoot.innerHTML = `
    <style>
      .j { margin-top:6px; max-width:420px; padding:8px 12px; border-radius:9px; background:rgba(20,20,26,.9);
        color:#fff; font:500 12px/1.35 system-ui,-apple-system,sans-serif; box-shadow:0 2px 10px rgba(0,0,0,.35);
        word-break:break-word; cursor:pointer; }
      .j.ok { background:rgba(26,110,60,.93); } .j.err { background:rgba(150,35,35,.93); }
    </style><div class="list"></div>`;
  const jobsList = jobsRoot.querySelector('.list');
  const jobs = new Map();
  let jobSeq = 0;

  function jobEl(id) {
    let el = jobs.get(id);
    if (!el) {
      el = document.createElement('div');
      el.className = 'j';
      el.title = mgT('Клик — скрыть');
      el.onclick = () => { el.remove(); jobs.delete(id); };
      jobsList.append(el);
      jobs.set(id, el);
      if (!jobsHost.isConnected) document.documentElement.append(jobsHost);
    }
    return el;
  }

  function startYtdlp(v, action) {
    const id = `${Date.now()}-${++jobSeq}`;
    jobEl(id).textContent = mgT`${action === 'dub' ? mgT('Дубляж') : 'yt-dlp'}: запуск…`;
    chrome.runtime.sendMessage({ type: 'ytdlp', id, url: pageOf(v), action, src: action === 'dub' ? srcOf(v) : undefined }).catch((err) => {
      const el = jobEl(id);
      el.className = 'j err';
      el.textContent = /context invalidated/i.test(err.message) ? mgT('Расширение обновлено — перезагрузите страницу') : `yt-dlp: ${err.message}`;
    });
  }

  chrome.runtime.onMessage.addListener((m) => {
    if (m?.type !== 'ytdlp-update' || !jobs.has(m.id)) return;
    const el = jobEl(m.id);
    el.textContent = m.text;
    if (m.msg?.type === 'done') {
      el.className = `j ${m.msg.ok ? 'ok' : 'err'}`;
      setTimeout(() => { el.remove(); jobs.delete(m.id); }, m.msg.ok ? 10000 : 30000);
    }
  });

  // Субтитры, которые уже есть у самого <video>. Дорожку, выключенную на странице, включаем скрыто, чтобы браузер её загрузил
  async function trackCues(v) {
    const tracks = [...v.textTracks].filter((t) => /^(subtitles|captions)$/.test(t.kind));
    const t = tracks.find((x) => x.mode === 'showing') || tracks.find((x) => x.cues?.length) || tracks[0];
    if (!t) return null;
    const mode = t.mode;
    if (mode === 'disabled') t.mode = 'hidden';
    for (let i = 0; i < 15 && !t.cues?.length; i++) await new Promise((r) => setTimeout(r, 200));
    const list = [...(t.cues || [])].filter((c) => c.text);
    const cues = list.map((c) => [c.startTime, c.text]);
    if (mode === 'disabled') t.mode = mode;
    if (!cues.length) return null;
    // в потоковом видео (HLS) загружены только субтитры просмотренного куска
    const partial = !Number.isFinite(v.duration) || (v.duration > 120 && list.at(-1).endTime < v.duration * 0.7) || list[0].startTime > v.duration * 0.3;
    return { cues, lang: t.language, partial };
  }
  async function openSummary(v) {
    say(mgT('Собираю субтитры…'), 5000);
    try {
      const url = pageOf(v);
      const title = (url !== location.href && v.closest('ytd-video-preview')?.querySelector('#video-title')?.textContent.trim()) || '';
      const r = await chrome.runtime.sendMessage({ type: 'summary-open', url, title, ...await trackCues(v) });
      if (!r?.ok) throw new Error(r?.error || mgT('не удалось открыть страницу'));
      say(mgT('Открыто в новой вкладке'));
    } catch (err) {
      say(/context invalidated/i.test(err.message) ? mgT('Расширение обновлено — перезагрузите страницу') : mgT`Ошибка: ${err.message}`);
    }
  }

  root.addEventListener('click', async (e) => {
    const a = e.target.closest('button')?.dataset.a;
    if (!a || !current) return;
    e.stopPropagation();
    e.preventDefault();
    const v = current;
    if (a === 'ytdlp') { startYtdlp(v); return; }
    if (a === 'dub') { startYtdlp(v, 'dub'); return; }
    if (a === 'sum') { openSummary(v); return; }
    if (a === 'pip') {
      const r = await window.__mgPip?.open(v);
      if (r && !r.ok) say(r.error); else hide();
      return;
    }
    try {
      if (a === 'name') {
        const t = await titleFor(v, srcOf(v));
        if (!t) { say(mgT('Название не нашлось')); return; }
        await toClipboard(t);
        say(mgT`Скопировано: ${t.length > 60 ? `${t.slice(0, 60)}…` : t}`);
        return;
      }
      const l = await linksFor(v);
      if (!l) {
        say(isIG ? mgT('Ролик ещё не найден — дайте ему поиграть пару секунд') : mgT('У этого видео нет прямой ссылки (blob/стрим)'));
        return;
      }
      const url = l.main;
      if (a === 'iina') {
        if (!await mgPlayerReady(player, host.parentNode || undefined)) return;
        v.pause();
        const link = document.createElement('a');
        // Страницу (l.page) IINA открывает через yt-dlp, там название своё
        link.href = player.href(url, l.page || isIG ? null : await titleFor(v, url));
        link.click();
        say(mgT`Открываю в ${player.name}…`);
      } else if (a === 'copy') {
        await toClipboard(url);
        say(mgT('Ссылка скопирована'));
      } else if (a === 'dl') {
        const r = await chrome.runtime.sendMessage({ type: 'download', url, name: l.name });
        say(r?.ok ? mgT`Скачивание: Загрузки/${r.path}` : mgT`Ошибка: ${r?.error || mgT('неизвестно')}`);
      } else if (a === 'dlv') {
        const t = l.ig.video || l.ig.prog;
        const r = await chrome.runtime.sendMessage({ type: 'download', url: t.url, name: t.name });
        say(r?.ok ? l.ig.video ? mgT`Скачивание (без звука): Загрузки/${r.path}` : mgT`Скачивание (есть только файл со звуком): Загрузки/${r.path}` : mgT`Ошибка: ${r?.error || mgT('неизвестно')}`);
      } else if (a === 'dla') {
        const { video, audio, prog } = l.ig;
        let r;
        if (video && audio) {
          say(mgT('Скачиваю и склеиваю видео со звуком…'), 120000);
          r = await chrome.runtime.sendMessage({ type: 'download-merged', video: video.url, audio: audio.url, name: `instagram_${l.ig.asset}.mp4` });
          if (!r?.ok && prog) r = await chrome.runtime.sendMessage({ type: 'download', url: prog.url, name: prog.name });
        } else if (prog) {
          r = await chrome.runtime.sendMessage({ type: 'download', url: prog.url, name: prog.name });
        } else {
          say(mgT('Звуковая дорожка ещё не загрузилась — дайте ролику поиграть со звуком'));
          return;
        }
        say(r?.ok ? mgT`Готово: Загрузки/${r.path}` : mgT`Ошибка: ${r?.error || mgT('неизвестно')}`);
      }
    } catch (err) {
      say(/context invalidated/i.test(err.message) ? mgT('Расширение обновлено — перезагрузите страницу') : mgT`Ошибка: ${err.message}`);
    }
  }, true);
})();
