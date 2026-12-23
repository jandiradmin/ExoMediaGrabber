// MAIN world, document_start. Сайты (YouTube и др.) и автоматическая картинка в картинке браузера
// открывают окно через video.requestPictureInPicture(). Подменяем её: просим pip.js (изолированный мир)
// открыть окно расширения. Событие отправляется синхронно, поэтому жест пользователя не теряется.
// Если pip.js отказался (функция выключена, фрейм), работает обычная картинка в картинке.
(() => {
  if (window.__mgPipHook) return;
  window.__mgPipHook = true;
  const proto = HTMLVideoElement.prototype;
  const origRequest = proto.requestPictureInPicture;
  const desc = Object.getOwnPropertyDescriptor(Document.prototype, 'pictureInPictureElement');
  const origExit = Document.prototype.exitPictureInPicture;
  if (!origRequest || !desc) return;
  let ours = null; // видео в окне расширения
  // Конструкторы — сразу: этот код может выполниться и для видео из уже закрытого окна «картинка в картинке»,
  // а у закрытого окна глобальные имена пропадают
  const CE = window.CustomEvent, Ev = window.Event, top = window;

  const fake = { width: 0, height: 0, onresize: null, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; } };
  Object.defineProperty(proto, 'requestPictureInPicture', {
    configurable: true, writable: true,
    value: function requestPictureInPicture() {
      const ok = !this.dispatchEvent(new CE('mg-pip-request', { bubbles: true, composed: true, cancelable: true }));
      if (!ok) return origRequest.call(this);
      ours = ours === this ? null : this; // повторный вызов для того же видео закрывает окно
      return Promise.resolve(fake);
    },
  });
  Object.defineProperty(Document.prototype, 'pictureInPictureElement', {
    configurable: true,
    get() { return (this === document && ours) || desc.get.call(this); },
  });
  Object.defineProperty(Document.prototype, 'exitPictureInPicture', {
    configurable: true, writable: true,
    value: function exitPictureInPicture() {
      if (this === document && ours) { ours = null; top.dispatchEvent(new Ev('mg-pip-exit')); return Promise.resolve(); }
      return origExit.call(this);
    },
  });
  window.addEventListener('mg-pip-closed', () => { ours = null; });

  // Пока видео в окне pip.js (метка data-mg-in-pip), его pause() со стороны сайта не выполняется: плееры вроде
  // Playerjs ставят паузу, когда их место на странице опустело или видео сменило документ. Кнопки окна
  // работают из изолированного мира pip.js, где pause() родная, — их это не касается.
  const media = HTMLMediaElement.prototype;
  const origPause = media.pause;
  let told = false, ownPause = false; // ownPause — паузу просит окно через Playerjs, её не трогаем
  Object.defineProperty(media, 'pause', {
    configurable: true, writable: true,
    value: function pause() {
      if (!ownPause && this.hasAttribute?.('data-mg-in-pip') && !this.ended) {
        if (!told) { told = true; console.info('ExoMediaGrabber: сайт поставил видео в окне «картинка в картинке» на паузу — пропущено'); }
        return;
      }
      return origPause.call(this);
    },
  });

  // Плееры Playerjs (filmix и многие кинотеатры): окно pip.js меняет громкость, скорость и серию их командами
  // (player.api(...)), тогда плеер сайта знает о переменах и не возвращает своё. Экземпляры Playerjs лежат
  // в window.pljssglobal; если его нет — ищем глобальные объекты с api() и конструктором Playerjs.
  const pjs = () => {
    const list = [];
    try { for (const p of Object.values(window.pljssglobal || {})) if (typeof p?.api === 'function') list.push(p); } catch {}
    if (!list.length && typeof window.Playerjs === 'function') {
      for (const k of ['player', 'playerjs', 'pjs']) { try { const p = window[k]; if (typeof p?.api === 'function') list.push(p); } catch {} }
    }
    return list.find((p) => { try { return p.api('playing'); } catch { return false; } }) || list[0] || null;
  };
  const pjsState = () => {
    const p = pjs();
    if (!p) return { has: false };
    const get = (c) => { try { return p.api(c); } catch { return undefined; } };
    return { has: true, id: get('playlist_id') ?? null, len: Number(get('playlist_length')) || 0, title: String(get('title') ?? '') };
  };
  const share = () => { document.documentElement.dataset.mgPjs = JSON.stringify(pjsState()); };
  document.addEventListener('mg-pjs-ask', share);
  document.addEventListener('mg-pjs', (e) => {
    const p = pjs();
    if (!p) return share();
    let s; try { s = JSON.parse(e.detail); } catch { return; }
    try {
      if (Number.isFinite(s.volume)) { p.api('volume', s.volume / 100); p.api(s.volume ? 'unmute' : 'mute'); }
      if (typeof s.muted === 'boolean') p.api(s.muted ? 'mute' : 'unmute');
      if (Number.isFinite(s.rate)) p.api('speed', s.rate);
      if (s.go === 'next' || s.go === 'prev') p.api(s.go);
      if (s.pause) { ownPause = true; try { p.api('pause'); } finally { ownPause = false; } }
    } catch {}
    share();
  });

  // Встроенный плеер YouTube в окне pip.js: раз в секунду просим его сообщать время и состояние.
  // Таймер — самого окна, иначе плеер не примет сообщение (оно должно прийти от его родителя).
  window.addEventListener('mg-pip-frame-ping', () => {
    const w = window.documentPictureInPicture?.window;
    try {
      w?.setInterval(`document.querySelector('iframe')?.contentWindow?.postMessage('{"event":"listening","id":1,"channel":"widget"}', '*')`, 1000);
    } catch {}
  });

  // Alt/⌥ + P. Ловим здесь, с document_start на window: плееры (Prime Video и др.) сами перехватывают клавиши.
  window.addEventListener('keydown', (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.code !== 'KeyP') return;
    const t = e.composedPath()[0];
    if (t?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName || '')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    window.dispatchEvent(new Event('mg-pip-key')); // pip.js откроет окно — синхронно, жест не теряется
  }, true);
})();
