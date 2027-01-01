'use strict';
importScripts('settings.js', 'i18n.js', 'ytdlp.js');

// Клик по иконке: открываем страницу результатов рядом с текущей вкладкой.
chrome.action.onClicked.addListener((tab) => {
  chrome.tabs.create({
    url: chrome.runtime.getURL(`grabber.html?tab=${tab.id}`),
    index: tab.index + 1,
    openerTabId: tab.id,
  });
});

// ---------------------------------------------------------------------------
// Правая кнопка и чистое копирование: меню на иконке (правый клик по ней).
// Сайты «всегда» — в storage.local (unlock.hosts), ручное вкл/выкл для вкладки —
// в storage.session (unlockTabs: { tabId: { host, on } }), действует, пока в вкладке тот же сайт.
// ---------------------------------------------------------------------------
const MENU = { tab: 'mg-unlock-tab', site: 'mg-unlock-site', clean: 'mg-clean-copy', plain: 'mg-plain-copy' };

function siteKey(url) {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.hostname : u.protocol === 'file:' ? u.protocol : '';
  } catch { return ''; }
}
const getUnlock = async () => mgMerge('unlock', (await chrome.storage.local.get('unlock')).unlock);
const getTabs = async () => (await chrome.storage.session.get('unlockTabs')).unlockTabs || {};

// null — ничего не выбрано вручную, решает список сайтов
async function unlockTabState(tab) {
  const t = tab?.id != null && (await getTabs())[tab.id];
  return t && t.host === siteKey(tab.url) ? t.on : null;
}

// Меню значка. Пересобираем и при смене языка
async function buildMenus() {
  await mgLang.ready;
  chrome.contextMenus.removeAll(() => {
    const add = (id, title) => chrome.contextMenus.create({ id, title, type: 'checkbox', contexts: ['action'] });
    add(MENU.tab, mgT('Разрешить правую кнопку (эта вкладка)'));
    add(MENU.site, mgT('Всегда на этом сайте'));
    add(MENU.clean, mgT('Чистое копирование'));
    add(MENU.plain, mgT('Копировать без форматирования'));
    if (MG_MAC) chrome.contextMenus.create({ id: 'mg-dub-file', title: mgT('Дубляж файла с диска…'), contexts: ['action'] });
    refreshMenu();
    jobsReady.then(resetJobMenu);
  });
}
chrome.storage.onChanged.addListener(({ i18n: c }) => { if (c?.oldValue && c.oldValue.lang !== c.newValue?.lang) buildMenus(); });

chrome.runtime.onInstalled.addListener(async ({ reason, previousVersion }) => {
  // С 1.18.0 голос дубляжа по умолчанию — офлайн Silero; сохранённый голос Microsoft меняем на соответствующий
  if (reason === 'update' && previousVersion && previousVersion.localeCompare('1.18.0', undefined, { numeric: true }) < 0) {
    const { dub } = await chrome.storage.local.get('dub');
    if (dub?.voice?.startsWith('ru-RU-')) await chrome.storage.local.set({ dub: { ...dub, voice: /Dmitry/.test(dub.voice) ? 'silero:aidar' : 'silero:xenia' } });
  }
  // В 1.8.0 чистое копирование было выключено по умолчанию, с 1.8.1 — включено
  if (reason === 'update' && previousVersion === '1.8.0') {
    const { unlock } = await chrome.storage.local.get('unlock');
    if (unlock?.cleanCopy === false) await chrome.storage.local.set({ unlock: { ...unlock, cleanCopy: true } });
  }
  buildMenus();
});

const activeTab = async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];

async function refreshMenu(tab) {
  tab ??= await activeTab();
  const cfg = await getUnlock();
  const host = siteKey(tab?.url);
  const siteOn = !!host && cfg.hosts.includes(host);
  const tabOn = (await unlockTabState(tab)) ?? siteOn;
  const set = (id, props) => chrome.contextMenus.update(id, props).catch(() => {});
  set(MENU.tab, { checked: tabOn, enabled: !!host });
  set(MENU.site, { checked: siteOn, enabled: !!host });
  set(MENU.clean, { checked: cfg.cleanCopy });
  set(MENU.plain, { checked: cfg.plainCopy, enabled: cfg.cleanCopy });
}

