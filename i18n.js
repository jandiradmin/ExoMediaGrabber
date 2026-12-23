// Язык интерфейса. Исходные строки в коде и HTML — русские, они же ключи в lang/<язык>.json:
// { c: строки для скриптов на сайтах, p: остальные }. Русскому словарь не нужен.
//   mgT('Готово'), mgT`Громкость ${v}%` (ключ «Громкость {0}%») — перевод строки;
//   mgTr(root) — перевод готовой разметки: тексты, title, aria-label, placeholder;
//   mgTm(text) — перевод сообщений от native/*.py и offscreen.js, где значения уже подставлены.
// Страницы расширения читают словарь сразу, background.js — через fetch, а скрипты на сайтах —
// из storage (i18n), куда его кладёт background.js: так в каждый фрейм попадает только нужный язык.
(() => {
  if (globalThis.mgT) return;
  const LANGS = { en: 'English', ru: 'Русский', uk: 'Українська', ja: '日本語', ko: '한국어', 'zh-CN': '简体中文' };
  const detect = () => {
    const l = (chrome.i18n?.getUILanguage?.() || navigator.language || 'en').toLowerCase();
    return Object.keys(LANGS).find((k) => l.split('-')[0] === k.split('-')[0]) || 'en';
  };
  const resolve = (l) => (LANGS[l] ? l : detect());
  const file = (l) => chrome.runtime.getURL(`lang/${l}.json`);
  const flat = (d) => ({ ...d.p, ...d.c });

  let code = 'ru', dict = {}, patterns = null;
  const roots = []; // [[узел, атрибут или null, русский текст], …] — чтобы сменить язык без перезагрузки страницы
  const watchers = [];
  const use = (l, d) => {
    code = l; dict = d || {}; patterns = null;
    for (const list of roots) paint(list);
    for (const fn of watchers) fn();
  };

  const fill = (s, v) => (v.length ? s.replace(/\{(\d)\}/g, (_, i) => v[i]) : s);
  globalThis.mgT = (s, ...v) => {
    const key = typeof s === 'string' ? s : s.reduce((a, x, i) => `${a}{${i - 1}}${x}`);
    return fill(dict[key] ?? key, v);
  };
  globalThis.mgTm = (text) => {
    if (!text || code === 'ru') return text;
    if (dict[text]) return dict[text];
    // «{0}…» подходит ко всему, поэтому сначала — ключи, где больше постоянного текста
    patterns ||= Object.keys(dict).filter((k) => k.includes('{0}')).sort((a, b) => b.length - a.length)
      .map((k) => [k, new RegExp(`^${k.split(/\{\d\}/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('([\\s\\S]*?)')}$`)]);
    for (const [k, re] of patterns) {
      const m = /[а-яё]{3}/i.test(k) && text.match(re);
      if (m) return fill(dict[k], m.slice(1).map(mgTm));
    }
    // этап дубляжа со счётчиком и временем: «озвучиваю 3 / 10 · 0:12»
    const step = text.match(/^([а-яё ]+?)((?: \d+ \/ \d+)? · .*)$/i);
    return step && dict[step[1]] ? dict[step[1]] + step[2] : text;
  };
  // дробная часть: 1,5 по-русски и по-украински, 1.5 на остальных языках
  const dec = (s) => (code === 'ru' || code === 'uk' ? String(s).replace('.', ',') : String(s));
  globalThis.mgNum = dec;

  const ATTRS = ['title', 'aria-label', 'placeholder', 'label'];
  function paint(list) {
    for (const [node, attr, ru] of list) {
      const key = ru.trim();
      const text = dict[key] ?? (/^\d+,\d+\D?$/.test(key) ? dec(key.replace(',', '.')) : key);
      const out = ru.replace(key, () => text);
      if (attr) node.setAttribute(attr, out); else node.nodeValue = out;
    }
  }
  // once — разметка, которая скоро исчезнет: не запоминаем
  globalThis.mgTr = (root, once) => {
    const list = [];
    const doc = root.ownerDocument || root;
    const walk = doc.createTreeWalker(root, 5); // элементы и тексты
    for (let n = walk.currentNode; n; n = walk.nextNode()) {
      if (n.nodeType === 3) {
        if (n.nodeValue.trim() && !/^(STYLE|SCRIPT)$/.test(n.parentNode.nodeName)) list.push([n, null, n.nodeValue]);
      } else if (n.nodeType === 1) for (const a of ATTRS) if (n.hasAttribute(a)) list.push([n, a, n.getAttribute(a)]);
    }
    const ours = list.filter(([, , t]) => /[а-яё]/i.test(t) || /^\s*\d+,\d+/.test(t));
    if (!once) roots.push(ours);
    paint(ours);
  };

  globalThis.mgLang = { LANGS, get code() { return code; }, resolve, onChange: (fn) => watchers.push(fn), ready: Promise.resolve() };

  if (typeof document === 'undefined') { // background.js
    const load = async (saved) => {
      const l = resolve(saved);
      const d = l === 'ru' ? {} : await fetch(file(l)).then((r) => r.json());
      use(l, flat(d));
      await chrome.storage.local.set({ i18n: { lang: l, dict: d.c || {} } });
    };
    mgLang.ready = chrome.storage.local.get('lang').then((r) => load(r.lang)).catch((e) => console.warn('i18n:', e));
    chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c.lang) mgLang.ready = load(c.lang.newValue).catch((e) => console.warn('i18n:', e)); });
  } else if (location.origin === new URL(chrome.runtime.getURL('')).origin) { // страницы расширения
    const l = resolve(localStorage.getItem('mgLang'));
    let d = {};
    if (l !== 'ru') {
      const x = new XMLHttpRequest();
      x.open('GET', file(l), false); // синхронно: подписи нужны до запуска остальных скриптов страницы
      x.send();
      d = JSON.parse(x.responseText);
    }
    use(l, flat(d));
    document.documentElement.lang = l;
    mgTr(document.documentElement);
  } else { // скрипты на сайтах
    const take = (v) => { if (v) use(v.lang, v.dict); };
    mgLang.ready = chrome.storage.local.get('i18n').then((r) => take(r.i18n)).catch(() => {});
    chrome.storage.onChanged.addListener((c) => { if (c.i18n) take(c.i18n.newValue); });
  }
})();
