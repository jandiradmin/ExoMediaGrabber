// Внедряется во все фреймы страницы. Последнее выражение — результат для executeScript.
(() => {
  const EXT = {
    image: ['jpg', 'jpeg', 'jfif', 'png', 'gif', 'webp', 'avif', 'svg', 'bmp', 'ico', 'tif', 'tiff', 'heic'],
    video: ['mp4', 'webm', 'mov', 'm4v', 'mkv', 'avi', 'ogv', 'flv', '3gp', 'wmv'],
    audio: ['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'opus', 'weba', 'mid', 'midi'],
    doc: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'txt', 'csv', 'epub',
      'zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'apk', 'exe', 'dmg', 'iso', 'psd', 'ai', 'torrent'],
    stream: ['m3u8', 'mpd'],
  };
  const BY_EXT = {};
  for (const [k, list] of Object.entries(EXT)) for (const e of list) BY_EXT[e] = k;

  const items = new Map();
  let blobCount = 0;

  const extOf = (url) => {
    if (url.startsWith('data:')) {
      const m = /^data:[a-z]+\/([a-z0-9.+-]+)/i.exec(url);
      return m ? m[1].toLowerCase().replace('svg+xml', 'svg').replace('jpeg', 'jpg') : '';
    }
    try {
      const m = /\.([a-z0-9]{1,5})$/i.exec(new URL(url).pathname);
      return m ? m[1].toLowerCase() : '';
    } catch { return ''; }
  };
  const dataKind = (url) => {
    const m = /^data:(image|video|audio)\//i.exec(url);
    return m ? m[1].toLowerCase() : null;
  };

  function add(raw, kind, extra = {}) {
    if (!raw || typeof raw !== 'string') return;
    raw = raw.trim();
    if (!raw) return;
    if (raw.startsWith('blob:')) { blobCount++; return; }
    let url;
    try { url = new URL(raw, document.baseURI).href; } catch { return; }
    if (!/^(https?|data|file|ftp):/i.test(url)) return;
    const isData = url.startsWith('data:');
    if (isData && url.length < 400) return; // 1×1 заглушки lazy-load
    const ext = extOf(url);
    let k = kind || (isData ? dataKind(url) : null) || BY_EXT[ext];
    const { fallback, ...rest } = extra;
    extra = rest;
    // Обычная ссылка (страница, а не файл). Якоря на эту же страницу пропускаем
    if (!k && fallback === 'link' && /^https?:/i.test(url) && url.split('#')[0] !== location.href.split('#')[0]) k = 'link';
    if (!k) return;
    const prev = items.get(url);
    if (prev) {
      if (extra.w && !prev.w) { prev.w = extra.w; prev.h = extra.h; }
      if (extra.alt && !prev.alt) prev.alt = extra.alt;
      if (extra.inPlayer) { prev.inPlayer = true; prev.kind = kind || prev.kind; }
      return;
    }
    items.set(url, { url, kind: k, ext, ...extra });
  }

  // Самый крупный кандидат из srcset
  function bestFromSrcset(srcset) {
    if (!srcset) return null;
    let best = null, bestScore = -1;
    for (const part of srcset.split(/,\s+/)) {
      const [u, d = '1x'] = part.trim().split(/\s+/);
      if (!u) continue;
      const n = parseFloat(d) || 1;
      const score = d.endsWith('w') ? n : n * 1000;
      if (score > bestScore) { bestScore = score; best = u; }
    }
    return best;
  }

  const LAZY_ATTRS = ['data-src', 'data-lazy-src', 'data-original', 'data-lazy', 'data-full', 'data-full-src',
    'data-large', 'data-large-src', 'data-zoom-image', 'data-hi-res', 'data-url'];

  // Все элементы, включая открытые shadow DOM
  function* allElements(root, budget = { n: 15000 }) {
    for (const el of root.querySelectorAll('*')) {
      if (budget.n-- <= 0) return;
      yield el;
      if (el.shadowRoot) yield* allElements(el.shadowRoot, budget);
    }
  }

  const urlsInCss = (value) => {
    const out = [];
    if (!value || value === 'none') return out;
    const re = /url\(\s*(['"]?)(.*?)\1\s*\)/g;
    let m;
    while ((m = re.exec(value))) out.push(m[2]);
    return out;
  };

  for (const el of allElements(document)) {
    const tag = el.tagName;
    if (tag === 'IMG') {
      const alt = el.alt || '';
      const best = bestFromSrcset(el.srcset) || bestFromSrcset(el.getAttribute('data-srcset'));
      const cur = el.currentSrc || el.src;
      const dims = { w: el.naturalWidth || 0, h: el.naturalHeight || 0 };
      if (best) {
        let same = false;
        try { same = new URL(best, document.baseURI).href === cur; } catch { /* noop */ }
        add(best, 'image', same ? { alt, ...dims } : { alt });
      } else {
        add(cur, 'image', { alt, ...dims });
      }
      for (const a of LAZY_ATTRS) if (el.hasAttribute(a)) add(el.getAttribute(a), 'image', { alt });
    } else if (tag === 'SOURCE') {
      const parent = el.parentElement?.tagName;
      if (parent === 'PICTURE') add(bestFromSrcset(el.srcset || el.getAttribute('data-srcset')), 'image');
      else if (parent === 'VIDEO') add(el.src || el.getAttribute('data-src'), 'video', { mime: el.type || '' });
      else if (parent === 'AUDIO') add(el.src || el.getAttribute('data-src'), 'audio', { mime: el.type || '' });
    } else if (tag === 'VIDEO') {
      add(el.currentSrc || el.src || el.getAttribute('data-src'), 'video', { w: el.videoWidth || 0, h: el.videoHeight || 0, inPlayer: true });
      if (el.poster) add(el.poster, 'image', { alt: 'poster' });
    } else if (tag === 'AUDIO') {
      add(el.currentSrc || el.src, 'audio');
    } else if (tag === 'A' || tag === 'AREA') {
      add(el.href, null, { alt: (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80), fallback: 'link' });
    } else if (tag === 'EMBED') {
      add(el.src, null);
    } else if (tag === 'OBJECT') {
      add(el.data, null);
    } else if (tag === 'INPUT' && el.type === 'image') {
      add(el.src, 'image');
    } else if (tag === 'image' || tag === 'IMAGE') { // svg <image>
      add(el.getAttribute('href') || el.getAttribute('xlink:href'), 'image');
    } else if (tag === 'LINK') {
      const rel = (el.rel || '').toLowerCase();
      if (rel.includes('icon')) add(el.href, 'image', { alt: 'icon' });
      else if (rel === 'preload' && ['image', 'video', 'audio'].includes(el.as)) add(el.href, el.as);
    } else if (tag === 'META') {
      const p = (el.getAttribute('property') || el.getAttribute('name') || '').toLowerCase();
      if (/^(og:image|twitter:image)/.test(p) && !p.endsWith(':alt')) add(el.content, 'image', { alt: p });
      else if (/^og:video(:url|:secure_url)?$/.test(p)) add(el.content, null);
      else if (/^og:audio/.test(p)) add(el.content, 'audio');
    }

    // Фоновые картинки
    if (tag !== 'IMG' && tag !== 'SCRIPT' && tag !== 'STYLE' && tag !== 'META' && tag !== 'LINK') {
      const bg = getComputedStyle(el).backgroundImage;
      for (const u of urlsInCss(bg)) add(u, 'image', { alt: 'background' });
    }
  }

  // Ресурсы, которые страница уже загрузила (ловит то, чего нет в DOM)
  try {
    for (const e of performance.getEntriesByType('resource')) {
      const t = e.initiatorType;
      const kind = t === 'img' || t === 'image' ? 'image' : t === 'video' ? 'video' : t === 'audio' ? 'audio' : null;
      add(e.name, kind, { size: e.decodedBodySize || e.encodedBodySize || 0 });
    }
  } catch { /* noop */ }

  return {
    isTop: window === window.top,
    title: document.title,
    url: location.href,
    blobCount,
    items: [...items.values()],
  };
})();