chrome.tabs.onActivated.addListener(({ tabId }) => chrome.tabs.get(tabId).then(refreshMenu, () => {}));
chrome.tabs.onUpdated.addListener((tabId, info, tab) => { if (tab.active && (info.url || info.status === 'complete')) refreshMenu(tab); });
chrome.windows.onFocusChanged.addListener(() => refreshMenu().catch(() => {}));
chrome.storage.onChanged.addListener((ch) => { if (ch.unlock || ch.unlockTabs) refreshMenu().catch(() => {}); });
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const tabs = await getTabs();
  if (tabs[tabId]) { delete tabs[tabId]; chrome.storage.session.set({ unlockTabs: tabs }); }
});

// Включает/выключает во всех фреймах вкладки без перезагрузки. Если вкладка открыта
// до установки расширения, скрипта в ней ещё нет — сначала внедряем его.
async function pushUnlock(tabId, state) {
  const target = { tabId, allFrames: true };
  try {
    await chrome.scripting.executeScript({ target, files: ['settings.js', 'unlock.js'], injectImmediately: true });
    await chrome.scripting.executeScript({ target, func: (s) => window.__mgUnlock?.(s), args: [state], injectImmediately: true });
  } catch (e) { console.warn('unlock:', e.message); } // chrome://, магазин расширений и т. п.
}

async function onMenuClick(info, tab) {
  if (/^mg-(job|dub-file)/.test(String(info.menuItemId)) && await onJobMenu(String(info.menuItemId))) return;
  const cfg = await getUnlock();
  const host = siteKey(tab?.url);
  if (info.menuItemId === MENU.tab && host) {
    const tabs = await getTabs();
    tabs[tab.id] = { host, on: info.checked };
    await chrome.storage.session.set({ unlockTabs: tabs });
    await pushUnlock(tab.id, info.checked);
  } else if (info.menuItemId === MENU.site && host) {
    cfg.hosts = info.checked ? [...new Set([...cfg.hosts, host])] : cfg.hosts.filter((h) => h !== host);
    const tabs = await getTabs();
    delete tabs[tab.id]; // ручной выбор для вкладки больше не нужен: решает список сайтов
    await chrome.storage.session.set({ unlockTabs: tabs });
    await chrome.storage.local.set({ unlock: cfg });
    await pushUnlock(tab.id, null);
  } else if (info.menuItemId === MENU.clean) {
    await chrome.storage.local.set({ unlock: { ...cfg, cleanCopy: info.checked } });
  } else if (info.menuItemId === MENU.plain) {
    await chrome.storage.local.set({ unlock: { ...cfg, plainCopy: info.checked } });
  }
  refreshMenu(tab);
}
chrome.contextMenus.onClicked.addListener(onMenuClick);

// Окно «картинка в картинке» (pip.js): ставим туда, где оно было в прошлый раз, хоть на другой экран.
// Окно видно в chrome.windows как обычное; находим его по месту и размеру, которые сообщил pip.js.
async function placePip({ x, y, w, h, bounds }) {
  let want = bounds; // клавиши 1/2/3/0 в окне: новый размер и место
  if (!want) {
    const { pipPos, pipSize } = await chrome.storage.local.get(['pipPos', 'pipSize']);
    // размер — с рамкой (pip.js сохраняет outerWidth/outerHeight), requestWindow же принимает размер без неё
    want = { ...(pipPos && { left: pipPos.left, top: pipPos.top }), ...(pipSize && { width: pipSize.width, height: pipSize.height }) };
  }
  if (!Object.keys(want).length) return;
  for (let i = 0; i < 5; i++) {
    const win = (await chrome.windows.getAll()).find((v) => v.left === x && v.top === y && v.width === w && v.height === h);
    if (win) { await chrome.windows.update(win.id, want).catch(() => {}); return; }
    await new Promise((r) => setTimeout(r, 100));
  }
}

// Встроенный плеер YouTube, перенесённый в окно «картинка в картинке»: у окна нет своего адреса,
// и YouTube без заголовка Referer показывает «Error 153». На время окна подставляем адрес страницы —
// только для загрузки этого фрейма (метка mg_pip=<id> в его адресе).
async function pipReferer({ id, referer }) {
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [id],
    addRules: referer ? [{
      id, priority: 1,
      action: { type: 'modifyHeaders', requestHeaders: [{ header: 'referer', operation: 'set', value: referer }] },
      condition: { urlFilter: `mg_pip=${id}`, resourceTypes: ['sub_frame'] },
    }] : [],
  });
}

