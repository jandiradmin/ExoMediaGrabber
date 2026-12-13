'use strict';
// Правая кнопка, выделение и чистое копирование.
// Работает с document_start во всех фреймах. Обработчики ставятся сразу (с захватом на window),
// чтобы успеть раньше обработчиков страницы; что делать, решается по настройкам, когда они загрузятся.
(() => {
  if (window.__mgUnlock) return; // уже внедрён (повторный executeScript)

  // Сайт — адрес верхней страницы вкладки, даже если мы во фрейме
  const topHost = (() => {
    try {
      const a = location.ancestorOrigins;
      const u = new URL(a?.length ? a[a.length - 1] : location.href);
      return /^https?:$/.test(u.protocol) ? u.hostname : u.protocol;
    } catch { return ''; }
  })();

  const S = { cfg: mgMerge('unlock'), tab: null, on: false };
  // tab: null — как решено для сайта, true/false — включено/выключено вручную в этой вкладке
  window.__mgUnlock = (tab) => { S.tab = tab; apply(); };

  // ---- где не вмешиваемся в копирование: поля ввода и редакторы со своими обработчиками
  const EDITOR = 'input, textarea, [contenteditable]:not([contenteditable="false"]), .monaco-editor, .CodeMirror, .cm-editor, .ace_editor, .ProseMirror';
  const EDITOR_SITES = /(^|\.)(docs\.google\.com|figma\.com)$/i;
  function inEditor(e) {
    if (document.designMode === 'on' || EDITOR_SITES.test(topHost)) return true;
    const nodes = [e.composedPath?.()[0] || e.target, document.activeElement, getSelection()?.anchorNode];
    return nodes.some((n) => {
      const el = n?.nodeType === 1 ? n : n?.parentElement;
      return !!el && (el.isContentEditable || !!el.closest(EDITOR));
    });
  }

  // ---- чистое копирование: в буфер только то, что выделено
  function cleanCopy(e) {
    if (!S.cfg.cleanCopy || !e.clipboardData || inEditor(e)) return false;
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return false;
    const text = sel.toString();
    if (!text) return false;
    e.clipboardData.setData('text/plain', text);
    if (!S.cfg.plainCopy) {
      const box = document.createElement('div');
      for (let i = 0; i < sel.rangeCount; i++) box.append(sel.getRangeAt(i).cloneContents());
      box.querySelectorAll('script, style, noscript, template').forEach((el) => el.remove());
      // относительные ссылки → полные, иначе в другом месте они не откроются
      box.querySelectorAll('[href]').forEach((el) => { if (el.href) el.setAttribute('href', el.href); });
      box.querySelectorAll('[src]').forEach((el) => { if (el.src) el.setAttribute('src', el.src); });
      e.clipboardData.setData('text/html', box.innerHTML);
    }
    e.preventDefault();
    e.stopImmediatePropagation(); // обработчик сайта уже не сможет ничего дописать
    return true;
  }

  // ---- картинка под курсором, до которой правый клик не доходит. Бывает так:
  //  - картинку закрывает прозрачный слой (лупа, ссылка-обёртка, «защитный» div);
  //  - у самой картинки pointer-events: none (elementsFromPoint её не видит);
  //  - картинка — это фон блока (background-image), а не <img>.
  // На время правого клика делаем слои «сквозными» или кладём под курсор прозрачную копию
  // картинки, чтобы браузер показал «Сохранить картинку как…» / «Копировать адрес видео».
  let lifted = []; // [элемент, старое значение, приоритет]
  let ghost = null;
  let liftTimer;
  function restore() {
    clearTimeout(liftTimer);
    for (const [el, value, prio] of lifted) el.style.setProperty('pointer-events', value, prio);
    lifted = [];
    ghost?.remove();
    ghost = null;
  }
  function setPE(el, value) {
    if (!el.style) return;
    lifted.push([el, el.style.getPropertyValue('pointer-events'), el.style.getPropertyPriority('pointer-events')]);
    el.style.setProperty('pointer-events', value, 'important');
  }
  const isMedia = (el) => el.localName === 'img' || el.localName === 'video';
  const inside = (el, x, y) => { const r = el.getBoundingClientRect(); return r.width > 8 && r.height > 8 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; };
  const shown = (el) => { const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05; };
  const CONTROL = 'a[href], button, input, textarea, select, label, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="link"]';
  // Под курсором текст или ссылка — там нужно обычное меню браузера, не трогаем
  function textOrLink(top, x, y) {
    if (top.closest(CONTROL)) return true;
    const c = document.caretRangeFromPoint?.(x, y);
    if (c?.startContainer?.nodeType !== 3 || !c.startContainer.data.trim()) return false;
    const r = document.createRange();
    r.selectNodeContents(c.startContainer);
    return [...r.getClientRects()].some((b) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom);
  }
  function bgUrl(el) {
    const m = /url\(["']?([^"')]+)["']?\)/.exec(getComputedStyle(el).backgroundImage);
    return m && !/^data:image\/svg/i.test(m[1]) ? m[1] : null;
  }
  function clickThrough(e) {
    restore();
    if (!S.cfg.overlays) return;
    const x = e.clientX, y = e.clientY;
    const hit = document.elementsFromPoint(x, y);
    const top = hit[0];
    if (!top || isMedia(top)) return; // браузер и так покажет меню картинки
    // Без разрешённой правой кнопки ведём себя осторожно: над текстом и ссылками меню не подменяем
    if (!S.on && textOrLink(top, x, y)) return;

    let media = hit.find(isMedia);
    if (!media) {
      // pointer-events: none у самой картинки: ищем по координатам, сверху — последняя в документе
      const all = [...document.querySelectorAll('img, video')].filter((m) => inside(m, x, y) && shown(m));
      media = all.pop();
    }
    if (media) {
      for (const el of hit) {
        if (el === media) break;
        if (!el.contains(media)) setPE(el, 'none');
      }
      setPE(media, 'auto');
    } else {
      // Картинка фоном: под курсор кладём невидимый <img> с тем же адресом
      const el = hit.slice(0, 6).find((h) => h !== document.body && h !== document.documentElement && bgUrl(h));
      if (!el) return;
      const r = el.getBoundingClientRect();
      ghost = Object.assign(document.createElement('img'), { src: new URL(bgUrl(el), document.baseURI).href, alt: '' });
      ghost.style.cssText = `all: initial; position: fixed !important; left: ${r.left}px; top: ${r.top}px; width: ${r.width}px; height: ${r.height}px; opacity: 0 !important; z-index: 2147483647 !important; pointer-events: auto !important;`;
      document.documentElement.append(ghost);
    }
    liftTimer = setTimeout(restore, 2000); // на случай, если contextmenu так и не придёт
  }

  // ---- перехват событий, которыми сайты запрещают меню, выделение и копирование
  const COPY_KEYS = /^(KeyC|KeyA|KeyX)$/;
  function guard(e) {
    if (e.type === 'copy' && cleanCopy(e)) return;
    // Некоторые сайты (filmix и другие на DLE) по Ctrl/⌘+C, ещё до копирования, вставляют в страницу
    // «Смотреть подробнее: …» и растягивают на него выделение. Не даём их обработчику клавиш сработать;
    // само копирование браузер выполнит как обычно.
    if (e.type === 'keydown' && S.cfg.cleanCopy && e.code === 'KeyC' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey
      && !getSelection()?.isCollapsed && !inEditor(e)) {
      e.stopImmediatePropagation();
      return;
    }
    // картинки под слоями ищем всегда (если не выключено в настройках), меню сайта при этом не трогаем
    if (e.type === 'mousedown' && e.button === 2) clickThrough(e);
    if (e.type === 'contextmenu' && (lifted.length || ghost)) { clearTimeout(liftTimer); liftTimer = setTimeout(restore, 300); }
    if (!S.on) return;
    switch (e.type) {
      case 'mousedown':
      case 'mouseup':
      case 'auxclick':
        if (e.button !== 2) return;
        break;
      case 'copy':
      case 'cut':
        if (inEditor(e)) return; // у редакторов своё копирование
        break;
      case 'keydown':
        // Ctrl/⌘ + C, A, X: некоторые сайты гасят их, чтобы нельзя было скопировать
        if (!(e.ctrlKey || e.metaKey) || e.altKey || !COPY_KEYS.test(e.code) || inEditor(e)) return;
        break;
    }
    e.stopImmediatePropagation(); // обработчики страницы не запустятся, действие браузера — да
  }
  for (const type of ['contextmenu', 'selectstart', 'dragstart', 'copy', 'cut', 'mousedown', 'mouseup', 'auxclick', 'keydown']) {
    window.addEventListener(type, guard, true);
  }

  // ---- CSS: снимаем user-select: none и pointer-events: none с картинок/видео
  const style = document.createElement('style');
  function css() {
    style.textContent = `*, *::before, *::after { -webkit-user-select: text !important; user-select: text !important; -webkit-touch-callout: default !important; }
img, video { -webkit-user-drag: auto !important; ${S.cfg.overlays ? 'pointer-events: auto !important;' : ''} }`;
  }
  function attachStyle() {
    if (S.on && !style.isConnected) (document.head || document.documentElement)?.append(style);
  }
  document.addEventListener('DOMContentLoaded', attachStyle); // если страница пересоздала <head>

  function apply() {
    const on = S.tab ?? (!!topHost && S.cfg.hosts.includes(topHost));
    S.on = on;
    css();
    if (on) attachStyle(); else { style.remove(); restore(); }
  }

  chrome.storage.local.get('unlock').then((r) => { S.cfg = mgMerge('unlock', r.unlock); apply(); }, () => {});
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'local' && ch.unlock) { S.cfg = mgMerge('unlock', ch.unlock.newValue); apply(); }
  });
  try {
    chrome.runtime.sendMessage({ type: 'unlock-tab' }).then((r) => {
      if (r && r.on !== undefined && S.tab === null) { S.tab = r.on; apply(); }
    }, () => {});
  } catch { /* расширение перезагружено */ }
})();
