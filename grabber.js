'use strict';

document.documentElement.style.setProperty('--no-preview', JSON.stringify(mgT('нет превью'))); // подпись из grabber.css

const TYPES = [
  { id: 'image', label: mgT('Изображения'), icon: '🖼' },
  { id: 'video', label: mgT('Видео'), icon: '🎬' },
  { id: 'audio', label: mgT('Аудио'), icon: '🎵' },
  { id: 'doc', label: mgT('Документы'), icon: '📄' },
  { id: 'stream', label: mgT('Стримы'), icon: '📡' },
  { id: 'link', label: mgT('Ссылки'), icon: '🔗' }, // все остальные ссылки страницы
];
const TYPE_ORDER = Object.fromEntries(TYPES.map((t, i) => [t.id, i]));
const SUBDIR = { image: 'images', video: 'video', audio: 'audio', doc: 'documents', stream: 'streams', link: 'links' };
const DEFAULT_EXT = { image: 'jpg', video: 'mp4', audio: 'mp3', doc: 'bin', stream: 'm3u8', link: 'html' };
const KNOWN_EXT = new Set(('jpg jpeg jfif png gif webp avif svg bmp ico tif tiff heic mp4 webm mov m4v mkv avi ogv flv 3gp wmv ' +
  'mp3 wav ogg oga m4a aac flac opus weba mid midi pdf doc docx xls xlsx ppt pptx odt ods odp rtf txt csv epub ' +
  'zip rar 7z tar gz tgz bz2 apk exe dmg iso psd ai torrent m3u8 mpd').split(' '));
const STREAM_URL = /\.(m3u8|mpd)(\?|#|$)/i;
const MIME_EXT = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif',
  'image/svg+xml': 'svg', 'image/bmp': 'bmp', 'image/x-icon': 'ico', 'image/vnd.microsoft.icon': 'ico',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/ogg': 'ogv',
  'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/webm': 'weba', 'audio/flac': 'flac',
  'application/pdf': 'pdf', 'application/zip': 'zip',
  'application/vnd.apple.mpegurl': 'm3u8', 'application/x-mpegurl': 'm3u8', 'application/dash+xml': 'mpd',
};

const $ = (s) => document.querySelector(s);
const tabId = Number(new URLSearchParams(location.search).get('tab'));

const state = {
  items: [],          // все найденные элементы
  visible: [],        // после фильтров, в порядке отображения
  selected: new Set(),// url
  types: new Set(TYPES.map((t) => t.id).filter((id) => id !== 'link')), // ссылки — по клику на чип
  view: 'grid',       // grid — плитки с превью, list — список ссылок
  q: '', minW: 0, minH: 0, sort: 'order',
  anchor: null,       // для shift-клика
  folderEdited: false,
  busy: false,
  episodes: [],       // серии из плеера страницы (кнопка «Все серии»)
  pageTitle: '', pageUrl: '',
};
const cards = new Map(); // url -> element

// ---------------------------------------------------------------- утилиты

function sanitize(s, max = 120) {
  s = String(s || '')
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*~]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s)) s = '_' + s;
  if (s.length > max) {
    const m = /\.[a-z0-9]{1,5}$/i.exec(s);
    s = m ? s.slice(0, max - m[0].length).trim() + m[0] : s.slice(0, max).trim();
  }
  return s || 'file';
}

function shortHash(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i += Math.max(1, Math.floor(str.length / 2000))) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

function displayName(it) {
  if (it.fname) return it.fname; // имя, заданное фоном (например, дорожки Instagram)
  if (it.url.startsWith('data:')) return `${it.kind}-${shortHash(it.url)}.${it.ext || DEFAULT_EXT[it.kind]}`;
  try {
    const u = new URL(it.url);
    let seg = u.pathname.split('/').filter(Boolean).pop() || u.hostname;
    try { seg = decodeURIComponent(seg); } catch { /* noop */ }
    return seg;
  } catch { return it.url; }
}

function fileName(it, mime) {
  let name = sanitize(displayName(it));
  const m = /\.([a-z0-9]{1,5})$/i.exec(name);
  const ext = m ? m[1].toLowerCase() : '';
  if (!KNOWN_EXT.has(ext)) {
    const want = MIME_EXT[(mime || '').split(';')[0].trim().toLowerCase()] || (KNOWN_EXT.has(it.ext) && it.ext) || MIME_EXT[it.mime] || DEFAULT_EXT[it.kind];
    name = sanitize(`${name}.${want}`);
  }
  return name;
}

