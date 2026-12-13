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

  // ---- прозрачные слои над картинкой/видео: на время правого клика делаем их «сквозными»,
  // чтобы браузер показал «Сохранить картинку как…» / «Копировать адрес видео»
  let lifted = [];
  let liftTimer;
  function restore() {
    clearTimeout(liftTimer);
    for (const [el, value, prio] of lifted) el.style.setProperty('pointer-events', value, prio);
    lifted = [];
  }
  function clickThrough(e) {
    restore();
    if (!S.cfg.overlays) return;
    const hit = document.elementsFromPoint(e.clientX, e.clientY);
    const i = hit.findIndex((el) => el.localName === 'img' || el.localName === 'video');
    if (i <= 0) return;
    const media = hit[i];
    for (const el of hit.slice(0, i)) {
      if (el.contains(media) || !el.style) continue;
      lifted.push([el, el.style.getPropertyValue('pointer-events'), el.style.getPropertyPriority('pointer-events')]);
      el.style.setProperty('pointer-events', 'none', 'important');
    }
    liftTimer = setTimeout(restore, 2000); // на случай, если contextmenu так и не придёт
  }

  // ---- перехват событий, которыми сайты запрещают меню, выделение и копирование
  const COPY_KEYS = /^(KeyC|KeyA|KeyX)$/;
  function guard(e) {
    if (e.type === 'copy' && cleanCopy(e)) return;
    if (!S.on) return;
    switch (e.type) {
      case 'mousedown':
      case 'mouseup':
      case 'auxclick':
        if (e.button !== 2) return;
        if (e.type === 'mousedown') clickThrough(e);
        break;
      case 'contextmenu':
        if (lifted.length) { clearTimeout(liftTimer); liftTimer = setTimeout(restore, 300); }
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