// Пока где-то видео играет в картинке в картинке, экран не гаснет (сам браузер держит экран,
// только пока видео видно во вкладке). Ключи «вкладка:фрейм» — в storage.session, чтобы пережить перезапуск SW.
async function setAwake(key, on) {
  const { awake = [] } = await chrome.storage.session.get('awake');
  const set = new Set(awake);
  if (on) set.add(key); else set.delete(key);
  await chrome.storage.session.set({ awake: [...set] });
  if (set.size) chrome.power.requestKeepAwake('display'); else chrome.power.releaseKeepAwake();
}
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const { awake = [] } = await chrome.storage.session.get('awake');
  const left = awake.filter((k) => !k.startsWith(`${tabId}:`));
  if (left.length === awake.length) return;
  await chrome.storage.session.set({ awake: left });
  if (!left.length) chrome.power.releaseKeepAwake();
});

// ---- задачи yt-dlp и дубляжа: статус на значке, список в меню значка, уведомление по готовности.
// Задачи идут здесь, а не на странице: закрытая вкладка их не прерывает и не теряет.
const JOBS_MENU = 'mg-jobs';
const DUB_LOG = '~/Library/Logs/mediagrabber-dub.log';
const jobs = new Map(); // id → { id, title, action, text, pct, state: run|ok|err, file, dir, error, t0, t1 }
const jobsReady = mgLang.ready.then(() => chrome.storage.session.get('jobs')).then((r) => {
  for (const j of r.jobs || []) jobs.set(j.id, j.state === 'run' ? { ...j, state: 'err', error: mgT('прервано: браузер перезапустил расширение'), text: mgT('прервано') } : j);
  renderJobs();
}).catch(() => {});

