// YouTube (MAIN world): громкость колесом над плеером, скорость — колесом с клавишей или сочетаниями из настроек.
// Идём через API плеера, чтобы его собственные ползунок и меню скорости показывали то же самое.
(() => {
  if (window.__mgYoutubePlayer) return;
  window.__mgYoutubePlayer = true;

  const MIN_RATE = 0.1;
  const MAX_RATE = 4;
  // Полный набор настроек кладёт youtube.js. Общие файлы сюда не подключить:
  // браузер вставляет каждый файл один раз, и settings.js достаётся другому миру.
  const OFF = { volume: false, speed: false };
  let raw = null;
  let cfg = OFF;
  function conf() {
    const now = document.documentElement.getAttribute('data-mg-player');
    if (now !== raw) {
      raw = now;
      try { cfg = JSON.parse(now) || OFF; } catch { cfg = OFF; }
    }
    return cfg;
  }
  const playerOf = () => {
    const p = document.querySelector('#movie_player');
    return p && typeof p.setVolume === 'function' && p.getClientRects().length ? p : null;
  };

  let osd = null;
  let osdTimer = null;
  function show(player, text) {
    if (!osd) {
      osd = document.createElement('div');
      osd.style.cssText = 'position:absolute;z-index:70;top:14%;left:50%;transform:translateX(-50%);padding:8px 16px;border-radius:8px;'
        + 'background:rgba(0,0,0,.65);color:#fff;font:600 20px/1.2 Roboto,system-ui,sans-serif;pointer-events:none;';
    }
    if (osd.parentNode !== player) player.append(osd);
    osd.textContent = text;
    osd.style.display = 'block';
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => { osd.style.display = 'none'; }, 900);
  }

  function changeVolume(player, dir) {
    const now = player.isMuted() ? 0 : player.getVolume();
    const v = Math.min(100, Math.max(0, Math.round(now / conf().volStep + dir) * conf().volStep));
    if (v > 0 && player.isMuted()) player.unMute();
    player.setVolume(v);
    remember({ volume: v });
    show(player, conf().text.vol.replace('{0}', v));
  }

  function setRate(player, want, silent) {
    const video = player.querySelector('video');
    if (!video) return;
    const r = Math.min(MAX_RATE, Math.max(MIN_RATE, Math.round(want * 100) / 100));
    if (r >= 0.25 && r <= 2) player.setPlaybackRate(r);
    if (Math.abs(video.playbackRate - r) > 0.001) video.playbackRate = r;
    if (silent) return;
    remember({ rate: r });
    show(player, conf().text.rate.replace('{0}', String(r).replace('.', conf().text.dot)));
  }
  function changeRate(player, dir) {
    const { speedStep } = conf();
    const now = player.querySelector('video')?.playbackRate || 1;
    setRate(player, (Math.round(now / speedStep) + dir) * speedStep);
  }

  // ---- качество и память о громкости и скорости: применяются один раз на каждый ролик
  const KEY = 'mg-player'; // localStorage самого YouTube, общий для вкладок
  const LEVELS = ['highres', 'hd2880', 'hd2160', 'hd1440', 'hd1080', 'hd720', 'large', 'medium', 'small', 'tiny'];
  const recall = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  function remember(part) {
    try { localStorage.setItem(KEY, JSON.stringify({ ...recall(), ...part })); } catch { /* хранилище недоступно */ }
  }
  const isAd = (player) => player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting');
  const idOf = (player) => player.getVideoData?.()?.video_id || '';
  let soundId = ''; // ролик, для которого громкость и скорость уже выставлены
  let qualityId = '';

  function prepare() {
    const player = playerOf();
    const id = player && idOf(player);
    if (!id || isAd(player)) return;
    const c = conf();
    if (soundId !== id) {
      const { volume, rate } = recall();
      if (c.keepVolume && Number.isFinite(volume) && player.getVolume() !== volume) player.setVolume(volume);
      shareVolume(player);
      if (c.keepSpeed && Number.isFinite(rate) && !player.getVideoData().isLive) setRate(player, rate, true);
      soundId = id;
    }
    if (qualityId !== id) {
      const have = player.getAvailableQualityLevels?.().filter((q) => q !== 'auto') || [];
      if (!have.length) return; // список придёт позже, попробуем на следующем событии
      qualityId = id;
      if (!c.quality) return;
      const best = have.filter((q) => LEVELS.includes(q) && LEVELS.indexOf(q) >= LEVELS.indexOf(c.quality))
        .sort((a, b) => LEVELS.indexOf(a) - LEVELS.indexOf(b))[0];
      if (best) player.setPlaybackQualityRange?.(best, best);
    }
  }
  // События медиа не всплывают, но на фазе захвата видны
  for (const t of ['loadeddata', 'canplay', 'playing']) {
    addEventListener(t, (e) => { if (e.target.closest?.('#movie_player')) prepare(); }, true);
  }

  // Громкость плеера для окна «картинка в картинке»: у громких роликов YouTube приглушает сам элемент video,
  // и по нему окно показало бы, например, 43 % вместо 80 %
  const shareVolume = (p) => { try { document.documentElement.dataset.mgYtVolume = p.getVolume(); } catch {} };
  addEventListener('volumechange', () => { const p = playerOf(); if (p) shareVolume(p); }, true);
  // Окно «картинка в картинке» (pip.js) спрашивает громкость перед каждым шагом: видео тогда в другом документе,
  // и его volumechange досюда не доходит
  document.addEventListener('mg-yt-volume-ask', () => { const p = document.querySelector('#movie_player'); if (typeof p?.getVolume === 'function') shareVolume(p); });
  // Громкость и скорость из окна «картинка в картинке» (pip.js): передаём плееру и запоминаем,
  // иначе плеер вернёт свои значения
  document.addEventListener('mg-yt-sound', (e) => {
    const p = document.querySelector('#movie_player');
    if (typeof p?.setVolume !== 'function') return;
    let s; try { s = JSON.parse(e.detail); } catch { return; }
    if (Number.isFinite(s.volume)) {
      p.setVolume(s.volume);
      if (s.muted || s.volume === 0) p.mute(); else p.unMute();
      remember({ volume: s.volume });
      shareVolume(p);
    }
    if (Number.isFinite(s.rate)) {
      if (s.rate >= 0.25 && s.rate <= 2) p.setPlaybackRate(s.rate);
      if (!p.getVideoData?.()?.isLive) remember({ rate: s.rate });
    }
    // кнопки окна «картинка в картинке»: следующий ролик; предыдущий — в плейлисте, иначе к началу ролика
    if (s.go === 'next') p.nextVideo?.();
    if (s.go === 'prev') { if ((p.getPlaylistIndex?.() ?? -1) > 0) p.previousVideo?.(); else p.seekTo?.(0, true); }
  });

  // Меню и ползунок самого YouTube: запоминаем, только если недавно был жест пользователя,
  // иначе сохранился бы сброс, который плеер делает при загрузке ролика
  let gesture = 0;
  for (const t of ['pointerdown', 'pointermove', 'keydown']) {
    addEventListener(t, (e) => { if (t !== 'pointermove' || e.buttons) gesture = performance.now(); }, { capture: true, passive: true });
  }
  for (const t of ['volumechange', 'ratechange']) {
    addEventListener(t, (e) => {
      const player = playerOf();
      if (!player || !player.contains(e.target) || performance.now() - gesture > 1000) return;
      if (isAd(player) || !e.target.readyState || idOf(player) !== soundId) return;
      if (t === 'volumechange') remember({ volume: player.getVolume() });
      else if (!player.getVideoData().isLive) remember({ rate: e.target.playbackRate });
    }, true);
  }

  // Щипок на трекпаде тоже приходит как wheel с ctrlKey. Если клавишу мы видели, это точно она.
  // Когда впереди другое приложение, нажатия до страницы не доходят — тогда узнаём щипок по виду события:
  // браузер ставит ему ровно один «щелчок» (±120) при маленьком дробном сдвиге.
  let ctrlDown = false;
  for (const t of ['keydown', 'keyup', 'mousemove']) {
    addEventListener(t, (e) => { ctrlDown = e.ctrlKey; }, { capture: true, passive: true });
  }
  addEventListener('blur', () => { ctrlDown = false; });

  const isPinch = (e) => e.ctrlKey && !ctrlDown
    && (!e.deltaY || (Math.abs(e.wheelDeltaY) === 120 && Math.abs(e.deltaY) < 40 && !Number.isInteger(e.deltaY)));

  // Щелчок колеса — один шаг; у трекпада событий много, копим пройденный путь
  let acc = 0;
  let lastWheel = 0;
  function steps(e) {
    const d = e.deltaY || e.deltaX; // с Shift колесо приходит как горизонтальное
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

  // Встроенный плеер (/embed/ на чужом сайте): вся страница — это плеер, а его кнопки
  // в новом интерфейсе лежат вне #movie_player
  const embed = location.pathname.startsWith('/embed/');

  addEventListener('wheel', (e) => {
    if (e.metaKey || isPinch(e)) return;
    const held = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean);
    const speed = held.length > 0;
    if (speed ? !conf().speed || !held.every((m) => conf().wheelMods.includes(m)) : !conf().volume) return;
    const player = playerOf();
    if (!player) return;
    const path = e.composedPath();
    if (!embed && !path.includes(player) && !path.some((n) => n.dataset?.mgOverlay !== undefined)) return;
    if (path.some((n) => n.classList?.contains('ytp-popup') || n.classList?.contains('ytp-playlist-menu'))) return;
    if (!speed && Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const dir = steps(e);
    if (dir) (speed ? changeRate : changeVolume)(player, dir);
  }, { capture: true, passive: false });

  addEventListener('keydown', (e) => {
    const c = conf();
    const combo = c.speed && mgCombo(e);
    if (!combo) return;
    const act = c.keysFaster.includes(combo) ? 1 : c.keysSlower.includes(combo) ? -1 : c.keysReset.includes(combo) ? 0 : null;
    if (act === null) return;
    const t = e.composedPath()[0];
    if (t?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName || '')) return;
    const player = playerOf();
    if (!player) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (act) changeRate(player, act); else setRate(player, 1);
  }, true);
})();
