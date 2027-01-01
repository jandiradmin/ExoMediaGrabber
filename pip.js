'use strict';
// Картинка в картинке. <video> переносится в окно Document Picture-in-Picture (плавает поверх всех программ),
// где у него свои кнопки: ▶/⏸, перемотка, громкость, скорость. Колесо над окном меняет громкость,
// с Ctrl/⌥ — скорость, даже когда браузер не впереди. Размер окна запоминается.
// При закрытии видео возвращается на своё место на странице.
// Если окно такого вида недоступно (фрейм, старый браузер), открывается обычная картинка в картинке Chrome.
(() => {
  if (window.__mgPip) return;

  // Обращения к расширению. После обновления расширения этот скрипт во вкладке остаётся «осиротевшим»:
  // chrome.* бросают исключение сразу, без промиса. Окно должно работать и тогда — без запоминания места и размера.
  const msg = (m) => { try { return chrome.runtime.sendMessage(m).catch(() => {}); } catch { return Promise.resolve(); } };
  const store = (o) => { try { chrome.storage.local.set(o).catch(() => {}); } catch {} };

  // Громкость, которую видит пользователь: на YouTube — громкость плеера (youtube-player.js кладёт её в <html>),
  // элемент video там бывает тише из-за выравнивания громкости роликов
  const shownVolume = (video) => {
    // плеер мог сменить громкость, пока видео в окне: его volumechange сюда не доходит, поэтому спрашиваем сейчас
    document.dispatchEvent(new CustomEvent('mg-yt-volume-ask'));
    const yt = document.documentElement.dataset.mgYtVolume;
    return yt !== undefined && location.hostname.endsWith('youtube.com') ? Number(yt) : Math.round(video.volume * 100);
  };
  let cfg = mgMerge('youtube'); // шаги и клавиши громкости/скорости — общие с YouTube
  let replace = true;           // заменять картинку в картинке сайтов и браузера на наше окно
  let auto = true;              // открывать окно само при уходе с вкладки
  let keepAwake = true;         // не давать экрану гаснуть, пока видео играет в окне
  let sizeWheel = 'Shift';      // колесо с этой клавишей меняет размер окна
  let size = null;              // { width, height } последнего окна
  chrome.storage.local.get(['youtube', 'pipSize', 'pip']).then((r) => { cfg = mgMerge('youtube', r.youtube); size = r.pipSize || null; ({ replace, auto, keepAwake, sizeWheel } = mgMerge('pip', r.pip)); syncAuto(); }, () => {});
  chrome.storage.onChanged.addListener((c) => {
    if (c.youtube) cfg = mgMerge('youtube', c.youtube.newValue);
    if (c.pipSize) size = c.pipSize.newValue || null;
    if (c.pip) { ({ replace, auto, keepAwake, sizeWheel } = mgMerge('pip', c.pip.newValue)); syncAuto(); sendAwake(true); }
  });

  const canDoc = () => 'documentPictureInPicture' in window && window === window.top;
  let win = null;  // окно PiP
  let cur = null;  // { video, parent, next, off: [] }

  const fmt = (s) => {
    if (!Number.isFinite(s)) return '';
    s = Math.floor(s);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
  };
  const rateText = (r) => `${mgNum(Math.round(r * 100) / 100)}×`;

  const ICON = {
    play: '<path d="M8 5l11 7-11 7z" fill="currentColor"/>',
    pause: '<path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor"/>',
    vol: '<path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12"/>',
    mute: '<path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16.5 9.5l5 5m0-5-5 5"/>',
    back: '<path d="M9 14l-5-5 5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
    prev: '<path d="M18 6v12l-9-6z" fill="currentColor"/><path d="M6 6v12"/>',
    next: '<path d="M6 6v12l9-6z" fill="currentColor"/><path d="M18 6v12"/>',
  };
  // −10 / +10 с: круговая стрелка с цифрой
  const skip = (dir) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${
    dir < 0 ? '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 3v4.5h4.5"/>' : '<path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 3v4.5h-4.5"/>'
  }<text x="12" y="15.5" text-anchor="middle" font-size="8" font-weight="700" fill="currentColor" stroke="none" font-family="system-ui,sans-serif">10</text></svg>`;
  const svg = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

  const CSS = `
    html, body { margin:0; height:100%; background:#000; overflow:hidden; font:500 12px/1 system-ui,-apple-system,sans-serif; color:#fff; user-select:none; }
    video { position:fixed !important; inset:0 !important; width:100% !important; height:100% !important; max-width:none !important; max-height:none !important;
      object-fit:contain !important; transform:none !important; margin:0 !important; background:#000; }
    .ctl { position:fixed; left:0; right:0; bottom:0; padding:22px 10px 8px; background:linear-gradient(transparent, rgba(0,0,0,.75));
      transition:opacity .2s; z-index:2; }
    body.idle .ctl, body.idle .top { opacity:0; }
    body.idle { cursor:none; }
    video::-webkit-media-controls { display:none !important; } /* штатные кнопки браузера под нашими */
    .row { display:flex; align-items:center; gap:6px; }
    .grow { flex:1; }
    button { all:unset; box-sizing:border-box; height:28px; min-width:28px; padding:0 5px; display:grid; place-items:center; border-radius:6px; cursor:pointer; color:#fff; }
    button:hover { background:rgba(255,255,255,.18); }
    button[hidden] { display:none; }
    input[type=range] { accent-color:#7c7cf0; margin:0; cursor:pointer; }
    .seek { width:100%; display:block; margin-bottom:6px; }
    .vol { width:70px; }
    .time { font-variant-numeric:tabular-nums; opacity:.9; white-space:nowrap; }
    .speed { font-variant-numeric:tabular-nums; font-weight:600; min-width:46px; } /* ширина постоянная: ползунок не должен ездить под мышью */
    /* ползунок скорости: в широком окне — в ряду, в узком — над числом при наведении */
    .sp { position:relative; display:flex; align-items:center; gap:4px; }
    .sp[hidden] { display:none; }
    .rate { width:84px; }
    @media (max-width: 579px) {
      .pop { position:absolute; right:0; bottom:100%; padding:7px 10px; border-radius:8px; background:rgba(20,20,26,.92); display:none; }
      .sp:is(:hover, :focus-within) .pop { display:block; }
      .rate { width:min(150px, 60vw); display:block; }
    }
    .top { position:fixed; top:6px; right:6px; z-index:2; transition:opacity .2s; }
    .top button { background:rgba(0,0,0,.45); }
    .osd { position:fixed; top:14%; left:50%; transform:translateX(-50%); padding:7px 14px; border-radius:8px; background:rgba(0,0,0,.65);
      font:600 clamp(12px, 4.5vw, 18px)/1.2 system-ui,sans-serif; white-space:nowrap; display:none; z-index:3; pointer-events:none; }
    .big { position:fixed; inset:0; display:grid; place-items:center; pointer-events:none; z-index:1; }
    .big svg { width:56px; height:56px; padding:14px; border-radius:50%; background:rgba(0,0,0,.5); display:none; }
    body.paused .big svg { display:block; }
    .subs { position:fixed; left:4%; right:4%; bottom:4%; z-index:1; display:flex; flex-direction:column; align-items:center; gap:.1em; pointer-events:none;
      font:500 clamp(9px, 2.7vw, 30px)/1.3 system-ui,-apple-system,sans-serif; text-align:center; transition:bottom .2s; }
    body:not(.idle) .subs { bottom:74px; }
    .subs span { padding:.05em .4em; border-radius:.2em; background:rgba(8,8,8,.75); white-space:pre-wrap; }
    /* В узком окне ряд кнопок должен помещаться и с сериями, и с озвучкой */
    @media (max-width: 490px) { body:has([data-a=audio]:not([hidden])) .vol { display:none; } }
    @media (max-width: 440px) { .vol { display:none; } }
    @media (max-width: 410px) { [data-a=back10], [data-a=fwd10] { display:none; } }
    @media (max-width: 340px) { .time { display:none; } }`;

  const HTML = `
    <div class="big">${svg(ICON.play)}</div>
    <div class="top"><button data-a="back" title="Вернуть видео на страницу">${svg(ICON.back)}</button></div>
    <div class="ctl">
      <input class="seek" type="range" min="0" max="1000" value="0" aria-label="Перемотка">
      <div class="row">
        <button data-a="prev" title="Предыдущая серия (⇧P)" hidden>${svg(ICON.prev)}</button>
        <button data-a="back10" title="Назад на 10 с (J)">${skip(-1)}</button>
        <button data-a="play" title="Пуск / пауза (пробел)"></button>
        <button data-a="fwd10" title="Вперёд на 10 с (L)">${skip(1)}</button>
        <button data-a="next" title="Следующая серия (⇧N)" hidden>${svg(ICON.next)}</button>
        <span class="time"></span><span class="grow"></span>
        <button data-a="mute" title="Без звука (M). Колесо мыши над окном — громкость"></button>
        <input class="vol" type="range" min="0" max="100" aria-label="Громкость">
        <button data-a="audio" class="speed" title="Озвучка: следующая звуковая дорожка (A)" hidden></button>
        <span class="sp"><span class="pop"><input class="rate" type="range" min="-200" max="200" step="1" aria-label="Скорость"></span>
        <button data-a="speed" class="speed" title="Скорость. [ ] или Ctrl/⌥ + колесо — медленнее/быстрее, клик — обычная"></button></span>
      </div>
    </div>
    <div class="subs"></div>
    <div class="osd"></div>`;

  // Щелчок колеса — один шаг; у трекпада событий много, копим путь (как в youtube-player.js)
  let acc = 0, lastWheel = 0;
  function steps(e) {
    const d = e.deltaY || e.deltaX;
    const now = performance.now();
    const fresh = now - lastWheel > 200 || Math.sign(d) !== Math.sign(acc || d);
    lastWheel = now;
    if (!d) return 0;
    if (fresh) { acc = Math.sign(d) * 0.001; return -Math.sign(d); }
    acc += e.deltaMode ? d * 40 : d;
    if (Math.abs(acc) < 80) return 0;
    acc = Math.sign(d) * 0.001;
    return -Math.sign(d);
  }

  function restore() {
    if (!cur) return;
    const { video, parent, next, off } = cur;
    cur = null;
    off.forEach((f) => f());
    if (parent?.isConnected) {
      const wasPlaying = !video.paused;
      parent.insertBefore(video, next?.parentNode === parent ? next : null);
      if (wasPlaying) video.play().catch(() => {});
    } else {
      video.pause(); // сайт уже перестроил страницу — вернуть некуда
    }
    win = null;
    autoOpened = false;
    syncAuto();
    sendAwake();
    dispatchEvent(new Event('mg-pip-closed')); // pip-hook.js: окно сайта больше не открыто
  }

  // Размер и место окна: размер запоминается при изменении, место ставит и запоминает background.js
  function care(w, off) {
    let sizeTimer;
    const on = (t, type, fn) => { t.addEventListener(type, fn); off.push(() => t.removeEventListener(type, fn)); };
    on(w, 'resize', () => {
      clearTimeout(sizeTimer);
      sizeTimer = setTimeout(() => {
        size = { width: w.outerWidth, height: w.outerHeight }; // requestWindow принимает размер с рамкой
        store({ pipSize: size });
      }, 400);
    });

    // Место окна. Сама страница сдвинуть окно не может (moveTo не работает), а браузер место не запоминает,
    // поэтому ставит окно background.js через chrome.windows, а здесь следим, куда его перетащили.
    msg({ type: 'pip-place', x: w.screenX, y: w.screenY, w: w.outerWidth, h: w.outerHeight });
    let last = '';
    const track = setInterval(() => {
      const pos = { left: w.screenX, top: w.screenY };
      const key = `${pos.left},${pos.top}`;
      if (!last) { last = key; return; } // первая точка — до того, как окно поставили на место
      if (key === last) return;
      last = key;
      store({ pipPos: pos });
    }, 700);
    off.push(() => clearInterval(track));
  }

  // Пока в окне не кликнули, видео со звуком в нём нельзя запустить, а смена громкости ставит паузу.
  // Делаем это на странице и сразу возвращаем видео в окно (подробнее — в pip-hook.js).
  function viaPage(v, fn) {
    if (v.ownerDocument === document || !v.parentNode || v.ownerDocument.defaultView?.navigator.userActivation?.hasBeenActive) return fn();
    const { parentNode, nextSibling } = v;
    (document.body || document.documentElement).append(v);
    try { return fn(); } finally { parentNode.insertBefore(v, nextSibling); }
  }

  // Титры YouTube рисует не видео, а сам плеер, отдельными блоками на странице. Пока видео в окне,
  // повторяем их строки там, а на странице прячем. Включаются и переводятся титры как обычно, в плеере.
  function mirrorSubs(player, box, off) {
    const lines = () => [...player.querySelectorAll('.ytp-caption-window-container .caption-window')].flatMap((w) => {
      if (w.querySelector('svg')) return []; // подсказка YouTube «нажмите ⚙ для настройки», не титры
      const rows = [...w.querySelectorAll('.caption-visual-line')];
      return (rows.length ? rows : [w]).map((x) => x.textContent.trim());
    }).filter(Boolean);
    let shown = '';
    const draw = () => {
      const now = lines(), key = now.join('\n');
      if (key === shown) return;
      shown = key;
      box.replaceChildren(...now.map((t) => Object.assign(box.ownerDocument.createElement('span'), { textContent: t })));
    };
    const inner = new MutationObserver(draw);
    let seen = null;
    const attach = () => { // блок для титров плеер создаёт, только когда их включают
      const c = player.querySelector('.ytp-caption-window-container');
      if (c === seen) return;
      inner.disconnect();
      seen?.style.removeProperty('visibility');
      seen = c;
      c?.style.setProperty('visibility', 'hidden', 'important');
      if (c) inner.observe(c, { childList: true, subtree: true, characterData: true });
      draw();
    };
    const outer = new MutationObserver(attach);
    outer.observe(player, { childList: true });
    attach();
    off.push(() => { outer.disconnect(); inner.disconnect(); seen?.style.removeProperty('visibility'); });
  }

  async function openDoc(video) {
    if (win) closeWin(); // окно у страницы может быть только одно
    const ratio = video.videoWidth && video.videoHeight ? video.videoHeight / video.videoWidth : 9 / 16;
    const width = size?.width || 480;
    const height = size?.height || Math.round(width * ratio);
    const w = await window.documentPictureInPicture.requestWindow({ width, height });
    win = w;
    const d = w.document;
    d.documentElement.setAttribute('data-mg-pip', ''); // overlay.js: в самом окне панель над видео не нужна
    d.title = document.title;
    const style = d.createElement('style');
    style.textContent = CSS;
    d.head.append(style);
    d.body.innerHTML = HTML;
    mgTr(d.body, true);
    const wasPlaying = !video.paused;
    const ytPlayer = video.closest('.html5-video-player');
    cur = { video, parent: video.parentNode, next: video.nextSibling, off: [] };
    // pip-hook.js: пока видео здесь, плеер сайта не может поставить его на паузу (Playerjs на filmix и др.
    // останавливает ролик, когда его место на странице опустело). Пауза из окна идёт мимо этой защиты.
    video.setAttribute('data-mg-in-pip', '');
    cur.off.push(() => video.removeAttribute('data-mg-in-pip'));
    cur.parent?.dispatchEvent(new CustomEvent('mg-pip-home'));
    d.body.prepend(video);
    if (wasPlaying) video.play().catch(() => {});

    const $ = (s) => d.querySelector(s);
    if (ytPlayer) mirrorSubs(ytPlayer, $('.subs'), cur.off);
    const on = (t, type, fn, opt) => { t.addEventListener(type, fn, opt); cur.off.push(() => t.removeEventListener(type, fn, opt)); };

    let osdTimer;
    const osd = (text, ms = 900) => {
      const el = $('.osd');
      el.textContent = text;
      el.style.display = 'block';
      clearTimeout(osdTimer);
      osdTimer = setTimeout(() => { el.style.display = 'none'; }, ms);
    };

    let heldVol = null, heldRate = null, ourChange = 0; // см. ниже: что выбрано в окне и когда
    const render = () => {
      $('[data-a=play]').innerHTML = svg(video.paused ? ICON.play : ICON.pause);
      d.body.classList.toggle('paused', video.paused);
      $('[data-a=mute]').innerHTML = svg(video.muted || !video.volume ? ICON.mute : ICON.vol);
      $('.vol').value = video.muted ? 0 : heldVol ?? shownVolume(video);
      $('[data-a=speed]').textContent = rateText(video.playbackRate);
      if (!rating) $('.rate').value = Math.round(Math.log2(video.playbackRate) * 100);
      const live = !Number.isFinite(video.duration);
      $('.seek').hidden = live;
      if (!live && !seeking) $('.seek').value = video.duration ? Math.round((video.currentTime / video.duration) * 1000) : 0;
      const at = video.audioTracks;
      $('[data-a=audio]').hidden = !(at?.length > 1);
      if (at?.length > 1) $('[data-a=audio]').textContent = `♪ ${[...at].findIndex((t) => t.enabled) + 1}/${at.length}`;
      $('.time').textContent = live ? mgT('эфир') : `${fmt(video.currentTime)} / ${fmt(video.duration)}`;
    };
    let seeking = false, rating = false;
    // События самого видео: сайт может заменить видео новым (adopt ниже), тогда вешаем их на новое
    const videoOn = [];
    const onVideo = (type, fn) => { videoOn.push([type, fn]); video.addEventListener(type, fn); };
    cur.off.push(() => videoOn.forEach(([type, fn]) => video.removeEventListener(type, fn)));
    for (const t of ['play', 'pause', 'timeupdate', 'volumechange', 'ratechange', 'durationchange', 'loadedmetadata']) onVideo(t, render);
    for (const t of ['play', 'pause', 'ended', 'emptied']) onVideo(t, () => sendAwake());
    render();

    const play = () => viaPage(video, () => video.play());
    const setVol = (v) => viaPage(video, () => { video.volume = v; });
    const setMuted = (m) => viaPage(video, () => { video.muted = m; });
    const toggle = () => (video.paused ? play().catch(() => {}) : video.pause());

    // Плеер сайта удалил своё видео и создал новое на том же месте (следующая серия) — берём в окно новое
    const adopt = () => {
      if (!cur || (video.isConnected && !video.hasAttribute('data-mg-pip-gone'))) return;
      const fresh = cur.parent?.querySelector('video');
      if (!fresh || fresh === video) return;
      const old = video, go = !fresh.paused;
      const vol = heldVol ?? shownVolume(old), rate = heldRate ?? old.playbackRate, muted = old.muted;
      videoOn.forEach(([type, fn]) => old.removeEventListener(type, fn));
      old.remove();
      old.removeAttribute('data-mg-in-pip');
      video = fresh;
      Object.assign(cur, { video, parent: video.parentNode, next: video.nextSibling });
      video.setAttribute('data-mg-in-pip', '');
      if (!isYT) { video.volume = vol / 100; video.muted = muted; video.playbackRate = rate; }
      cur.parent.dispatchEvent(new CustomEvent('mg-pip-home'));
      videoOn.forEach(([type, fn]) => video.addEventListener(type, fn));
      d.body.prepend(video);
      if (go) play().catch(() => osd(mgT('Сайт остановил видео — нажмите ▶'), 4000));
      render();
      sendAwake();
    };
    if (cur.parent) {
      const mo = new MutationObserver(adopt);
      mo.observe(cur.parent, { childList: true, subtree: true });
      cur.off.push(() => mo.disconnect());
    }
    // На YouTube громкость и скорость держит сам плеер: меняем их и через него (youtube-player.js),
    // иначе он вернёт свои при следующем ролике, рекламе или смене качества
    // Плееры Playerjs (filmix и др.) — так же, их командами (pip-hook.js в мире страницы)
    const tellSite = (part) => {
      document.dispatchEvent(new CustomEvent('mg-yt-sound', { detail: JSON.stringify(part) }));
      document.dispatchEvent(new CustomEvent('mg-pjs', { detail: JSON.stringify(part) }));
    };
    const pjsInfo = () => {
      document.dispatchEvent(new CustomEvent('mg-pjs-ask'));
      try { return JSON.parse(document.documentElement.dataset.mgPjs || '{}'); } catch { return {}; }
    };
    // Другие сайты (плееры вроде Playerjs) возвращают свою громкость и скорость, а некоторые ставят видео
    // на паузу, когда громкость меняет не их интерфейс. Пока окно открыто, держим выбранное в окне
    // и снимаем такую паузу. На YouTube это делает сам плеер через youtube-player.js.
    const isYT = location.hostname.endsWith('youtube.com');
    // не больше 5 возвратов в секунду: если сайт отвечает на каждый, не устраиваем бесконечную перетяжку
    const fights = { vol: [], rate: [] };
    const mayFight = (k) => { const t = performance.now(); fights[k] = fights[k].filter((x) => t - x < 1000); if (fights[k].length >= 5) return false; fights[k].push(t); return true; };
    const touch = () => {
      ourChange = performance.now();
      if (video.paused) return;
      const resume = () => { if (performance.now() - ourChange < 600) play().catch(() => osd(mgT('Сайт остановил видео — нажмите ▶'))); };
      video.addEventListener('pause', resume, { once: true });
      setTimeout(() => video.removeEventListener('pause', resume), 600);
    };
    onVideo('volumechange', () => {
      if (isYT || heldVol === null || video.muted) return;
      if (Math.abs(video.volume * 100 - heldVol) > 1 && mayFight('vol')) setVol(heldVol / 100);
    });
    onVideo('ratechange', () => {
      if (isYT || heldRate === null) return;
      if (Math.abs(video.playbackRate - heldRate) > 0.01 && mayFight('rate')) video.playbackRate = heldRate;
    });
    const setVolume = (v) => {
      v = Math.min(100, Math.max(0, Math.round(v)));
      touch();
      if (!isYT) heldVol = v;
      setVol(v / 100);
      if (video.muted !== (v === 0)) setMuted(v === 0);
      tellSite({ volume: v });
      osd(mgT`Громкость ${v}%`);
    };
    const setRate = (r) => {
      r = Math.min(4, Math.max(0.1, Math.round(r * 100) / 100));
      touch();
      if (!isYT) heldRate = r;
      video.playbackRate = r;
      tellSite({ rate: r });
      osd(mgT`Скорость ${rateText(r)}`);
    };
    const stepVolume = (dir) => {
      const now = video.muted ? 0 : heldVol ?? shownVolume(video);
      setVolume((Math.round(now / cfg.volStep) + dir) * cfg.volStep);
    };
    const stepRate = (dir) => setRate((Math.round(video.playbackRate / cfg.speedStep) + dir) * cfg.speedStep);
    const jump = (sec) => { video.currentTime = Math.max(0, video.currentTime + sec); osd(mgT`${sec > 0 ? '+' : '−'}${Math.abs(sec)} с`, 600); };

    // Предыдущая / следующая серия: в плейлисте Playerjs и на YouTube (ролик из «Далее» или плейлиста)
    const episodes = () => {
      const p = pjsInfo();
      const has = isYT || (p.has && p.len > 1);
      $('[data-a=prev]').hidden = $('[data-a=next]').hidden = !has;
      return p;
    };
    episodes();
    const epTimer = w.setInterval(episodes, 3000);
    cur.off.push(() => w.clearInterval(epTimer));
    const go = (dir) => {
      if ($('[data-a=next]').hidden) return;
      const was = pjsInfo().id;
      tellSite({ go: dir });
      osd(dir === 'next' ? mgT('Следующая серия') : mgT('Предыдущая серия'));
      if (heldVol !== null || heldRate !== null) touch();
      // Playerjs грузит серию в то же видео; показываем её название, когда оно сменится
      let n = 0;
      const t = w.setInterval(() => {
        const p = pjsInfo();
        if ((p.id && p.id !== was) || ++n > 20) { w.clearInterval(t); if (p.title && p.id !== was) osd(p.title, 2000); }
      }, 250);
    };

    on(d, 'click', (e) => {
      const a = e.target.closest('button')?.dataset.a;
      if (a === 'play') toggle();
      else if (a === 'back10') jump(-10);
      else if (a === 'fwd10') jump(10);
      else if (a === 'prev' || a === 'next') go(a);
      else if (a === 'audio') nextAudio();
      else if (a === 'mute') { setMuted(!video.muted); if (!video.muted && !video.volume) setVol(cfg.volStep / 100); tellSite({ muted: video.muted, volume: Math.round(video.volume * 100) }); }
      else if (a === 'speed') setRate(1);
      else if (a === 'back') { msg({ type: 'focus-tab' }); w.close(); }
      else if (e.target === video && performance.now() - lastWheelAt > 500) toggle(); // касание трекпада посреди прокрутки — не пауза
    });
    on($('.seek'), 'input', () => {
      seeking = true;
      if (video.duration) video.currentTime = ($('.seek').value / 1000) * video.duration;
    });
    on($('.seek'), 'change', () => { seeking = false; });
    on($('.vol'), 'input', () => setVolume(Number($('.vol').value)));

    // Ползунок: слева 0,25×, посередине 1×, справа 4× — каждое удвоение занимает одинаковую длину
    on($('.rate'), 'input', () => {
      rating = true;
      const v = Number($('.rate').value);
      setRate(Math.abs(v) < 8 ? 1 : Math.round(2 ** (v / 100) * 20) / 20);
    });
    on($('.rate'), 'change', () => { rating = false; render(); });

    // Титры: на YouTube — кнопкой плеера, на других сайтах — дорожкой самого видео
    let offTrack = null;
    const toggleSubs = () => {
      if (isYT) {
        const b = ytPlayer?.querySelector('.ytp-subtitles-button');
        const was = b?.getAttribute('aria-pressed');
        b?.click();
        const now = b?.getAttribute('aria-pressed');
        osd(!b || now === was ? mgT('У этого видео нет титров') : now === 'true' ? mgT('Титры включены') : mgT('Титры выключены'));
        return;
      }
      const tracks = [...video.textTracks].filter((t) => /^(subtitles|captions)$/.test(t.kind));
      const on = tracks.find((t) => t.mode === 'showing');
      const t = on || (tracks.includes(offTrack) ? offTrack : tracks[0]);
      if (!t) { osd(mgT('У этого видео нет титров')); return; }
      offTrack = t;
      t.mode = on ? 'hidden' : 'showing';
      osd(on ? mgT('Титры выключены') : mgT('Титры включены'));
    };

    // Звуковые дорожки файла. Браузер показывает их только с флагом Experimental Web Platform features
    let wantAudio = -1;
    const setAudio = (n) => {
      const at = [...(video.audioTracks || [])];
      if (!at[n]) return;
      at.forEach((t, i) => { if (i !== n) t.enabled = false; });
      at[n].enabled = true;
    };
    const nextAudio = () => {
      const at = [...(video.audioTracks || [])];
      if (at.length < 2) { osd(mgT('Другой озвучки нет')); return; }
      wantAudio = (at.findIndex((t) => t.enabled) + 1) % at.length;
      setAudio(wantAudio);
      const t = at[wantAudio];
      const label = /^(sound|audio)?\s*handler$|^$/i.test(t.label || '') ? '' : t.label;
      osd(`♪ ${wantAudio + 1}/${at.length} ${[label, t.language !== 'und' && t.language].filter(Boolean).join(' · ')}`, 1800);
      render();
    };
    // Следующая серия в том же окне — с той же озвучкой
    onVideo('loadedmetadata', () => { if (wantAudio > 0) setAudio(wantAudio); render(); });

    let lastWheelAt = 0;
    on(d, 'wheel', (e) => {
      e.preventDefault();
      lastWheelAt = performance.now();
      const dir = steps(e);
      if (!dir) return;
      // над полосой перемотки колесо перематывает на 5 с; над ползунком громкости и везде ещё — как ниже
      if (e.target.closest?.('.seek') && !(e.ctrlKey || e.altKey || e.shiftKey || e.metaKey)) { video.currentTime += dir * 5; return; }
      // клавиша из настроек (⇧) — размер окна, Ctrl/⌥/⇧ (и щипок трекпада) — скорость, просто колесо — громкость
      const mod = { Shift: e.shiftKey, Meta: e.metaKey, Alt: e.altKey, Ctrl: e.ctrlKey }[sizeWheel];
      if (mod) grow(dir);
      else if (e.ctrlKey || e.altKey || e.shiftKey) stepRate(dir); else stepVolume(dir);
    }, { passive: false });

    on(d, 'keydown', (e) => {
      const combo = mgCombo(e);
      if (!combo) return;
      let done = true;
      if (cfg.keysFaster.includes(combo)) stepRate(1);
      else if (cfg.keysSlower.includes(combo)) stepRate(-1);
      else if (cfg.keysReset.includes(combo)) setRate(1);
      else if (combo === 'Space' || combo === 'KeyK') toggle();
      else if (combo === 'ArrowLeft' || combo === 'KeyJ') jump(combo === 'KeyJ' ? -10 : -5);
      else if (combo === 'ArrowRight' || combo === 'KeyL') jump(combo === 'KeyL' ? 10 : 5);
      else if (combo === 'Shift+KeyN') go('next');
      else if (combo === 'Shift+KeyP') go('prev');
      else if (combo === 'ArrowUp') stepVolume(1);
      else if (combo === 'ArrowDown') stepVolume(-1);
      else if (combo === 'KeyM') setMuted(!video.muted);
      else if (combo === 'KeyC') toggleSubs();
      else if (combo === 'KeyA') nextAudio();
      else if (combo === 'BracketRight') stepRate(1);
      else if (combo === 'BracketLeft') stepRate(-1);
      else if (/^(Digit|Numpad)[0-4]$/.test(combo)) scale(Number(combo.slice(-1)));
      else if (cfg.keysBigger.includes(combo)) grow(1);
      else if (cfg.keysSmaller.includes(combo)) grow(-1);
      else done = false;
      if (done) e.preventDefault();
    });

    // Размер окна. 0 — родной размер видео, 1 — +25 %, 2 — +50 %, 3 — +75 %, 4 — самое большое, какое позволяет браузер
    // (половина экрана, на котором окно). ⇧ + колесо и + / − — по 10 % размера видео. Угол окна, ближний к краю
    // экрана, остаётся на месте, чтобы окно не уезжало за край.
    const aspect = () => (video.videoWidth && video.videoHeight ? video.videoHeight / video.videoWidth : 9 / 16);
    const natural = () => video.videoWidth || 640;
    let want = 0, wantAt = 0; // ширина, о которой уже попросили: окно меняется не мгновенно
    function fit(width) {
      const s = w.screen;
      const fw = w.outerWidth - w.innerWidth, fh = w.outerHeight - w.innerHeight;
      // браузер не даёт окну «картинка в картинке» быть больше половины экрана по ширине и высоте
      const maxW = Math.floor(s.availWidth / 2) - fw, maxH = Math.floor(s.availHeight / 2) - fh;
      width = Math.max(200, Math.min(Math.round(width), maxW));
      let height = Math.round(width * aspect());
      if (height > maxH) { height = maxH; width = Math.round(height / aspect()); }
      const W = width + fw, H = height + fh;
      const sx = s.availLeft ?? 0, sy = s.availTop ?? 0;
      const right = w.screenX + w.outerWidth / 2 > sx + s.availWidth / 2;
      const bottom = w.screenY + w.outerHeight / 2 > sy + s.availHeight / 2;
      let left = right ? w.screenX + w.outerWidth - W : w.screenX;
      let top = bottom ? w.screenY + w.outerHeight - H : w.screenY;
      left = Math.round(Math.min(Math.max(left, sx), sx + s.availWidth - W));
      top = Math.round(Math.min(Math.max(top, sy), sy + s.availHeight - H));
      msg({ type: 'pip-place', x: w.screenX, y: w.screenY, w: w.outerWidth, h: w.outerHeight, bounds: { left, top, width: W, height: H } });
      want = width;
      wantAt = performance.now();
      return width;
    }
    const pct = (width) => `${Math.round((width / natural()) * 100)} %`;
    const said = (asked, width) => osd(width < asked - 2 ? mgT`Размер ${pct(width)} — больше браузер не даёт (половина экрана)` : mgT`Размер ${pct(width)}`);
    function scale(n) {
      if (n === 4) { fit(Infinity); osd(mgT('Самое большое окно (половина экрана)')); return; }
      const asked = natural() * [1, 1.25, 1.5, 1.75][n];
      said(asked, fit(asked));
    }
    // по 10 процентных пунктов от размера видео: 100 → 110 → 120 %
    function grow(dir) {
      const from = performance.now() - wantAt < 600 ? want : w.innerWidth;
      const step = Math.round((from / natural()) * 10) + dir;
      const asked = natural() * Math.max(1, step) / 10;
      said(asked, fit(asked));
    }

    // Кнопки прячутся, когда мышь неподвижна и видео играет
    let idleTimer;
    const wake = () => {
      d.body.classList.remove('idle');
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => { if (!video.paused) d.body.classList.add('idle'); }, 2000);
    };
    on(d, 'mousemove', wake);
    on(d, 'mouseleave', () => { if (!video.paused) d.body.classList.add('idle'); });
    wake();

    care(w, cur.off);
    // скрипт «осиротел» после обновления расширения: место и размер не запомнятся, пока страницу не перезагрузят
    let alive = false; try { alive = !!chrome.runtime?.id; } catch {}
    if (!alive) osd(mgT('Расширение обновлено — перезагрузите страницу, чтобы окно запоминало место и размер'), 6000);
    // окно закрывается не сразу: к тому времени может быть открыто новое — его видео не трогаем
    const mine = cur;
    w.addEventListener('pagehide', () => { if (cur === mine) restore(); }, { once: true });
    sendAwake(); // видео могло уже играть
  }

  // Самое подходящее видео страницы: играющее и крупное
  // Все <video>, в том числе внутри веб-компонентов (открытый shadow DOM)
  function allVideos(root = document, out = []) {
    out.push(...root.querySelectorAll('video'));
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) allVideos(el.shadowRoot, out);
    return out;
  }

  function bestVideo() {
    let best = null, score = 0;
    for (const v of allVideos()) {
      const r = v.getBoundingClientRect();
      const s = r.width * r.height * (v.paused ? 1 : 4) * (v.readyState ? 1 : 0.1);
      if (s > score) { score = s; best = v; }
    }
    return best;
  }

  // Закрыть наше окно. Видео (или фрейм) возвращаем на страницу сразу, не дожидаясь, пока окно закроется:
  // иначе новое окно, открытое следом, осталось бы чёрным, а видео — на странице.
  function closeWin() {
    const w = win;
    restore();
    restoreFrame();
    win = null;
    w?.close();
  }

  // Пока окно открывается, повторные нажатия не считаем
  let opening = false;
  async function open(video) {
    if (opening) return { ok: true };
    opening = true;
    try { return await openNow(video); } finally { opening = false; }
  }

  async function openNow(video = bestVideo() || cur?.video) { // видео уже в окне — тогда повторное нажатие его закроет
    if (isEmbed() && replace) { // мы во встроенном плеере YouTube: окно откроет страница
      window.top.postMessage({ mgPipFrame: 1, t: video?.currentTime || 0, playing: !!video && !video.paused }, '*');
      return { ok: true };
    }
    if (!video && canDoc()) {
      if (fcur) { closeWin(); return { ok: true }; }
      const f = bestFrame();
      if (f) return toggleFrame(f);
    }
    if (!video) {
      return { ok: false, error: document.querySelector('iframe')
        ? mgT('видео во встроенном плеере: щёлкните по нему и нажмите ⌥P ещё раз или кнопку ⧉ над видео')
        : mgT('на странице нет видео') };
    }
    if (win) { // повторное нажатие закрывает окно
      const same = cur?.video === video && !fcur;
      closeWin();
      if (same) return { ok: true };
    }
    if (document.pictureInPictureElement) {
      const same = document.pictureInPictureElement === video;
      await document.exitPictureInPicture().catch(() => {});
      if (same) return { ok: true };
    }
    try {
      // Видео с защитой (DRM: Prime Video, Netflix и т. п.) в своё окно переносить не пробуем — защищённый
      // поток может не пережить переезд; обычная картинка в картинке браузера с ним работает
      if (canDoc() && !video.mediaKeys) await openDoc(video);
      else await nativePip(video);
      return { ok: true };
    } catch (e) {
      closeWin(); // окно могло успеть открыться — пустым его не оставляем
      return { ok: false, error: /activation|gesture/i.test(e.message) ? mgT('Нажмите кнопку ещё раз') : e.message };
    }
  }

  // ---- видео во встроенном плеере YouTube с другого сайта (фрейм).
  // Своё окно браузер открывает только со страницы, а не из фрейма, поэтому в окно переносится весь фрейм.
  // При переносе он перезагружается — продолжаем с той же секунды (параметр start= у плеера YouTube).
  // Время спрашиваем у pip.js внутри фрейма сообщениями.
  const YT_EMBED = /^https?:\/\/(www\.)?youtube(-nocookie)?\.com\/embed\//;
  let fcur = null; // { frame, parent, next, t, playing, off: [] }

  const isEmbed = () => window !== window.top && YT_EMBED.test(location.href);
  function bestFrame() {
    let best = null, score = 0;
    for (const f of document.querySelectorAll('iframe')) {
      if (!YT_EMBED.test(f.src)) continue;
      const r = f.getBoundingClientRect();
      if (r.width * r.height > score) { score = r.width * r.height; best = f; }
    }
    return best;
  }
  let askId = 0;
  function ask(frame) { // { t, playing } от фрейма или null
    return new Promise((done) => {
      const id = `${Date.now()}-${++askId}`;
      const fin = (v) => { removeEventListener('message', got); clearTimeout(timer); done(v); };
      const got = (e) => { if (e.data?.mgPipTime === id) fin({ t: e.data.t, playing: e.data.playing }); };
      const timer = setTimeout(() => fin(null), 400);
      addEventListener('message', got);
      frame.contentWindow?.postMessage({ mgPipAsk: id }, '*');
    });
  }
  function withTime(src, t, play, mark) {
    const u = new URL(src);
    if (mark) u.searchParams.set('mg_pip', mark); else u.searchParams.delete('mg_pip');
    u.searchParams.set('enablejsapi', '1'); // время и состояние плеер сообщает сам (YouTube IFrame API)
    u.searchParams.set('origin', location.origin); // куда плееру слать эти сообщения
    if (t >= 1) u.searchParams.set('start', Math.floor(t)); else u.searchParams.delete('start');
    u.searchParams.set('autoplay', play ? '1' : '0');
    return u.href;
  }

  async function openFrame(frame, st) {
    if (win) closeWin();
    st ||= (await ask(frame)) || { t: 0, playing: true };
    const width = size?.width || 480;
    const height = size?.height || Math.round(width * 9 / 16);
    const w = await window.documentPictureInPicture.requestWindow({ width, height });
    win = w;
    const d = w.document;
    d.documentElement.setAttribute('data-mg-pip', '');
    d.title = document.title;
    const style = d.createElement('style');
    style.textContent = `html, body { margin:0; height:100%; background:#000; overflow:hidden; }
      iframe { position:fixed !important; inset:0 !important; width:100% !important; height:100% !important; border:0 !important;
        max-width:none !important; max-height:none !important; transform:none !important; margin:0 !important; }
      .top { position:fixed; top:6px; left:6px; z-index:2; opacity:0; transition:opacity .2s; }
      body:hover .top { opacity:1; }
      button { all:unset; box-sizing:border-box; height:28px; min-width:28px; display:grid; place-items:center; border-radius:6px; cursor:pointer;
        color:#fff; background:rgba(0,0,0,.55); }
      button:hover { background:rgba(60,60,60,.85); }`;
    d.head.append(style);
    d.body.innerHTML = `<div class="top"><button title="Вернуть видео на страницу">${svg(ICON.back)}</button></div>`;
    mgTr(d.body, true);
    const mark = 1000 + Math.floor(Math.random() * 1e6);
    fcur = { frame, parent: frame.parentNode, next: frame.nextSibling, t: st.t, playing: st.playing, mark, off: [] };
    // у окна нет адреса — без Referer YouTube покажет «Error 153»; background.js подставит адрес страницы
    await msg({ type: 'pip-referer', id: mark, referer: location.origin + '/' });
    frame.remove(); // перенос всё равно перезагружает фрейм — пусть загрузится один раз, уже с нужной секундой
    frame.src = withTime(frame.src, st.t, true, mark);
    d.body.prepend(frame);
    fcur.playing = true;
    // В окне скрипты расширения во фрейм не попадают — время берём из сообщений самого плеера
    const fromPlayer = (e) => {
      if (!fcur || e.source !== frame.contentWindow) return;
      let m; try { m = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch { return; }
      const info = m?.event === 'infoDelivery' || m?.event === 'initialDelivery' ? m.info : null;
      if (!info) return;
      if (typeof info.currentTime === 'number') fcur.t = info.currentTime;
      if (typeof info.playerState === 'number' && info.playerState !== 3 && info.playerState !== -1) {
        const was = fcur.playing;
        fcur.playing = info.playerState === 1;
        if (was !== fcur.playing) sendAwake();
      }
    };
    w.addEventListener('message', fromPlayer);
    // Плеер отвечает, только если «listening» пришло от его родителя — то есть от окна, а не от страницы.
    // Так отправить может только код из самого окна: это делает pip-hook.js (на сайтах, где запрещён
    // код из строк, время не узнаем, и при возврате видео продолжится с момента, когда открыли окно)
    dispatchEvent(new Event('mg-pip-frame-ping'));
    d.querySelector('button').addEventListener('click', () => { msg({ type: 'focus-tab' }); w.close(); });
    care(w, fcur.off);
    const mine = fcur;
    w.addEventListener('pagehide', () => { if (fcur === mine) restoreFrame(); }, { once: true });
    sendAwake();
  }

  function restoreFrame() {
    if (!fcur) return;
    const { frame, parent, next, t, playing, mark, off } = fcur;
    fcur = null;
    off.forEach((f) => f());
    msg({ type: 'pip-referer', id: mark });
    frame.remove();
    frame.src = withTime(frame.src, t, playing);
    if (parent?.isConnected) parent.insertBefore(frame, next?.parentNode === parent ? next : null);
    else frame.remove(); // окно с плеером на сайте уже закрыли
    win = null;
    sendAwake();
  }

  // Открыть окно для фрейма. Щелчок или клавиша во фрейме дают право открыть окно и странице
  // (браузер передаёт его родителям), поэтому окно открывает страница по сообщению фрейма.
  async function toggleFrame(frame, st) {
    if (fcur) { const same = fcur.frame === frame; closeWin(); if (same) return { ok: true }; }
    else if (win) closeWin();
    try { await openFrame(frame, st); return { ok: true }; } catch (e) {
      closeWin();
      return { ok: false, error: /activation|gesture/i.test(e.message) ? mgT('Нажмите кнопку ещё раз') : e.message };
    }
  }

  addEventListener('message', async (e) => {
    const m = e.data;
    if (!m || typeof m !== 'object' || !e.source) return;
    if (m.mgPipAsk && window !== window.top) { // страница спрашивает время видео во фрейме
      const v = bestVideo();
      e.source.postMessage({ mgPipTime: m.mgPipAsk, t: v?.currentTime || 0, playing: !!v && !v.paused && !v.ended }, '*');
    } else if (m.mgPipFrame && window === window.top) { // фрейм просит окно
      const f = fcur?.frame.contentWindow === e.source ? fcur.frame
        : [...document.querySelectorAll('iframe')].find((x) => x.contentWindow === e.source);
      const r = f && canDoc() ? await toggleFrame(f, { t: m.t, playing: m.playing }) : { ok: false };
      if (!r.ok) e.source.postMessage({ mgPipNative: 1 }, '*');
    } else if (m.mgPipNative && window !== window.top) { // не вышло — обычное окно браузера
      nativePip(bestVideo()).catch(() => {});
    }
  });

  async function nativePip(video) {
    if (!video) return;
    if (document.pictureInPictureElement === video) return document.exitPictureInPicture();
    video.removeAttribute('disablepictureinpicture'); // сайт запретил — но пользователь сам попросил
    return video.requestPictureInPicture();
  }

  // ---- экран не гаснет, пока видео играет в картинке в картинке (наше окно или окно браузера).
  // Сам браузер держит экран, только пока видео видно на вкладке; держит background.js через chrome.power.
  let awakeSent = false;
  function sendAwake(force) {
    const v = cur?.video || document.pictureInPictureElement;
    const on = keepAwake && (fcur ? fcur.playing : !!v && !v.paused && !v.ended);
    if (on === awakeSent && !force) return;
    awakeSent = on;
    msg({ type: 'pip-awake', on });
  }
  // окно браузера (DRM, фреймы) и пауза/пуск видео на странице, пока оно в нём
  for (const t of ['enterpictureinpicture', 'leavepictureinpicture', 'play', 'pause', 'ended']) addEventListener(t, () => sendAwake(), true);
  addEventListener('pagehide', () => { if (awakeSent) msg({ type: 'pip-awake', on: false }); });

  window.__mgPip = { open, isOpen: () => !!win || !!document.pictureInPictureElement, frameState: () => fcur && { t: fcur.t, playing: fcur.playing, src: fcur.frame.src }, autoState: () => ({ handlerOn, noHandler, autoOpened }), autoOpen };

  // Запросы сайта и браузера (pip-hook.js): вместо родного окна — наше
  addEventListener('mg-pip-request', (e) => {
    const v = e.composedPath()[0];
    if (!replace || !(canDoc() || isEmbed()) || v?.localName !== 'video' || v.mediaKeys) return;
    e.preventDefault();
    open(v);
  }, true);
  addEventListener('mg-pip-exit', () => closeWin());

  // ---- уход с вкладки. Браузер с автоматической картинкой в картинке вызывает обработчик
  // «enterpictureinpicture» и разрешает открыть окно без клика. Обработчик есть, только пока видео играет,
  // иначе браузер открывал бы окно и для стоящего на паузе. При возвращении на вкладку окно закрывается.
  let autoOpened = false;
  let handlerOn = false;
  let noHandler = false; // браузер не знает такого действия — пробуем открыть при скрытии вкладки
  const playing = () => allVideos()
    .find((v) => !v.paused && !v.ended && v.readyState > 2 && v.getBoundingClientRect().width >= 160);
  async function autoOpen() {
    const v = playing();
    if (!v || win) return;
    const r = await open(v);
    if (r.ok && win) autoOpened = true;
  }
  function syncAuto() {
    if (window !== window.top || !navigator.mediaSession || noHandler) return;
    const want = replace && auto && canDoc() && !win && !!playing();
    if (want === handlerOn) return;
    try {
      navigator.mediaSession.setActionHandler('enterpictureinpicture', want ? autoOpen : null);
      handlerOn = want;
    } catch { noHandler = true; }
  }
  for (const t of ['play', 'playing', 'pause', 'ended', 'emptied']) addEventListener(t, syncAuto, true);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (autoOpened) closeWin();
    } else if (noHandler && replace && auto) {
      autoOpen(); // сработает, только если браузер ещё считает недавний клик по странице
    }
  });

  // Alt/⌥ + P на странице: клавишу ловит pip-hook.js с document_start, раньше плеера сайта
  addEventListener('mg-pip-key', async () => {
    const r = await open();
    if (!r.ok) note(mgT`Картинка в картинке: ${r.error}`);
  });

  // Короткое сообщение на странице (для Alt/⌥+P, где нет панели над видео)
  function note(text) {
    const host = document.createElement('div');
    host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;left:50%;top:16px;transform:translateX(-50%);';
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = '<div style="padding:9px 14px;border-radius:9px;background:rgba(20,20,26,.92);color:#fff;font:500 13px/1.35 system-ui,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.35);max-width:520px"></div>';
    root.firstChild.textContent = text;
    (document.fullscreenElement || document.documentElement).append(host);
    setTimeout(() => host.remove(), 4000);
  }
})();