function startJob({ id, url, title, action, src, file }, onUpdate) {
  id ||= `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const dubbing = action === 'dub' || action === 'dub-file';
  const job = { id, title: title || url || file, action: dubbing ? 'dub' : action, text: mgT('запуск…'), pct: dubbing ? (file ? 10 : 0) : null, state: 'run', t0: Date.now() };
  jobs.set(id, job);
  renderJobs();
  runYtdlp({ url, title, action, src, file }, (m) => {
    const text = ytdlpText(m, job.action);
    if (m.type === 'progress') {
      const p = parseFloat(m.percent);
      if (Number.isFinite(p)) job.pct = job.action === 'dub' ? p * 0.1 : p;
      job.text = text;
    } else if (m.type === 'status') {
      if (typeof m.percent === 'number') job.pct = m.percent;
      job.text = text;
    } else if (m.type === 'done') {
      Object.assign(job, { state: m.ok ? 'ok' : 'err', file: m.file, dir: m.dir, error: m.error, text, pct: m.ok ? 100 : job.pct, t1: Date.now() });
      notifyJob(job);
    }
    renderJobs(m.type === 'done');
    onUpdate?.(m, text);
    chrome.runtime.sendMessage({ type: 'job-update', id, text, msg: m }).catch(() => {}); // страница результатов
  });
  return id;
}

const jobName = (j) => (j.action === 'dub' ? mgT('Дубляж') : 'yt-dlp');
const short = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
function jobLine(j) {
  const head = j.state === 'run' ? `⏳ ${jobName(j)}${j.pct != null ? ` ${Math.floor(j.pct)}%` : ''}` : `${j.state === 'ok' ? '✓' : '✗'} ${jobName(j)}`;
  return `${head} — ${short(j.title, 40)}`;
}

let menuIds = new Set(); // пункты задач, созданные в меню значка
let renderTimer = 0, renderAt = 0;
function renderJobs(now) {
  // меню и значок обновляем не чаще раза в секунду
  clearTimeout(renderTimer);
  const wait = now ? 0 : Math.max(0, 1000 - (Date.now() - renderAt));
  renderTimer = setTimeout(drawJobs, wait);
}
function drawJobs() {
  renderAt = Date.now();
  const list = [...jobs.values()].sort((a, b) => b.t0 - a.t0).slice(0, 8);
  chrome.storage.session.set({ jobs: list }).catch(() => {});
  const running = list.filter((j) => j.state === 'run');
  const recent = list.find((j) => j.state !== 'run' && Date.now() - j.t1 < 60000);
  let badge = '', color = '#3b6fd8';
  if (running.length) {
    const j = running[0];
    badge = j.pct != null ? `${Math.floor(j.pct)}%` : '…';
  } else if (recent) {
    badge = recent.state === 'ok' ? '✓' : '!';
    color = recent.state === 'ok' ? '#2e8b57' : '#c0392b';
    setTimeout(() => renderJobs(), 60500 - (Date.now() - recent.t1));
  }
  chrome.action.setBadgeText({ text: badge }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ color }).catch(() => {});
  const tip = running.map((j) => (running.length > 1 ? `${short(j.title, 30)}: ${j.text}` : j.text)).join('\n');
  chrome.action.setTitle({ title: mgT`Найти медиа на странице${tip ? `\n\n${tip}` : ''}` }).catch(() => {});

  // меню значка: «Задачи» с пунктами; клик по готовой — показать в Finder, по идущему дубляжу — открыть лог
  const want = new Map(list.map((j) => [`mg-job-${j.id}`, jobLine(j)]));
  if (list.some((j) => j.state !== 'run')) want.set('mg-jobs-clear', mgT('Убрать завершённые'));
  const make = (id, title, parentId) => {
    if (menuIds.has(id)) chrome.contextMenus.update(id, { title }, () => void chrome.runtime.lastError);
    else { chrome.contextMenus.create({ id, title, contexts: ['action'], ...(parentId && { parentId }) }, () => void chrome.runtime.lastError); menuIds.add(id); }
  };
  for (const id of menuIds) {
    if (id !== JOBS_MENU && !want.has(id)) { chrome.contextMenus.remove(id, () => void chrome.runtime.lastError); menuIds.delete(id); }
  }
  if (!want.size) {
    if (menuIds.has(JOBS_MENU)) { chrome.contextMenus.remove(JOBS_MENU, () => void chrome.runtime.lastError); menuIds.delete(JOBS_MENU); }
    return;
  }
  make(JOBS_MENU, running.length ? mgT`Задачи: идёт ${running.length}` : mgT('Задачи yt-dlp и дубляжа'));
  for (const [id, title] of want) make(id, title, JOBS_MENU);
}
function resetJobMenu() { menuIds = new Set(); renderJobs(true); } // после contextMenus.removeAll

// «Дубляж файла с диска…»: выбор файлов в окне macOS, каждый — отдельная задача (дубляжи идут по очереди)
async function dubFiles() {
  const r = await nativeCall({ action: 'choose-files', prompt: mgT('Видео для дубляжа') });
  if (!r.ok) {
    if (r.error !== 'отменено') chrome.notifications?.create({ type: 'basic', iconUrl: 'icons/128.png', title: mgT('Дубляж файла'), message: mgTm(r.error) || mgT('не получилось') });
    return;
  }
  for (const file of r.files) startJob({ title: file.split('/').pop(), action: 'dub-file', file });
}

async function onJobMenu(id) {
  if (id === 'mg-dub-file') { if (MG_MAC) dubFiles(); return true; }
  if (id === 'mg-jobs-clear') {
    for (const [k, j] of jobs) if (j.state !== 'run') jobs.delete(k);
    renderJobs(true);
    return true;
  }
  const j = id.startsWith('mg-job-') && jobs.get(id.slice(7));
  if (!j) return id === JOBS_MENU;
  if (j.state === 'ok') nativeCall({ action: 'reveal', path: j.file || j.dir });
  else if (j.state === 'run' && j.action === 'dub') nativeCall({ action: 'open', path: DUB_LOG });
  else if (j.state === 'err') notifyJob(j);
  return true;
}

function notifyJob(j) {
  const ok = j.state === 'ok';
  const path = (j.file || j.dir || '').replace(/^\/Users\/[^/]+/, '~');
  chrome.notifications?.create(`mg-job-${j.id}`, {
    type: 'basic', iconUrl: 'icons/128.png',
    title: ok ? (j.action === 'dub' ? mgT('Дубляж готов') : mgT('yt-dlp: скачано')) : mgT`${jobName(j)}: ошибка`,
    message: ok ? `${j.title}\n${path}` : `${j.title}\n${j.error || ''}`.slice(0, 300),
    buttons: ok && path ? [{ title: mgT('Показать в Finder') }] : [],
    requireInteraction: ok && j.action === 'dub',
  }, () => void chrome.runtime.lastError);
}
const revealFromNote = (nid) => {
  const j = jobs.get(nid.replace(/^mg-job-/, ''));
  if (j?.state === 'ok') nativeCall({ action: 'reveal', path: j.file || j.dir });
  chrome.notifications.clear(nid);
};
chrome.notifications?.onButtonClicked.addListener(revealFromNote);
chrome.notifications?.onClicked.addListener(revealFromNote);

// Скачивание из панели над видео → Загрузки/<название вкладки>/<файл>
function sanitize(s, max = 100) {
  s = String(s || '').replace(/[\u0000-\u001f\u007f<>:"/\\|?*~]/g, '_').replace(/\s+/g, ' ').trim().replace(/^[.\s]+|[.\s]+$/g, '');
  return (s.length > max ? s.slice(0, max).trim() : s) || 'video';
}

function downloadPath(tab, url, name) {
  if (!name) {
    name = 'video.mp4';
    try {
      const seg = new URL(url).pathname.split('/').filter(Boolean).pop();
      if (seg) name = decodeURIComponent(seg);
    } catch { /* noop */ }
  }
  name = sanitize(name, 120);
  if (!/\.[a-z0-9]{2,5}$/i.test(name)) name += '.mp4';
  return `${sanitize(tab?.title)}/${name}`;
}

// Имя для картинки из zoom.js: подпись, а если её нет — имя файла. Расширение — из адреса или по типу ответа сервера
const IMAGE_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif', 'image/gif': 'gif', 'image/bmp': 'bmp' };
async function imageName(url, caption) {
  let file = '';
  try { if (/^http/.test(url)) file = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() || ''); } catch { /* noop */ }
  let ext = /\.(jpe?g|png|webp|avif|gif|bmp)$/i.exec(file)?.[1].toLowerCase();
  if (!ext) {
    const data = /^data:(image\/[a-z]+)/i.exec(url)?.[1];
    const type = data || await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(4000) }).then((r) => r.headers.get('content-type'), () => '');
    ext = IMAGE_EXT[(type || '').split(';')[0].trim().toLowerCase()] || 'jpg';
  }
  return `${sanitize(caption || file.replace(/\.\w{2,5}$/, '') || 'image', 90)}.${ext}`;
}

// Файл картинки для копирования в буфер. Сообщение вмещает 64 МБ, base64 длиннее файла на треть
async function imageData(url) {
  if (!/^https?:/i.test(url)) throw new Error('bad url');
  const r = await fetch(url, { credentials: 'include', signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const blob = await r.blob();
  if (!/^image\/|octet-stream/i.test(blob.type)) throw new Error('not an image');
  if (blob.size > 45e6) throw new Error('too big');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return { ok: true, mime: blob.type, data: btoa(bin) };
}

// Offscreen-документ: там склеиваются дорожки и создаётся blob-ссылка.
async function ensureOffscreen() {
  const have = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (have.length) return;
  try {
    await chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['BLOBS'], justification: mgT('Склейка видео и звука в один файл') });
  } catch (e) {
    if (!/single offscreen/i.test(e.message)) throw e; // уже создаётся параллельным запросом
  }
}

const pendingBlobs = new Map(); // downloadId -> blob url
chrome.downloads.onChanged.addListener((d) => {
  const url = pendingBlobs.get(d.id);
  if (!url || !d.state || d.state.current === 'in_progress') return;
  pendingBlobs.delete(d.id);
  chrome.runtime.sendMessage({ target: 'offscreen', type: 'revoke', url }).catch(() => {});
});

async function downloadMerged(tab, msg) {
  await ensureOffscreen();
  const r = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'mux', video: msg.video, audio: msg.audio });
  if (!r?.ok) throw new Error(mgT`склейка не удалась: ${mgTm(r?.error) || mgT('нет ответа')}`);
  const path = downloadPath(tab, '', msg.name);
  const id = await chrome.downloads.download({ url: r.url, filename: path, conflictAction: 'uniquify', saveAs: false });
  pendingBlobs.set(id, r.url);
  return { ok: true, path, size: r.size };
}

// «Текст и вывод»: данные для summary.html. Храним последние пять, в session помещается 10 МБ
async function openSummary({ url, title, cues, lang, partial }, tab) {
  const old = Object.keys(await chrome.storage.session.get(null)).filter((k) => /^sum_\d+$/.test(k)).sort();
  await chrome.storage.session.remove(old.slice(0, Math.max(0, old.length - 4)));
  const id = Date.now();
  await chrome.storage.session.set({ [`sum_${id}`]: { url, title: title || (tab?.title || '').replace(/^\(\d+\)\s*/, '').replace(/ - YouTube$/, '') || url, cues, lang, partial } });
  await chrome.tabs.create({ url: `summary.html?id=${id}`, ...(tab && { index: tab.index + 1, openerTabId: tab.id }) });
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.target === 'offscreen') return; // это сообщения для offscreen.js
  if (msg?.type === 'ig-prog') { igAddProgressive(sender.tab?.id, msg.urls).then(() => reply({ ok: true })); return true; }
  if (msg?.type === 'ig-resolve') { igResolve(sender.tab?.id, msg.duration).then(reply); return true; }
  if (msg?.type === 'page-title' && sender.tab) { // название с верхней страницы для видео во фрейме
    chrome.scripting.executeScript({ target: { tabId: sender.tab.id }, func: () => mgTitle.page() })
      .then((r) => reply(r[0]?.result), () => reply({ title: sender.tab.title }));
    return true;
  }
  if (msg?.type === 'options') { chrome.runtime.openOptionsPage(); return; }
  if (msg?.type === 'focus-tab' && sender.tab) {
    chrome.tabs.update(sender.tab.id, { active: true }).catch(() => {});
    chrome.windows.update(sender.tab.windowId, { focused: true }).catch(() => {});
    return;
  }
  if (msg?.type === 'pip-place') { placePip(msg); return; }
  if (msg?.type === 'pip-referer') { pipReferer(msg).then(() => reply({ ok: true }), (e) => reply({ ok: false, error: e.message })); return true; }
  if (msg?.type === 'pip-awake' && sender.tab) { setAwake(`${sender.tab.id}:${sender.frameId || 0}`, msg.on); return; }
  if (msg?.type === 'unlock-tab') { unlockTabState(sender.tab).then((on) => reply({ on })); return true; }
  if (msg?.type === 'ytdlp') {
    const tabId = sender.tab?.id;
    const frameId = sender.frameId || 0;
    startJob({ id: msg.id, url: msg.url, title: msg.title || sender.tab?.title, action: msg.action, src: msg.src }, (m, text) => {
      if (tabId != null) chrome.tabs.sendMessage(tabId, { type: 'ytdlp-update', id: msg.id, text, msg: m }, { frameId }).catch(() => {});
    });
    reply({ ok: true });
    return;
  }
  if (msg?.type === 'summary-open') { openSummary(msg, sender.tab).then(() => reply({ ok: true }), (e) => reply({ ok: false, error: e.message })); return true; }
  if (msg?.type === 'native-call') { nativeCall(msg.call).then(reply); return true; }
  if (msg?.type === 'download-merged') {
    downloadMerged(sender.tab, msg).then(reply, (e) => reply({ ok: false, error: e.message }));
    return true;
  }
  if (msg?.type === 'download-image') {
    imageName(msg.url, msg.name)
      .then((name) => { const path = `${sanitize(sender.tab?.title)}/${name}`; return chrome.downloads.download({ url: msg.url, filename: path, conflictAction: 'uniquify', saveAs: false }).then(() => reply({ ok: true, path })); })
      .catch((e) => reply({ ok: false, error: e.message }));
    return true;
  }
  if (msg?.type === 'image-data') { imageData(msg.url).then(reply, (e) => reply({ ok: false, error: e.message })); return true; }
  if (msg?.type !== 'download') return;
  const path = downloadPath(sender.tab, msg.url, msg.name);
  chrome.downloads.download({ url: msg.url, filename: path, conflictAction: 'uniquify', saveAs: false })
    .then(() => reply({ ok: true, path }), (e) => reply({ ok: false, error: e.message }));
  return true;
});

// ---------------------------------------------------------------------------
// Перехват сетевых запросов: ловим видео/аудио/стримы, которых нет в DOM
// (например, плееры, которые подгружают .mp4 через XHR или <video> без src).
// ---------------------------------------------------------------------------
const VIDEO_EXT = /\.(mp4|webm|mov|m4v|mkv|avi|ogv|flv|3gp|wmv)(\?|#|$)/i;
const AUDIO_EXT = /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|weba)(\?|#|$)/i;
const STREAM_EXT = /\.(m3u8|mpd)(\?|#|$)/i;
const SEGMENT_EXT = /\.(ts|m4s|m4f|aac\d*|cmfv|cmfa)(\?|#|$)/i;
const MAX_PER_TAB = 400;

const key = (tabId) => `net_${tabId}`;
let queue = Promise.resolve();
const serialize = (fn) => (queue = queue.then(fn).catch((e) => console.warn(e)));

function classify(url, ct) {
  ct = (ct || '').toLowerCase();
  if (SEGMENT_EXT.test(url) || ct.includes('mp2t')) return null; // куски стрима — не нужны
  if (ct.includes('mpegurl') || ct.includes('dash+xml') || STREAM_EXT.test(url)) return 'stream';
  if (ct.startsWith('video/') || VIDEO_EXT.test(url)) return 'video';
  if (ct.startsWith('audio/') || AUDIO_EXT.test(url)) return 'audio';
  return null;
}

// ---------------------------------------------------------------------------
// Instagram / Facebook: видео играет через blob (DASH). Плеер тянет куски
// дорожек …/xxx.mp4?…&bytestart=…&byteend=…; без этих параметров CDN отдаёт
// дорожку целиком. Параметр efg (base64 JSON) содержит xpv_asset_id (общий
// для всех дорожек ролика), duration_s, bitrate и vencode_tag (…_audio — звук).
// Готовый mp4 со звуком (video_versions) присылает ig-hook.js из JSON страницы.
// ---------------------------------------------------------------------------
const IG_HOST = /(^|\.)(cdninstagram\.com|fbcdn\.net)$/i;
const IG_MAX_ASSETS = 150;
const igKey = (tabId) => `ig_${tabId}`;

function igInfo(rawUrl) {
  let u;
  try { u = new URL(rawUrl); } catch { return null; }
  if (!IG_HOST.test(u.hostname) || !/\.mp4$/i.test(u.pathname)) return null;
  const efg = u.searchParams.get('efg');
  if (!efg) return null;
  let g;
  try { g = JSON.parse(atob(efg.replace(/-/g, '+').replace(/_/g, '/'))); } catch { return null; }
  if (!g?.xpv_asset_id) return null;
  u.searchParams.delete('bytestart');
  u.searchParams.delete('byteend');
  const tag = String(g.vencode_tag || '');
  const role = /progressive/i.test(tag) ? 'prog' : /audio/i.test(tag) ? 'audio' : 'video';
  const q = /(\d{3,4})p?(?:_|$)/.exec(tag.split('.').pop() || '');
  return { url: u.href, asset: String(g.xpv_asset_id), dur: Number(g.duration_s) || 0, bitrate: Number(g.bitrate) || 0, tag, role, height: q ? Number(q[1]) : 0 };
}

const IG_NAMES = { prog: (a) => `instagram_${a}.mp4`, video: (a) => `instagram_${a}_video.mp4`, audio: (a) => `instagram_${a}_audio.m4a` };

// Обновляет дорожку ролика; в журнал для страницы результатов кладёт только лучшие.
async function igStore(tabId, info, size = 0) {
  const k = igKey(tabId);
  const assets = (await chrome.storage.session.get(k))[k] || {};
  const a = assets[info.asset] || (assets[info.asset] = { asset: info.asset, dur: 0 });
  a.dur = a.dur || info.dur;
  a.t = Date.now();
  if (info.role !== 'prog') a.played = a.t; // плеер качает куски — ролик реально проигрывается
  const prev = a[info.role];
  // видео: берём дорожку с наибольшим битрейтом; звук и готовый mp4 — первую попавшуюся
  const better = !prev || (info.role === 'video' && info.bitrate > (prev.bitrate || 0));
  const replaced = better && prev && prev.url !== info.url ? prev.url : null;
  if (better) a[info.role] = { url: info.url, bitrate: info.bitrate, height: info.height, size: size || 0 };
  else if (prev.url === info.url && size > (prev.size || 0)) prev.size = size;

  const ids = Object.keys(assets);
  if (ids.length > IG_MAX_ASSETS) {
    ids.sort((x, y) => assets[x].t - assets[y].t).slice(0, ids.length - IG_MAX_ASSETS).forEach((id) => delete assets[id]);
  }
  await chrome.storage.session.set({ [k]: assets });

  if (!better && !(size && prev.url === info.url)) return;
  const nk = key(tabId);
  const net = (await chrome.storage.session.get(nk))[nk] || {};
  if (replaced) delete net[replaced];
  const cur = a[info.role];
  if (!net[cur.url] && Object.keys(net).length >= MAX_PER_TAB) return;
  net[cur.url] = {
    url: cur.url, kind: info.role === 'audio' ? 'audio' : 'video', mime: info.role === 'audio' ? 'audio/mp4' : 'video/mp4',
    size: cur.size || 0, h: cur.height || 0, source: 'network', fname: IG_NAMES[info.role](info.asset),
    alt: info.role === 'video' ? mgT('Instagram: только видео, без звука') : info.role === 'audio' ? mgT('Instagram: только звук') : mgT('Instagram: видео со звуком'),
  };
  await chrome.storage.session.set({ [nk]: net });
}

function igAddProgressive(tabId, urls) {
  if (tabId == null || !Array.isArray(urls)) return Promise.resolve();
  return serialize(async () => {
    for (const raw of urls.slice(0, 50)) {
      const info = igInfo(raw);
      if (info) await igStore(tabId, { ...info, role: 'prog' });
    }
  });
}

// Подбирает ролик для <video> по длительности (в efg она округлена до секунд);
// среди подходящих — тот, чьи куски плеер запрашивал последним.
async function igResolve(tabId, duration) {
  await queue;
  const k = igKey(tabId);
  const list = Object.values((await chrome.storage.session.get(k))[k] || {}).filter((a) => a.prog || a.video);
  const d = Number(duration);
  const fits = (a) => !(d > 0 && isFinite(d) && a.dur) || Math.abs(a.dur - d) <= 1.5;
  const cand = list.filter(fits).sort((x, y) => (y.played || 0) - (x.played || 0) || y.t - x.t);
  const a = cand[0];
  if (!a) return { ok: false };
  const pick = (role) => a[role] && { url: a[role].url, name: IG_NAMES[role](a.asset), height: a[role].height || 0 };
  return { ok: true, asset: a.asset, prog: pick('prog'), video: pick('video'), audio: pick('audio') };
}

chrome.webRequest.onResponseStarted.addListener(
  (d) => {
    if (d.tabId < 0 || !/^https?:/.test(d.url)) return;
    const header = (n) => d.responseHeaders?.find((h) => h.name.toLowerCase() === n)?.value || '';
    const ig = igInfo(d.url);
    if (ig) {
      const range = /\/(\d+)\s*$/.exec(header('content-range'));
      const size = range ? Number(range[1]) : (/bytestart/.test(d.url) ? 0 : Number(header('content-length')) || 0);
      serialize(() => igStore(d.tabId, ig, size));
      return;
    }
    const ct = header('content-type');
    const kind = classify(d.url, ct);
    if (!kind) return;
    // Для range-запросов реальный размер в Content-Range: bytes 0-100/123456
    const range = /\/(\d+)\s*$/.exec(header('content-range'));
    const size = Number(range ? range[1] : header('content-length')) || 0;

    serialize(async () => {
      const k = key(d.tabId);
      const data = (await chrome.storage.session.get(k))[k] || {};
      if (!data[d.url] && Object.keys(data).length >= MAX_PER_TAB) return;
      data[d.url] = { url: d.url, kind, mime: ct.split(';')[0], size: Math.max(size, data[d.url]?.size || 0), source: 'network' };
      await chrome.storage.session.set({ [k]: data });
    });
  },
  { urls: ['<all_urls>'], types: ['media', 'xmlhttprequest', 'other', 'object'] },
  ['responseHeaders']
);

// Сброс журнала при переходе на другую страницу и при закрытии вкладки.
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === 'loading' && info.url) serialize(() => chrome.storage.session.remove(key(tabId)));
});
chrome.tabs.onRemoved.addListener((tabId) => serialize(() => chrome.storage.session.remove([key(tabId), igKey(tabId)])));
