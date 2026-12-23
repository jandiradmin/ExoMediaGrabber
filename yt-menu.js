// YouTube, страница видео: пункты меню «⋮» у роликов справа — кнопками прямо под названием.
// Своих действий нет: кнопка незаметно открывает родное меню этого ролика и нажимает в нём тот же пункт,
// поэтому всё работает как у YouTube (очередь, «Смотреть позже», плейлисты, жалоба) и на любом языке.
// Набор пунктов берём из меню первого ролика: у вошедших в аккаунт их больше. Сам «⋮» остаётся — в нём все пункты.
(() => {
  if (window.__mgYtMenu || window.top !== window) return;
  window.__mgYtMenu = true;

  const ITEM = '#secondary yt-lockup-view-model';
  const MORE = '.ytLockupMetadataViewModelMenuButton button';
  let on = mgMerge('youtube').sideButtons;
  let items = null; // [{ text, svg }] — пункты меню, по порядку
  let learning = null;
  let busy = Promise.resolve();

  const style = document.createElement('style');
  style.textContent = `
    html:not([data-mg-sidebtn]) .mg-side { display: none !important; }
    /* справа остаётся место под родной «⋮» — YouTube ставит его в правый нижний угол */
    .mg-side { display: flex; flex-wrap: wrap; gap: 0; margin: 4px 40px 0 0; opacity: .55; transition: opacity .15s; }
    ${ITEM}:hover .mg-side, .mg-side:focus-within { opacity: 1; }
    .mg-side button { all: unset; box-sizing: border-box; width: 26px; height: 26px; flex: none; display: grid; place-items: center; border-radius: 50%;
      cursor: pointer; color: var(--yt-spec-text-primary, #0f0f0f); }
    .mg-side button:hover { background: var(--yt-spec-badge-chip-background, rgba(128,128,128,.2)); }
    .mg-side button:focus-visible { outline: 2px solid var(--yt-spec-call-to-action, #065fd4); }
    .mg-side button.mg-miss { opacity: .3; }
    .mg-side svg { width: 20px; height: 20px; fill: currentColor; pointer-events: none; }
    /* пока кнопка работает с меню, само меню не показываем */
    html[data-mg-quiet] ytd-popup-container tp-yt-iron-dropdown { opacity: 0 !important; pointer-events: none !important; }
  `;
  document.documentElement.append(style);
  const flag = () => document.documentElement.toggleAttribute('data-mg-sidebtn', !!(on && items?.length));

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const visibleItems = () => [...document.querySelectorAll('ytd-popup-container tp-yt-iron-dropdown yt-list-item-view-model')]
    .filter((e) => e.offsetParent && e.closest('tp-yt-iron-dropdown')?.getAttribute('aria-hidden') !== 'true');
  // запасной значок — первая буква пункта, если YouTube так и не дал своего
  const letter = (t) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    const x = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    Object.entries({ x: 12, y: 17, 'text-anchor': 'middle', 'font-size': 15, 'font-weight': 600 }).forEach(([k, v]) => x.setAttribute(k, v));
    x.textContent = (t[0] || '?').toUpperCase();
    s.append(x);
    return s;
  };
  const label = (e) => e.innerText.trim().split('\n')[0];

  // Открыть меню ролика невидимо и дождаться пунктов
  async function openMenu(lockup) {
    const more = lockup.querySelector(MORE);
    if (!more) return null;
    document.documentElement.setAttribute('data-mg-quiet', '');
    for (const e of visibleItems()) e.closest('tp-yt-iron-dropdown').setAttribute('aria-hidden', 'true'); // от прошлого раза
    more.click();
    for (let i = 0; i < 30; i++) {
      await sleep(50);
      const list = visibleItems();
      if (list.length) return list;
    }
    return null;
  }
  async function closeMenu() {
    const dd = visibleItems()[0]?.closest('tp-yt-iron-dropdown');
    if (dd) {
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, composed: true }));
      await sleep(80);
      if (visibleItems().length) dd.close?.();
    }
    document.documentElement.removeAttribute('data-mg-quiet');
  }

  const run = (fn) => (busy = busy.then(fn, fn));

  function learn(lockup) {
    if (learning) return learning;
    learning = run(async () => {
      let list = await openMenu(lockup);
      // значки пунктов YouTube дорисовывает не сразу: ждём, пока появятся у всех (до 1,5 с)
      for (let i = 0; list && i < 30 && list.some((e) => !e.querySelector('svg')); i++) { await sleep(50); list = visibleItems(); }
      items = (list || []).map((e) => ({ text: label(e), svg: e.querySelector('svg') || letter(label(e)) })).filter((i) => i.text);
      await closeMenu();
      if (!items.length) { items = null; learning = null; return; }
      flag();
      scan();
    });
    return learning;
  }

  function act(lockup, item, btn) {
    return run(async () => {
      const list = await openMenu(lockup);
      const hit = list?.find((e) => label(e) === item.text);
      if (!hit) { await closeMenu(); btn.classList.add('mg-miss'); btn.title = mgT`${item.text}: у этого ролика такого пункта нет`; return; }
      (hit.querySelector('[role=menuitem], button, a') || hit).click();
      await sleep(250); // окна «Сохранить в плейлист», «Поделиться», «Пожаловаться» должны остаться видны
      document.documentElement.removeAttribute('data-mg-quiet');
    });
  }

  function mount(lockup) {
    if (lockup.querySelector('.mg-side')) return;
    const text = lockup.querySelector('.ytLockupMetadataViewModelTextContainer');
    if (!text || !lockup.querySelector(MORE)) return;
    const row = document.createElement('div');
    row.className = 'mg-side';
    for (const item of items) {
      const b = document.createElement('button');
      b.title = item.text;
      b.setAttribute('aria-label', item.text);
      b.append(item.svg.cloneNode(true));
      b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); act(lockup, item, b); });
      row.append(b);
    }
    // клики по кнопкам не должны открывать ролик
    for (const t of ['mousedown', 'pointerdown', 'touchstart']) row.addEventListener(t, (e) => e.stopPropagation());
    text.append(row);
  }

  function scan() {
    if (!on) return;
    const all = document.querySelectorAll(ITEM);
    if (!all.length) return;
    if (!items) { const first = [...all].find((l) => l.querySelector(MORE)); if (first) learn(first); return; }
    for (const l of all) mount(l);
  }

  let pending = 0;
  new MutationObserver(() => { if (!pending) pending = setTimeout(() => { pending = 0; scan(); }, 300); })
    .observe(document.documentElement, { childList: true, subtree: true });

  chrome.storage.local.get('youtube').then((r) => { on = mgMerge('youtube', r.youtube).sideButtons; flag(); scan(); }).catch(() => {});
  chrome.storage.onChanged.addListener((c) => { if (c.youtube) { on = mgMerge('youtube', c.youtube.newValue).sideButtons; flag(); scan(); } });
})();
