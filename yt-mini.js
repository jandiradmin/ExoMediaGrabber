// YouTube, страница просмотра: при прокрутке к комментариям играющее видео уменьшается и остаётся в углу.
// Плеер не переносится, а только закрепляется стилями (position: fixed): видео не прерывается, кнопки, субтитры,
// реклама и колесо громкости работают как обычно. Настоящую картинку в картинке браузер разрешает открыть
// только по клику, поэтому для неё в мини-плеере есть кнопка.
(() => {
  if (window.__mgYtMini || window.top !== window) return;
  window.__mgYtMini = true;

  const MINI = '#movie_player[data-mg-mini]';
  const css = document.createElement('style');
  css.textContent = `
    ${MINI} { position: fixed !important; left: auto !important; top: auto !important; right: 16px !important; bottom: 16px !important;
      width: clamp(280px, 30vw, 480px) !important; height: auto !important; aspect-ratio: 16 / 9; border-radius: 12px !important; overflow: hidden !important;
      z-index: 2018 !important; background: #000 !important; box-shadow: 0 4px 24px rgba(0,0,0,.45) !important; }
    /* с именем перехода контейнер — отдельный слой, и мини-плеер оказался бы под колонкой «Далее» */
    :is(#player-container, #player-full-bleed-container, #full-bleed-container):has(${MINI}) { view-transition-name: none !important; }
    ${MINI} :is(.ytp-size-button, .ytp-miniplayer-button, .ytp-chrome-top, .ytp-cards-teaser, .ytp-ce-element, .ytp-paid-content-overlay) { display: none !important; }
    .mg-mini-bar { position: absolute; top: 6px; right: 6px; z-index: 100; display: none; opacity: 0; transition: opacity .15s; }
    ${MINI} > .mg-mini-bar { display: block; }
    ${MINI}:is(:hover, :focus-within) > .mg-mini-bar { opacity: 1; }`;

  const bar = document.createElement('div');
  bar.className = 'mg-mini-bar';
  const root = bar.attachShadow({ mode: 'closed' });
  const svg = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  root.innerHTML = `<style>
      .b { display: flex; justify-content: flex-end; gap: 4px; }
      button { all: unset; box-sizing: border-box; width: 30px; height: 30px; display: grid; place-items: center; border-radius: 8px; cursor: pointer; color: #fff; background: rgba(0,0,0,.6); }
      button:hover { background: #5b5bd6; } button:focus-visible { outline: 2px solid #fff; }
      .t { margin-top: 5px; padding: 5px 9px; border-radius: 7px; background: rgba(20,20,26,.92); color: #fff; font: 500 12px/1.3 system-ui, sans-serif; max-width: 240px; }
      .t:empty { display: none; }
    </style><div class="b">
      <button data-a="pip" title="Картинка в картинке" aria-label="Картинка в картинке">${svg('<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="11" width="6.5" height="5" rx="1" fill="currentColor"/>')}</button>
      <button data-a="off" title="Убрать мини-плеер" aria-label="Убрать мини-плеер">${svg('<path d="M6 6l12 12M18 6L6 18"/>')}</button>
    </div><div class="t"></div>`;
  const tr = () => mgTr(root);
  tr();
  mgLang.onChange(tr);

  let enabled = false;  // пока не прочитали настройки
  let mini = null;      // закреплённый плеер
  let closed = '';      // ролик, для которого нажали крестик: до возвращения к плееру не показываем
  let leaving = false;  // идёт переход на другую страницу

  const idNow = () => new URLSearchParams(location.search).get('v') || '';
  const inPip = (v) => !!window.__mgPip?.isOpen() || document.pictureInPictureElement === v;

  function off() {
    if (!mini) return;
    mini.removeAttribute('data-mg-mini');
    mini = null;
    bar.remove();
    root.querySelector('.t').textContent = '';
    dispatchEvent(new Event('resize')); // плеер пересчитывает размер кнопок и видео
  }
  function on(p) {
    if (!css.isConnected) document.documentElement.append(css);
    p.append(bar);
    p.setAttribute('data-mg-mini', '');
    mini = p;
    dispatchEvent(new Event('resize'));
  }

  function update() {
    const p = document.querySelector('ytd-watch-flexy #movie_player');
    if (mini && mini !== p) off();
    const v = p?.querySelector('video');
    if (!enabled || leaving || !v || location.pathname !== '/watch' || document.fullscreenElement || inPip(v)) return off();
    const r = p.parentElement.getBoundingClientRect(); // место плеера на странице остаётся за ним
    if (!r.height) return off();
    const top = document.querySelector('#masthead-container')?.getBoundingClientRect().bottom || 0;
    if (r.bottom > Math.max(0, top)) { closed = ''; return off(); }
    if (closed && closed === idNow()) return off();
    if (!mini && !v.paused && !v.ended) on(p); // поставили на паузу уже в углу — остаётся
  }
  let frame = 0;
  const soon = () => { frame ||= requestAnimationFrame(() => { frame = 0; update(); }); };

  root.addEventListener('click', async (e) => {
    const a = e.target.closest('button')?.dataset.a;
    if (a === 'off') { closed = idNow() || '-'; off(); }
    if (a === 'pip') {
      const v = mini?.querySelector('video');
      const r = v && await window.__mgPip?.open(v);
      if (r && !r.ok) root.querySelector('.t').textContent = r.error;
      update();
    }
  });
  // нажатия по кнопкам не должны доходить до плеера
  for (const t of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'keydown', 'keyup']) bar.addEventListener(t, (e) => e.stopPropagation());

  addEventListener('scroll', soon, { passive: true });
  addEventListener('resize', soon, { passive: true });
  for (const t of ['play', 'playing']) addEventListener(t, soon, true);
  // видео ушло в окно «картинка в картинке» или вернулось оттуда (pip.js); вкладка тогда может быть скрыта, кадра не ждём
  for (const t of ['mg-pip-home', 'mg-pip-closed', 'enterpictureinpicture', 'leavepictureinpicture']) addEventListener(t, () => update(), true);
  document.addEventListener('fullscreenchange', update);
  document.addEventListener('yt-navigate-start', () => { leaving = true; off(); });
  document.addEventListener('yt-navigate-finish', () => { leaving = false; soon(); });

  const read = (saved) => { enabled = !!mgMerge('pip', saved).scroll; update(); };
  chrome.storage.local.get('pip').then((r) => read(r.pip)).catch(() => {});
  chrome.storage.onChanged.addListener((c) => { if (c.pip) read(c.pip.newValue); });
})();