function uniquePath(dir, name, used) {
  let candidate = dir ? `${dir}/${name}` : name;
  if (!used.has(candidate.toLowerCase())) { used.add(candidate.toLowerCase()); return candidate; }
  const m = /^(.*?)(\.[^.]+)?$/.exec(name);
  for (let i = 2; ; i++) {
    const n = `${m[1]} (${i})${m[2] || ''}`;
    candidate = dir ? `${dir}/${n}` : n;
    if (!used.has(candidate.toLowerCase())) { used.add(candidate.toLowerCase()); return candidate; }
  }
}

const fmtBytes = (n) => {
  if (!n) return '';
  const u = [mgT('Б'), mgT('КБ'), mgT('МБ'), mgT('ГБ')];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n < 10 && i ? n.toFixed(1) : Math.round(n)} ${u[i]}`;
};

let toastTimer;
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

function setStatus(msg, isError = false) {
  const s = $('#status');
  s.textContent = msg || '';
  s.classList.toggle('error', isError);
}

// ---------------------------------------------------------------- сканирование

async function scan() {
  setStatus(mgT('Сканирование страницы…'));
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch {
    setStatus(mgT('Исходная вкладка закрыта.'), true);
    return;
  }
  state.pageUrl = tab.url || '';
  state.pageTitle = tab.title || '';
  if (tab.favIconUrl && /^https?:|^data:/.test(tab.favIconUrl)) { $('#favicon').src = tab.favIconUrl; $('#favicon').hidden = false; }

  let results = [];
  try {
    results = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['collector.js'] });
  } catch (e) {
    setStatus(mgT`Не удалось прочитать страницу: ${e.message}\n(служебные страницы chrome:// и Chrome Web Store недоступны для расширений)`, true);
    renderHeader();
    return;
  }

  // Название для плеера — с верхней страницы, даже если видео во фрейме
  state.pageNames = (await chrome.scripting.executeScript({ target: { tabId }, func: mgTitle.page }).catch(() => []))[0]?.result;

  checkEpisodes();

  const map = new Map();
  state.episodes.forEach((e) => map.set(e.url, { ...e })); // первыми и по порядку
  const merge = (it) => {
    const prev = map.get(it.url);
    if (!prev) { map.set(it.url, { ...it }); return; }
    for (const k of ['w', 'h', 'size', 'mime', 'alt', 'inPlayer', 'fname']) if (!prev[k] && it[k]) prev[k] = it[k];
  };
  let blobCount = 0;
  for (const r of results) {
    const res = r.result;
    if (!res) continue;
    if (r.frameId === 0) { state.pageTitle = res.title || state.pageTitle; state.pageUrl = res.url || state.pageUrl; }
    blobCount += res.blobCount || 0;
    res.items.forEach(merge);
  }
  const k = `net_${tabId}`;
  const net = (await chrome.storage.session.get(k))[k] || {};
  for (const it of Object.values(net)) {
    // если такой файл уже найден в DOM, просто дополняем данные
    merge({ ...it, ext: (/\.([a-z0-9]{1,5})(?:[?#]|$)/i.exec(it.url) || [])[1]?.toLowerCase() || '' });
  }

  state.items = [...map.values()].map((it, i) => ({ ...it, order: i, name: displayName(it) }));
  const urls = new Set(state.items.map((i) => i.url));
  for (const u of [...state.selected]) if (!urls.has(u)) state.selected.delete(u);

  $('#hint').textContent = blobCount
    ? mgT`Найдено ${blobCount} blob-видео (потоковое воспроизведение) — их нельзя скачать напрямую; смотрите вкладку «Стримы».`
    : '';

  renderHeader();
  buildGrid();
  setStatus(state.items.length ? '' : mgT('На странице ничего не найдено. Прокрутите страницу (чтобы догрузился контент) и нажмите «Пересканировать».'));
}

// ---- серии из плеера Playerjs (подробности — в episodes.js)
const askPlayer = (go) => chrome.scripting.executeScript({ target: { tabId, allFrames: true }, world: 'MAIN', func: mgEpisodes, args: [go] })
  .then((r) => r.map((x) => x.result).filter(Boolean), () => []);
async function checkEpisodes() {
  const url = state.pageUrl;
  if (state.episodesOf !== url) { state.episodesOf = url; state.episodes = []; }
  $('#episodes').hidden = !(await askPlayer(false)).length;
}
$('#episodes').onclick = async () => {
  const b = $('#episodes');
  b.disabled = true;
  const res = await askPlayer(true);
  b.disabled = false;
  const rows = res.flatMap((r) => r.rows);
  if (!rows.length) {
    toast(res.some((r) => r.blob) ? mgT('Этот плеер показывает серии потоком, прямых ссылок нет') : mgT('Плеер не отдал список серий'), 5000);
    return;
  }
  state.episodes = rows.map((r) => ({ url: r.url, kind: STREAM_URL.test(r.url) ? 'stream' : 'video', ep: r.title, alt: r.title,
    ext: (/\.([a-z0-9]{1,5})(?:[?#]|$)/i.exec(r.url) || [])[1]?.toLowerCase() || '' }));
  for (const t of new Set(state.episodes.map((e) => e.kind))) state.types.add(t);
  state.selected = new Set(rows.map((r) => r.url));
  await scan();
  toast(mgT`Найдено серий: ${rows.length}. Они выбраны — можно открыть плейлистом или скачать`, 6000);
};

function renderHeader() {
  $('#pageTitle').textContent = state.pageTitle || state.pageUrl || mgT('Без названия');
  $('#pageUrl').textContent = state.pageUrl;
  $('#pageUrl').href = state.pageUrl;
  document.title = mgT`Медиа: ${state.pageTitle || state.pageUrl}`;
  if (!state.folderEdited) {
    let host = '';
    try { host = new URL(state.pageUrl).hostname; } catch { /* noop */ }
    $('#folder').value = sanitize(state.pageTitle || host || 'page', 80);
  }
}

// ---------------------------------------------------------------- отрисовка

function renderChips() {
  const counts = {};
  for (const it of state.items) counts[it.kind] = (counts[it.kind] || 0) + 1;
  const chips = $('#chips');
  chips.textContent = '';
  for (const t of TYPES) {
    const b = document.createElement('button');
    b.className = 'chip' + (state.types.has(t.id) ? ' on' : '') + (counts[t.id] ? '' : ' empty');
    b.innerHTML = `<span>${t.icon}</span><span>${t.label}</span><b>${counts[t.id] || 0}</b>`;
    b.title = mgT('Клик — показать/скрыть. Alt+клик — показать только этот тип.');
    b.onclick = (e) => {
      if (e.altKey) state.types = new Set([t.id]);
      else if (state.types.has(t.id)) state.types.delete(t.id);
      else state.types.add(t.id);
      renderChips();
      applyFilter();
      save();
    };
    chips.append(b);
  }
  const sel = $('#selType');
  sel.length = 1;
  for (const t of TYPES) if (counts[t.id]) sel.add(new Option(`${t.icon} ${t.label} (${counts[t.id]})`, t.id));
}

function makeCard(it) {
  const card = document.createElement('div');
  card.className = 'card';
  card.dataset.url = it.url;

  const thumb = document.createElement('div');
  thumb.className = 'thumb';
  if (it.kind === 'image') {
    const img = document.createElement('img');
    img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.alt = it.alt || '';
    img.onload = () => {
      if (!it.w) {
        it.w = img.naturalWidth; it.h = img.naturalHeight;
        updateMeta(it);
        if (!passes(it)) applyFilter();
      }
    };
    img.onerror = () => thumb.classList.add('broken');
    img.src = it.url;
    thumb.append(img);
  } else if (it.kind === 'video') {
    const v = document.createElement('video');
    v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'none';
    v.src = it.url;
    // грузим метаданные только когда карточка видна
    if (!it.ep) io.observe(card); // у серий превью нет: десятки запросов разом сайт может принять за робота
    v.onloadedmetadata = () => {
      if (!it.w && v.videoWidth) { it.w = v.videoWidth; it.h = v.videoHeight; updateMeta(it); }
    };
    card.onmouseenter = () => v.play().catch(() => {});
    card.onmouseleave = () => v.pause();
    thumb.append(v);
  } else {
    const ext = (/\.([a-z0-9]{1,5})$/i.exec(it.name) || [])[1] || it.ext || it.kind;
    thumb.innerHTML = `<div class="ico">${TYPES.find((t) => t.id === it.kind)?.icon || '📄'}<small>${ext.toUpperCase()}</small></div>`;
  }

  const tick = document.createElement('div');
  tick.className = 'tick';
  const badge = document.createElement('div');
  badge.className = 'badge';
  badge.textContent = (it.ext || (it.url.startsWith('data:') ? 'data' : it.kind)).slice(0, 5);

  const info = document.createElement('div');
  info.className = 'info';
  const playable = ['video', 'audio', 'stream'].includes(it.kind) && /^https?:/.test(it.url);
  info.innerHTML = `<div class="name"></div><div class="meta"><span class="m"></span><span class="btns">
    ${playable && player ? `<button data-act="iina" title="${mgT`Открыть в ${player.name}`}">▶</button>` : ''}
    <button data-act="open" title="${mgT('Открыть в новой вкладке')}">↗</button>
    <button data-act="copy" title="${mgT('Копировать ссылку')}">⧉</button></span></div>`;
  const urlLine = document.createElement('div');
  urlLine.className = 'url';
  urlLine.textContent = it.url.startsWith('data:') ? it.name : it.url;
  urlLine.title = it.alt || '';
  info.prepend(urlLine);
  info.querySelector('.name').textContent = it.ep || it.name;
  info.querySelector('.name').title = it.url.startsWith('data:') ? it.name : it.url;

  card.append(thumb, tick, badge, info);
  cards.set(it.url, card);
  updateMeta(it);
  return card;
}

function updateMeta(it) {
  const card = cards.get(it.url);
  if (!card) return;
  const parts = it.ep ? [it.name] : [];
  card.classList.toggle('playing', !!it.inPlayer);
  if (it.inPlayer) parts.push(mgT('▶ в плеере'));
  if (it.w && it.h) parts.push(`${it.w}×${it.h}`);
  if (it.size) parts.push(fmtBytes(it.size));
  if (!parts.length) parts.push(it.kind === 'link' && it.alt ? it.alt : TYPES.find((t) => t.id === it.kind)?.label || '');
  card.querySelector('.m').textContent = parts.join(' · ');
}

const io = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting || state.view === 'list') continue; // в списке превью не грузим
    const v = e.target.querySelector('video');
    if (v && v.preload === 'none') { v.preload = 'metadata'; v.load(); }
    io.unobserve(e.target);
  }
}, { rootMargin: '300px' });

function buildGrid() {
  cards.clear();
  io.disconnect();
  const grid = $('#grid');
  grid.textContent = '';
  const frag = document.createDocumentFragment();
  for (const it of state.items) frag.append(makeCard(it));
  grid.append(frag);
  lastSort = null;
  renderChips();
  applyFilter();
}

function passes(it) {
  if (!state.types.has(it.kind)) return false;
  if (state.q) {
    const hay = `${it.url.startsWith('data:') ? '' : it.url} ${it.name} ${it.alt || ''} .${it.ext || ''}`.toLowerCase();
    if (!state.q.split(/\s+/).every((w) => hay.includes(w))) return false;
  }
  if (it.kind === 'image' && it.w && ((state.minW && it.w < state.minW) || (state.minH && it.h < state.minH))) return false;
  return true;
}

function sortItems(list) {
  const s = state.sort;
  if (s === 'order') return list.sort((a, b) => a.order - b.order);
  if (s === 'size') return list.sort((a, b) => ((b.w * b.h) || b.size / 100 || 0) - ((a.w * a.h) || a.size / 100 || 0) || a.order - b.order);
  if (s === 'name') return list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return list.sort((a, b) => TYPE_ORDER[a.kind] - TYPE_ORDER[b.kind] || a.order - b.order);
}

let lastSort = null;
function applyFilter() {
  const sorted = sortItems([...state.items]);
  if (lastSort !== state.sort) {
    const grid = $('#grid');
    for (const it of sorted) grid.append(cards.get(it.url));
    lastSort = state.sort;
  }
  state.visible = [];
  for (const it of sorted) {
    const ok = passes(it);
    cards.get(it.url).hidden = !ok;
    if (ok) state.visible.push(it);
  }
  if (state.items.length && !state.visible.length) setStatus(mgT('Ничего не подходит под фильтры.'));
  else if (state.items.length) setStatus('');
  updateSelectionUI();
}

function visibleSelected() {
  return state.visible.filter((it) => state.selected.has(it.url));
}

// Ссылки на страницы не скачиваем: их можно только скопировать
const downloadable = () => visibleSelected().filter((it) => it.kind !== 'link');
// Что можно сложить в плейлист: видео, аудио и стримы по http(s)
const playable = (it) => ['video', 'audio', 'stream'].includes(it.kind) && /^https?:/.test(it.url);
function onlyLinksToast() { toast(mgT('Ссылки на страницы не скачиваются, их можно скопировать: «Копировать ссылки»')); }

function updateSelectionUI() {
  for (const [url, card] of cards) card.classList.toggle('sel', state.selected.has(url));
  const n = visibleSelected().length;
  const hidden = state.selected.size - n;
  $('#count').textContent = mgT`Выбрано: ${n} из ${state.visible.length}` + (hidden > 0 ? mgT` (+${hidden} скрыто)` : '');
  const disabled = !downloadable().length || state.busy;
  $('#download').disabled = disabled;
  $('#saveDir').disabled = disabled;
  $('#copyLinks').disabled = !n;
  const p = visibleSelected().filter(playable).length;
  $('#playlist').disabled = !p || state.busy;
  $('#playlist').textContent = p > 1 ? mgT`▶ Плейлист (${p})` : mgT('▶ Плейлист');
}

let player = mgPlayer();
// Плеер выбирается в настройках (Chrome один раз спросит разрешение открыть приложение)
async function openInPlayer(url) {
  if (!await mgPlayerReady(player)) return;
  const a = document.createElement('a');
  a.href = player.href(url, mgTitle.make(url, state.pageNames || { title: state.pageTitle }));
  a.click();
  toast(mgT`Открываю в ${player.name}… Если ничего не произошло, проверьте, установлен ли ${player.name}.`);
}

// ---------------------------------------------------------------- выбор

$('#grid').addEventListener('click', async (e) => {
  const card = e.target.closest('.card');
  if (!card) return;
  const url = card.dataset.url;
  const act = e.target.closest('button')?.dataset.act;
  if (act === 'open') { chrome.tabs.create({ url, active: false }); return; }
  if (act === 'iina') { openInPlayer(url); return; }
  if (act === 'copy') { await navigator.clipboard.writeText(url); toast(mgT('Ссылка скопирована')); return; }

  if (e.shiftKey && state.anchor) {
    const urls = state.visible.map((i) => i.url);
    const a = urls.indexOf(state.anchor), b = urls.indexOf(url);
    if (a >= 0 && b >= 0) {
      const on = !state.selected.has(url) || state.selected.has(state.anchor);
      for (const u of urls.slice(Math.min(a, b), Math.max(a, b) + 1)) on ? state.selected.add(u) : state.selected.delete(u);
    }
  } else {
    state.selected.has(url) ? state.selected.delete(url) : state.selected.add(url);
  }
  state.anchor = url;
  updateSelectionUI();
});

$('#selVisible').onclick = () => { state.visible.forEach((i) => state.selected.add(i.url)); updateSelectionUI(); };
$('#selNone').onclick = () => { state.selected.clear(); updateSelectionUI(); };
$('#selInvert').onclick = () => {
  for (const i of state.visible) state.selected.has(i.url) ? state.selected.delete(i.url) : state.selected.add(i.url);
  updateSelectionUI();
};
$('#selType').onchange = (e) => {
  const type = e.target.value;
  e.target.value = '';
  if (!type) return;
  if (!state.types.has(type)) { state.types.add(type); renderChips(); applyFilter(); save(); }
  let n = 0;
  for (const i of state.visible) if (i.kind === type) { state.selected.add(i.url); n++; }
  updateSelectionUI();
  toast(mgT`Выбрано: ${n}`);
};

document.addEventListener('keydown', (e) => {
  if (e.target.matches('input, select, textarea')) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); $('#selVisible').click(); }
  if (e.key === 'Escape') $('#selNone').click();
});

// ---------------------------------------------------------------- фильтры

let qTimer;
$('#search').oninput = (e) => {
  clearTimeout(qTimer);
  qTimer = setTimeout(() => { state.q = e.target.value.trim().toLowerCase(); applyFilter(); save(); }, 120);
};
$('#minW').oninput = (e) => { state.minW = Number(e.target.value) || 0; applyFilter(); save(); };
$('#minH').oninput = (e) => { state.minH = Number(e.target.value) || 0; applyFilter(); save(); };
$('#sort').onchange = (e) => { state.sort = e.target.value; applyFilter(); save(); };
$('#zoom').oninput = (e) => { document.documentElement.style.setProperty('--card', `${e.target.value}px`); save(); };
$('#folder').oninput = () => { state.folderEdited = true; };
$('#byType').onchange = save;
function setView(v) {
  state.view = v;
  document.body.classList.toggle('list', v === 'list');
  $('#view').checked = v === 'list';
  $('#zoom').hidden = v === 'list';
  if (v === 'grid') for (const c of cards.values()) if (c.querySelector('video[preload=none]') && !state.episodes.some((e) => e.url === c.dataset.url)) io.observe(c);
}
$('#view').onchange = (e) => { setView(e.target.checked ? 'list' : 'grid'); save(); };
chrome.storage.local.get('overlay').then((r) => { $('#overlay').checked = r.overlay !== false; });
if (!MG_MAC) $('#ytdlp').hidden = $('#dub').hidden = true; // посредник yt-dlp пока есть только для macOS
$('#overlay').onchange = (e) => chrome.storage.local.set({ overlay: e.target.checked });
$('#rescan').onclick = scan;
$('#options').onclick = () => chrome.runtime.openOptionsPage();

function save() {
  chrome.storage.local.set({
    prefs: { minW: state.minW, minH: state.minH, sort: state.sort, zoom: $('#zoom').value, view: state.view, byType: $('#byType').checked,
      types: [...state.types], q: $('#search').value },
  });
}
async function loadPrefs() {
  const { prefs } = await chrome.storage.local.get('prefs');
  if (!prefs) return;
  state.minW = prefs.minW || 0; state.minH = prefs.minH || 0; state.sort = prefs.sort || 'order';
  $('#minW').value = state.minW || ''; $('#minH').value = state.minH || '';
  $('#sort').value = state.sort;
  if (prefs.zoom) { $('#zoom').value = prefs.zoom; document.documentElement.style.setProperty('--card', `${prefs.zoom}px`); }
  $('#byType').checked = !!prefs.byType;
  // какие типы показаны (чипы) и строка фильтра — как в прошлый раз
  if (Array.isArray(prefs.types)) state.types = new Set(prefs.types.filter((t) => TYPE_ORDER[t] !== undefined));
  if (prefs.q) { $('#search').value = prefs.q; state.q = prefs.q.trim().toLowerCase(); }
  setView(prefs.view === 'list' ? 'list' : 'grid');
}

// ---------------------------------------------------------------- сохранение

function progress(done, total, label = '') {
  const p = $('#progress');
  p.hidden = total === 0;
  p.querySelector('i').style.width = total ? `${(done / total) * 100}%` : '0';
  p.querySelector('span').textContent = total ? `${done}/${total} ${label}` : '';
}

function setBusy(b) {
  state.busy = b; updateSelectionUI(); $('#rescan').disabled = b;
  Object.assign($('#stop'), { hidden: !b, disabled: false, textContent: mgT('Остановить') });
}

function folderName() {
  const f = sanitize($('#folder').value, 100);
  $('#folder').value = f;
  return f;
}

// ---- очередь: многие сайты режут или банят, если тянуть много файлов разом.
// Одновременно качается dl.parallel файлов, после каждого — пауза dl.delay секунд.
let dl = mgMerge('downloads');
chrome.storage.local.get('downloads').then((r) => { dl = mgMerge('downloads', r.downloads); $('#parallel').value = dl.parallel; });
chrome.storage.onChanged.addListener((c) => { if (c.downloads) { dl = mgMerge('downloads', c.downloads.newValue); $('#parallel').value = dl.parallel; } });
$('#parallel').onchange = (e) => { dl = { ...dl, parallel: Number(e.target.value) }; chrome.storage.local.set({ downloads: dl }); };
$('#stop').onclick = () => { state.stop = true; $('#stop').disabled = true; $('#stop').textContent = mgT('Останавливаю…'); };

async function runQueue(list, job) {
  state.stop = false;
  const queue = [...list];
  const worker = async () => {
    while (queue.length && !state.stop) {
      await job(queue.shift());
      if (queue.length && dl.delay && !state.stop) await new Promise((r) => setTimeout(r, dl.delay * 1000));
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(dl.parallel, list.length)) }, worker));
  return queue.length; // сколько не начато из-за остановки
}

// Ждём, пока браузер докачает файл (или прервёт): иначе очередь ничего бы не ограничивала
function finished(id) {
  return new Promise((resolve) => {
    const check = (d) => {
      const s = d.state?.current ?? d.state;
      if (d.id === id && (s === 'complete' || s === 'interrupted')) { chrome.downloads.onChanged.removeListener(check); resolve(s === 'complete'); }
    };
    chrome.downloads.onChanged.addListener(check);
    chrome.downloads.search({ id }).then(([d]) => d && check(d));
  });
}

// Вариант 1: через chrome.downloads → ~/Downloads/<папка>/...
$('#download').onclick = async () => {
  const list = downloadable();
  if (!list.length) { onlyLinksToast(); return; }
  const folder = folderName();
  const byType = $('#byType').checked;
  const used = new Set();
  let ok = 0, fail = 0, done = 0;
  setBusy(true);
  progress(0, list.length);
  const left = await runQueue(list, async (it) => {
    const dir = byType ? `${folder}/${SUBDIR[it.kind]}` : folder;
    const path = uniquePath(dir, fileName(it, it.mime), used);
    try {
      const id = await chrome.downloads.download({ url: it.url, filename: path, conflictAction: 'uniquify', saveAs: false });
      if (await finished(id)) ok++; else fail++;
    } catch (e) {
      console.warn('download failed', it.url, e);
      fail++;
    }
    progress(++done, list.length, mgT('скачано'));
  });
  setBusy(false);
  toast(mgT`Скачано: ${ok}${fail ? mgT`, ошибок: ${fail}` : ''}${left ? mgT`, остановлено, не начато: ${left}` : ''} → Загрузки/${folder}/`, 5000);
  setTimeout(() => progress(0, 0), 3000);
};

// Вариант 2: File System Access API → любая выбранная папка/<папка>/...
$('#saveDir').onclick = async () => {
  const list = downloadable();
  if (!list.length) { onlyLinksToast(); return; }
  let root;
  try {
    root = await window.showDirectoryPicker({ id: 'media-grabber', mode: 'readwrite', startIn: 'downloads' });
  } catch (e) {
    if (e.name !== 'AbortError') toast(mgT`Не удалось открыть папку: ${e.message}`);
    return;
  }
  const folder = folderName();
  const byType = $('#byType').checked;
  setBusy(true);
  let ok = 0, fail = 0, done = 0, left = 0;
  const failed = [];
  try {
    const base = await root.getDirectoryHandle(folder, { create: true });
    const dirs = new Map();
    const getDir = async (kind) => {
      if (!byType) return base;
      if (!dirs.has(kind)) dirs.set(kind, base.getDirectoryHandle(SUBDIR[kind], { create: true }));
      return dirs.get(kind);
    };
    const used = new Set();
    // чтобы не перезаписать уже лежащие в папке файлы
    const exists = async (dir, name) => { try { await dir.getFileHandle(name); return true; } catch { return false; } };

    progress(0, list.length);
    left = await runQueue(list, async (it) => {
        try {
          const res = await fetch(it.url, { credentials: 'include' });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const dir = await getDir(it.kind);
          const sub = byType ? SUBDIR[it.kind] : '';
          let path = uniquePath(sub, fileName(it, res.headers.get('content-type')), used);
          let name = path.split('/').pop();
          while (await exists(dir, name)) { path = uniquePath(sub, name, used); name = path.split('/').pop(); }
          const fh = await dir.getFileHandle(name, { create: true });
          const w = await fh.createWritable();
          // Пишем потоком, а не через res.blob(): иначе многогигабайтный файл
          // целиком оседает в памяти и падает. pipeTo сам закроет (или прервёт) w.
          await res.body.pipeTo(w);
          // при сжатии (content-encoding) content-length не равен размеру распакованного файла
          const expected = res.headers.get('content-encoding') ? 0 : Number(res.headers.get('content-length')) || 0;
          if (expected && (await fh.getFile()).size !== expected) throw new Error(mgT('файл скачан не полностью'));
          ok++;
        } catch (e) {
          console.warn('save failed', it.url, e);
          failed.push(it);
          fail++;
        }
        progress(++done, list.length, mgT('сохранено'));
    });
  } catch (e) {
    toast(mgT`Ошибка: ${e.message}`, 5000);
  }
  setBusy(false);
  toast(mgT`Сохранено: ${ok}${fail ? mgT`, ошибок: ${fail} (попробуйте «Скачать в Загрузки» для них)` : ''}${left ? mgT`, остановлено, не начато: ${left}` : ''} → ${root.name}/${folder}/`, 5000);
  if (failed.length) {
    // оставляем выбранными только неудачные — удобно повторить другим способом
    state.selected = new Set(failed.map((i) => i.url));
    updateSelectionUI();
  }
  setTimeout(() => progress(0, 0), 3000);
};

function pageJob(btn, action) {
  if (!/^https?:/.test(state.pageUrl)) { toast(mgT('Работает только со страницами http(s)')); return; }
  const b = $(btn);
  b.disabled = true;
  setStatus(action === 'dub' ? mgT('Дубляж: запуск…') : mgT('yt-dlp: запуск…'));
  // задача идёт в background.js: страницу результатов можно закрыть, статус останется на значке расширения
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const onUpdate = (u) => {
    if (u?.type !== 'job-update' || u.id !== id) return;
    const m = u.msg, text = u.text;
    if (m.type !== 'done') { setStatus(text); return; }
    chrome.runtime.onMessage.removeListener(onUpdate);
    b.disabled = false;
    setStatus(m.ok ? '' : text, !m.ok);
    if (m.ok) toast(text, 8000);
  };
  chrome.runtime.onMessage.addListener(onUpdate);
  chrome.runtime.sendMessage({ type: 'ytdlp', id, url: state.pageUrl, title: $('#folder').value || state.pageTitle, action });
}
$('#ytdlp').onclick = () => pageJob('#ytdlp');
$('#dub').onclick = () => pageJob('#dub', 'dub');

// Плейлист .m3u из выбранных видео и аудио: сохраняется в Загрузки/<папка>/ и открывается в плеере.
// Плеер (IINA, PotPlayer) получает файл целиком, поэтому ролики идут подряд, а список виден в его панели плейлиста.
$('#playlist').onclick = async () => {
  const list = visibleSelected().filter(playable);
  if (!list.length) { toast(mgT('Выберите видео или аудио')); return; }
  const folder = folderName();
  const lines = ['#EXTM3U', `#PLAYLIST:${state.pageTitle || folder}`];
  // У серий — название с номером (Show S01E03): по нему плеер ищет титры
  const names = state.pageNames || { title: state.pageTitle };
  const label = (it) => { const t = it.ep && mgTitle.make(it.url, names); return !t ? it.name : / S\d+E\d+$/.test(t) ? t : `${t} ${it.ep}`; };
  for (const it of list) lines.push(`#EXTINF:-1,${label(it).replace(/[\r\n]+/g, ' ')}`, it.url);
  const url = `data:audio/x-mpegurl;charset=utf-8,${encodeURIComponent(lines.join('\n') + '\n')}`;
  let id;
  try {
    id = await chrome.downloads.download({ url, filename: `${folder}/${folder}.m3u`, conflictAction: 'overwrite', saveAs: false });
  } catch (e) { toast(mgT`Не удалось сохранить плейлист: ${e.message}`, 5000); return; }
  if (!await finished(id)) { toast(mgT('Не удалось сохранить плейлист'), 5000); return; }
  const [d] = await chrome.downloads.search({ id });
  if (!player) { toast(mgT`Плейлист сохранён: Загрузки/${folder}/${folder}.m3u`, 5000); return; }
  if (!await mgPlayerReady(player)) return;
  const a = document.createElement('a');
  // IINA берёт адрес file://, PotPlayer (Windows) — обычный путь к файлу
  a.href = player.href(d.filename.startsWith('/') ? `file://${d.filename.split('/').map(encodeURIComponent).join('/')}` : d.filename);
  a.click();
  toast(mgT`Плейлист из ${list.length} — открываю в ${player.name}. Файл: Загрузки/${folder}/${folder}.m3u`, 5000);
};

$('#copyLinks').onclick = async () => {
  const list = visibleSelected().filter((i) => !i.url.startsWith('data:'));
  await navigator.clipboard.writeText(list.map((i) => i.url).join('\n'));
  toast(mgT`Скопировано ссылок: ${list.length}`);
};

// ---------------------------------------------------------------- старт
chrome.storage.local.get('player').then((r) => { player = mgPlayer(r.player?.app); }).then(loadPrefs).then(scan);
