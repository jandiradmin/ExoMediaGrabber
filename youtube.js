// YouTube: плотная сетка главной, скрытие Shorts и игр, кнопка настроек в шапке сайта.
// Скорость и громкость колесом — в youtube-player.js (MAIN world), настройки он читает из data-атрибутов <html>.
(() => {
  if (window.__mgYoutube) return;
  window.__mgYoutube = true;
  // Плеер, встроенный в чужой сайт (youtube.com/embed, youtube-nocookie.com): только передаём настройки
  // в youtube-player.js, без сетки и кнопки в шапке
  const framed = window.top !== window;

  let cfg = mgMerge('youtube');

  const HOME = 'html[data-mg-grid] ytd-browse[page-subtype="home"] ytd-rich-grid-renderer > #contents';
  const ITEM = `${HOME} > ytd-rich-item-renderer`;
  const CSS = `
    /* Столько колонок, сколько помещается карточек шириной от --mg-minw, но не больше --mg-cols */
    ${HOME} {
      display: grid !important; gap: 20px 12px; align-items: start; box-sizing: border-box;
      width: 100% !important; min-width: 100% !important; flex: 1 1 100% !important; align-self: stretch !important; max-width: none !important; margin: 0 !important; padding: 16px 16px 0 !important;
      grid-template-columns: repeat(auto-fill, minmax(min(100%, max(var(--mg-minw), (100% - (var(--mg-cols) - 1) * 12px) / var(--mg-cols))), 1fr));
    }
    ${HOME} > * { grid-column: 1 / -1; }
    ${ITEM} { grid-column: auto; container-type: inline-size; width: auto !important; max-width: none !important; min-width: 0; margin: 0 !important; }

    /* Подписи уменьшаются вместе с карточкой, но не мельче 12/11 px */
    ${ITEM} .ytLockupMetadataViewModelTitle,
    ${ITEM} .ytLockupMetadataViewModelTitle > span { font-size: clamp(12px, 8px + 1.9cqw, 16px) !important; line-height: 1.3 !important; }
    ${ITEM} .ytContentMetadataViewModelMetadataRow,
    ${ITEM} .ytContentMetadataViewModelMetadataRow * { font-size: clamp(11px, 7.5px + 1.5cqw, 14px) !important; line-height: 1.35 !important; }
    @container (max-width: 330px) {
      ${ITEM} .ytLockupMetadataViewModelAvatar { zoom: .67; }
      ${ITEM} .ytLockupMetadataViewModelMenuButton { zoom: .75; }
      ${ITEM} .ytLockupMetadataViewModelTextContainer { padding-right: 18px !important; }
      ${ITEM} .ytThumbnailBottomOverlayViewModelBadgeContainer { zoom: .85; }
    }
    @container (max-width: 190px) { ${ITEM} .ytLockupMetadataViewModelAvatar { display: none !important; } }

    html[data-mg-noshorts] ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts]),
    html[data-mg-noshorts] ytd-reel-shelf-renderer,
    html[data-mg-noshorts] grid-shelf-view-model:has(a[href^="/shorts/"]),
    html[data-mg-noshorts] ytd-browse:is([page-subtype="home"], [page-subtype="subscriptions"]) ytd-rich-item-renderer:has(a[href^="/shorts/"]),
    html[data-mg-noshorts] ytd-search ytd-video-renderer:has(a[href^="/shorts/"]),
    html[data-mg-noshorts] ytd-guide-entry-renderer:has(a[title="Shorts"]),
    html[data-mg-noshorts] ytd-mini-guide-entry-renderer:has(a[title="Shorts"]),
    html[data-mg-nogames] ytd-rich-section-renderer:has(a[href^="/playables"]),
    html[data-mg-nogames] ytd-rich-item-renderer:has(a[href^="/playables"]),
    html[data-mg-nogames] ytd-guide-entry-renderer:has(a[href^="/playables"]) { display: none !important; }
  `;

  function apply() {
    const h = document.documentElement;
    const flag = (name, on) => h.toggleAttribute(`data-mg-${name}`, !!on);
    flag('grid', cfg.grid);
    flag('noshorts', cfg.noShorts);
    flag('nogames', cfg.noGames);
    h.setAttribute('data-mg-player', JSON.stringify({ ...cfg, text: { vol: mgT('Громкость {0}%'), rate: mgT('Скорость {0}×'), dot: mgNum(0.5)[1] } })); // для youtube-player.js
    h.style.setProperty('--mg-cols', cfg.cols);
    h.style.setProperty('--mg-minw', `${cfg.minw}px`);
  }

  if (framed) {
    apply();
    chrome.storage.local.get('youtube').then((r) => { cfg = mgMerge('youtube', r.youtube); apply(); }).catch(() => {});
    chrome.storage.onChanged.addListener((c) => { if (c.youtube) { cfg = mgMerge('youtube', c.youtube.newValue); apply(); } });
    return;
  }

  const style = document.createElement('style');
  style.textContent = CSS;
  document.documentElement.append(style);

  // ---- кнопка и панель настроек в шапке
  const host = document.createElement('div');
  host.style.cssText = 'display:inline-block;margin-right:8px;';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
    <style>
      :host { color: var(--yt-spec-text-primary, #0f0f0f); font: 500 13px/1.3 Roboto, system-ui, sans-serif; }
      #gear { all: unset; box-sizing: border-box; width: 36px; height: 36px; display: grid; place-items: center; border-radius: 50%; cursor: pointer; }
      #gear:hover, #gear:focus-visible { background: rgba(128,128,128,.22); }
      #panel { position: fixed; top: 56px; right: 16px; z-index: 5000; width: 290px; padding: 14px 16px; border-radius: 12px; box-sizing: border-box;
        background: var(--yt-spec-menu-background, #fff); box-shadow: 0 4px 24px rgba(0,0,0,.3); display: none; }
      #panel.open { display: block; }
      label { display: flex; align-items: center; gap: 8px; padding: 6px 0; cursor: pointer; }
      .r { display: block; padding: 4px 0 4px 24px; cursor: default; }
      .r span { display: flex; justify-content: space-between; }
      input[type=range] { width: 100%; margin: 4px 0 0; }
      .off { opacity: .4; pointer-events: none; }
      #all { all: unset; display: block; padding: 8px 0 2px; cursor: pointer; text-decoration: underline; }
      #all:focus-visible { outline: 2px solid #5b5bd6; }
      small { display: block; padding-left: 24px; opacity: .7; font-weight: 400; }
      hr { border: 0; border-top: 1px solid rgba(128,128,128,.3); margin: 8px 0; }
    </style>
    <button id="gear" title="ExoMediaGrabber: вид YouTube" aria-label="ExoMediaGrabber: вид YouTube">
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3.5" y="4.5" width="4.6" height="6"/><rect x="9.7" y="4.5" width="4.6" height="6"/><rect x="15.9" y="4.5" width="4.6" height="6"/><rect x="3.5" y="13.5" width="4.6" height="6"/><rect x="9.7" y="13.5" width="4.6" height="6"/><rect x="15.9" y="13.5" width="4.6" height="6"/></svg>
    </button>
    <div id="panel">
      <label><input type="checkbox" data-k="grid"> Своя сетка на главной</label>
      <div id="gridOpts">
        <label class="r"><span>Колонок не больше <b data-v="cols"></b></span><input type="range" data-k="cols" min="3" max="10" step="1"></label>
        <label class="r"><span>Превью не уже <b data-v="minw"></b></span><input type="range" data-k="minw" min="140" max="400" step="10"></label>
        <small id="now"></small>
      </div>
      <hr>
      <label><input type="checkbox" data-k="noShorts"> Скрыть Shorts</label>
      <label><input type="checkbox" data-k="noGames"> Скрыть игры (Playables)</label>
      <label><input type="checkbox" data-k="sideButtons"> Кнопки меню «⋮» под роликами справа</label>
      <hr>
      <label><input type="checkbox" data-k="volume"> Громкость колесом над видео</label>
      <label><input type="checkbox" data-k="speed"> Управление скоростью</label>
      <button id="all">Клавиши, шаги, голос и всё остальное…</button>
    </div>`;
  mgTr(root);
  mgLang.onChange(() => { apply(); render(); });
  const $ = (s) => root.querySelector(s);
  const panel = $('#panel');

  function render() {
    for (const i of root.querySelectorAll('input')) {
      if (i.type === 'checkbox') i.checked = cfg[i.dataset.k]; else i.value = cfg[i.dataset.k];
    }
    $('[data-v=cols]').textContent = cfg.cols;
    $('[data-v=minw]').textContent = `${cfg.minw} × ${Math.round(cfg.minw * 9 / 16)}`;
    $('#gridOpts').classList.toggle('off', !cfg.grid);
    const grid = document.querySelector(HOME);
    const n = grid?.offsetWidth ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 0;
    $('#now').textContent = n ? mgT`Сейчас в ряд помещается: ${n}` : '';
  }

  root.addEventListener('input', (e) => {
    const i = e.target;
    cfg = { ...cfg, [i.dataset.k]: i.type === 'checkbox' ? i.checked : +i.value };
    apply();
    render();
  });
  root.addEventListener('change', () => { chrome.storage.local.set({ youtube: cfg }).catch(() => {}); });
  $('#all').onclick = () => { panel.classList.remove('open'); chrome.runtime.sendMessage({ type: 'options' }).catch(() => {}); };
  $('#gear').onclick = () => { panel.classList.toggle('open'); render(); };
  document.addEventListener('pointerdown', (e) => { if (!e.composedPath().includes(host)) panel.classList.remove('open'); }, true);
  // клавиши в панели не должны управлять плеером
  for (const t of ['keydown', 'keyup', 'keypress']) host.addEventListener(t, (e) => e.stopPropagation());
  addEventListener('resize', () => { if (panel.classList.contains('open')) render(); });

  function mountGear() {
    if (host.isConnected) return;
    const buttons = document.querySelector('ytd-masthead #end #buttons');
    if (buttons) buttons.before(host);
  }

  apply();
  chrome.storage.local.get('youtube').then((r) => { cfg = mgMerge('youtube', r.youtube); apply(); render(); }).catch(() => {});
  chrome.storage.onChanged.addListener((c) => {
    if (c.youtube) { cfg = mgMerge('youtube', c.youtube.newValue); apply(); render(); }
  });
  for (const t of ['DOMContentLoaded', 'yt-navigate-finish', 'yt-page-data-updated']) document.addEventListener(t, mountGear);
  const timer = setInterval(() => { mountGear(); if (host.isConnected) clearInterval(timer); }, 500);
})();
