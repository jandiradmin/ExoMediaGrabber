'use strict';
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const cfg = {};
const BUTTONS = {
  iina: mgT('Открыть в плеере'), dl: mgT('Скачать (прямая ссылка)'), dla: mgT('Instagram: скачать со звуком'), dlv: mgT('Instagram: скачать без звука'),
  ytdlp: mgT('Скачать через yt-dlp'), dub: mgT('Дубляж'), sum: mgT('Текст и вывод (по субтитрам)'), pip: mgT('Картинка в картинке (Alt/⌥+P)'), copy: mgT('Копировать ссылку'), name: mgT('Копировать название с номером серии'), q: mgT('Качество видео (1080p)'),
};
const MODS = MG_MAC ? { Ctrl: 'Ctrl', Alt: '⌥ Option', Shift: '⇧ Shift' } : { Ctrl: 'Ctrl', Alt: 'Alt', Shift: 'Shift' };
const MAC_ONLY = ['ytdlp', 'dub'];
const ACTIONS = { keysFaster: mgT('Быстрее'), keysSlower: mgT('Медленнее'), keysReset: mgT('Обычная скорость'), keysBigger: mgT('Окно больше'), keysSmaller: mgT('Окно меньше') };
const PIP_KEYS = ['keysBigger', 'keysSmaller']; // действуют только в окне «картинка в картинке», не на YouTube

let savedTimer;
async function save(name) {
  await chrome.storage.local.set({ [name]: cfg[name] });
  $('#saved').textContent = mgT('Сохранено');
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => { $('#saved').textContent = ''; }, 1500);
}

// ---- обычные поля: data-s="раздел.ключ"
function render() {
  for (const el of $$('[data-s]')) {
    const [sec, key] = el.dataset.s.split('.');
    if (el.type === 'checkbox') el.checked = cfg[sec][key]; else el.value = cfg[sec][key];
    const out = el.parentElement.querySelector('output');
    if (out) out.textContent = cfg[sec][key] + (out.dataset.unit || '');
  }
  for (const el of $$('[data-if]')) {
    const [sec, key] = el.dataset.if.split('.');
    el.classList.toggle('off', !cfg[sec][key]);
    el.inert = !cfg[sec][key];
  }
  $('#buttons').classList.toggle('off', !$('#overlay').checked);
  $('#buttons').inert = !$('#overlay').checked;
  for (const i of $$('#buttons input')) i.checked = cfg.buttons[i.dataset.b];
  for (const i of $$('#mods input')) i.checked = cfg.youtube.wheelMods.includes(i.value);
  const p = mgPlayer(cfg.player.app);
  $('#playerSite').hidden = !p?.site;
  if (p?.site) Object.assign($('#playerSite'), { href: p.site, textContent: mgT`Скачать ${p.name}` });
  renderKeys();
  renderHosts();
}

// ---- списки сайтов: где правая кнопка разрешена всегда и где картинки не увеличиваются
const HOSTS = { unlock: ['#hosts', '#addHost'], zoom: ['#zoomHosts', '#addZoomHost'] };
function renderHosts() {
  for (const [sec, [list]] of Object.entries(HOSTS)) {
    $(list).replaceChildren(...cfg[sec].hosts.map((h) => {
      const b = document.createElement('button');
      b.className = 'key';
      b.textContent = h;
      b.ariaLabel = b.title = mgT`Убрать ${h}`;
      b.onclick = () => { cfg[sec].hosts = cfg[sec].hosts.filter((x) => x !== h); save(sec); renderHosts(); };
      return b;
    }));
  }
}
for (const [sec, [, form]] of Object.entries(HOSTS)) {
  $(form).onsubmit = (e) => {
    e.preventDefault();
    const input = $(`${form} input`);
    let h = input.value.trim().toLowerCase();
    try { h = new URL(/^[a-z]+:/.test(h) ? h : `https://${h}`).hostname; } catch { h = ''; }
    if (sec === 'zoom') h = h.replace(/^www\./, ''); // действует и на поддомены
    if (!h) return;
    if (!cfg[sec].hosts.includes(h)) cfg[sec].hosts = [...cfg[sec].hosts, h];
    input.value = '';
    save(sec);
    renderHosts();
  };
}

document.addEventListener('input', (e) => {
  const el = e.target;
  if (!el.dataset.s) return;
  const [sec, key] = el.dataset.s.split('.');
  cfg[sec][key] = el.type === 'checkbox' ? el.checked : (el.type === 'range' || 'num' in el.dataset) ? Number(el.value) : el.value;
  render();
});
document.addEventListener('change', (e) => { if (e.target.dataset.s) save(e.target.dataset.s.split('.')[0]); });

function checkRow(text, attrs, onchange) {
  const label = document.createElement('label');
  const input = Object.assign(document.createElement('input'), { type: 'checkbox', onchange });
  Object.assign(input.dataset, attrs);
  const span = document.createElement('span');
  span.textContent = text;
  label.append(span, input);
  return { label, input };
}
for (const [id, text] of Object.entries(BUTTONS)) {
  if (!MG_MAC && MAC_ONLY.includes(id)) continue;
  const { label } = checkRow(text, { b: id }, (e) => { cfg.buttons[id] = e.target.checked; save('buttons'); });
  label.className = 'row';
  $('#buttons').append(label);
}
for (const [id, text] of Object.entries(MODS)) {
  const { label, input } = checkRow(text, {}, () => {
    cfg.youtube.wheelMods = $$('#mods input').filter((i) => i.checked).map((i) => i.value);
    save('youtube');
  });
  input.value = id;
  $('#mods').append(label);
}
$('#overlay').onchange = (e) => { chrome.storage.local.set({ overlay: e.target.checked }); render(); };

// ---- сочетания клавиш
let rec = null; // действие, для которого записываем
let recTimer;

// подсказка — под тем списком сочетаний, с которым работаем
let hintFor = 'keysFaster';
const hint = (text, warn) => {
  for (const p of $$('.key-hint')) p.textContent = '';
  const p = $(`[data-keys="${hintFor}"]`)?.closest('section, .sub')?.querySelector('.key-hint');
  if (p) { p.textContent = text; p.className = `key-hint${warn ? ' warn' : ''}`; }
};

function keyLabel(combo) {
  const names = { ...(MG_MAC ? { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Meta: '⌘' } : { Meta: 'Win' }), ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    Equal: '=', Minus: '−', BracketLeft: '[', BracketRight: ']', Comma: ',', Period: '.', Slash: '/', Backslash: '\\',
    Semicolon: ';', Quote: "'", Backquote: '`', Space: mgT('Пробел'), NumpadAdd: 'Num +', NumpadSubtract: 'Num −' };
  return combo.split('+').map((p) => names[p] || p.replace(/^(Key|Digit)/, '')).join(MG_MAC ? ' ' : ' + ');
}

// Чем ещё занято сочетание: null — свободно
function conflict(combo, action) {
  for (const a of Object.keys(ACTIONS)) {
    if (a !== action && cfg.youtube[a].includes(combo)) return { block: true, text: mgT`${keyLabel(combo)} уже назначено: «${ACTIONS[a]}»` };
  }
  if (MG_MAC && /^Ctrl\+Arrow/.test(combo)) return { text: mgT`${keyLabel(combo)} в macOS обычно открывает Mission Control или переключает столы, до YouTube может не дойти` };
  if ((MG_MAC ? /^Meta\+Key[WTQNRHML]$/ : /^(Meta\+|Ctrl\+Key[WTNRHLJPFDS]$)/).test(combo)) return { text: mgT`${keyLabel(combo)} использует браузер или система, может не сработать` };
  if (PIP_KEYS.includes(action)) {
    return /^(Space|Arrow\w+|Key[KJLM]|Digit[0-3]|Numpad[0-3]|BracketLeft|BracketRight)$/.test(combo) ? { block: true, text: mgT`${keyLabel(combo)} в окне уже занято (пуск, перемотка, громкость, скорость или размер)` } : null;
  }
  if (/^(Key[KJLMFTCIO]|Digit\d|Space|Arrow\w+|Home|End|Comma|Period|Slash|Equal|Minus|Shift\+(KeyN|KeyP|Comma|Period|Slash))$/.test(combo)) {
    return { text: mgT`${keyLabel(combo)} занято в самом YouTube. Пока сочетание назначено здесь, функция YouTube работать не будет` };
  }
  return null;
}

function renderKeys() {
  for (const box of $$('[data-keys]')) {
    const action = box.dataset.keys;
    box.replaceChildren(...cfg.youtube[action].map((combo) => {
      const b = document.createElement('button');
      b.className = 'key';
      b.textContent = keyLabel(combo);
      b.ariaLabel = b.title = mgT`Убрать ${keyLabel(combo)}`;
      b.onclick = () => { cfg.youtube[action] = cfg.youtube[action].filter((c) => c !== combo); save('youtube'); hint(''); renderKeys(); };
      return b;
    }));
    const add = document.createElement('button');
    add.textContent = rec === action ? mgT('Нажмите клавиши…') : mgT('+ добавить');
    if (rec === action) add.className = 'rec';
    add.onclick = () => (rec === action ? stopRec() : startRec(action));
    box.append(add);
  }
}

function startRec(action) {
  rec = action;
  hintFor = action;
  hint(mgT('Нажмите нужное сочетание. Esc — отмена.'));
  clearTimeout(recTimer);
  recTimer = setTimeout(() => {
    if (rec) hint(mgT('Ничего не пришло. Если вы нажимали клавиши, это сочетание перехватывает система или браузер — попробуйте другое.'), true);
  }, 5000);
  renderKeys();
}
function stopRec() { rec = null; clearTimeout(recTimer); hint(''); renderKeys(); }

addEventListener('keydown', (e) => {
  if (!rec) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.code === 'Escape') { stopRec(); return; }
  const combo = mgCombo(e);
  if (!combo) return; // пока нажаты только Ctrl/⌥/⇧/⌘
  const action = rec;
  const c = conflict(combo, action);
  stopRec();
  if (c?.block) { hint(c.text, true); return; }
  if (!cfg.youtube[action].includes(combo)) cfg.youtube[action] = [...cfg.youtube[action], combo];
  save('youtube');
  renderKeys();
  hint(c ? c.text : mgT`${keyLabel(combo)} назначено: «${ACTIONS[action]}»`, !!c);
}, true);
addEventListener('blur', () => { if (rec) { stopRec(); hint(mgT('Окно потеряло фокус: сочетание, скорее всего, перехватила система. Попробуйте другое.'), true); } });

for (const el of $$('[data-mac]')) el.hidden = !MG_MAC;

// ---- ключ Claude API: сам ключ обратно в поле не показываем
function renderKey() {
  const has = !!aiKey.get();
  if (has) $('#aiState').textContent = mgT`Сохранён, оканчивается на …${aiKey.get().slice(-4)}. Хранится только в этом браузере`;
  else $('#aiState').innerHTML = mgT`Создать: ${'<a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener">platform.claude.com</a>'} (отдельный счёт, не подписка claude.ai)`;
  $('#aiDel').hidden = !has;
}
$('#aiForm').onsubmit = (e) => {
  e.preventDefault();
  const k = $('#aiKey').value.trim();
  if (!k) return;
  if (!/^sk-ant-[\w-]{20,}$/.test(k)) { $('#aiState').textContent = mgT('Не похоже на ключ Claude: он начинается с sk-ant-'); return; }
  aiKey.set(k);
  $('#aiKey').value = '';
  renderKey();
};
$('#aiDel').onclick = () => { aiKey.set(''); renderKey(); };
renderKey();

// ---- папка для yt-dlp и дубляжа: выбор и открытие через посредника (окно выбора папки macOS)
const nativeCall = (call) => chrome.runtime.sendMessage({ type: 'native-call', call });
const dirHint = (r) => { $('#dirHint').textContent = r.ok || r.error === 'отменено' ? '' : mgT`Не получилось: ${mgTm(r.error)}`; };
$('#chooseDir').onclick = async () => {
  const r = await nativeCall({ action: 'choose-dir', prompt: mgT('Папка для yt-dlp и дубляжа') });
  dirHint(r);
  if (r.ok && r.dir) { cfg.ytdlp.dir = r.dir.replace(/^\/Users\/[^/]+/, '~'); save('ytdlp'); render(); }
};
$('#openDir').onclick = async () => dirHint(await nativeCall({ action: 'open', path: cfg.ytdlp.dir || '~/Downloads' }));

// ---- язык: страницы расширения берут его из localStorage, остальные — из storage (см. i18n.js)
for (const [list] of Object.values(HOSTS)) $(list).dataset.empty = mgT('Пока нет');
$('#lang').append(new Option(mgT('Как в браузере'), ''), ...Object.entries(mgLang.LANGS).map(([k, name]) => new Option(name, k)));
$('#lang').value = localStorage.getItem('mgLang') || '';
$('#lang').onchange = async (e) => {
  const l = e.target.value;
  if (l) localStorage.setItem('mgLang', l); else localStorage.removeItem('mgLang');
  await chrome.storage.local.set({ lang: l });
  location.reload();
};

// ---- загрузка, сброс, синхронизация с панелью на YouTube
async function load() {
  const r = await chrome.storage.local.get(['overlay', ...Object.keys(MG_DEFAULTS)]);
  for (const name of Object.keys(MG_DEFAULTS)) cfg[name] = structuredClone(mgMerge(name, r[name]));
  $('#overlay').checked = r.overlay !== false;
  render();
}
$('#reset').onclick = async () => {
  if (!confirm(mgT('Вернуть все настройки расширения по умолчанию?'))) return;
  localStorage.removeItem('mgLang');
  await chrome.storage.local.remove(['lang', 'overlay', 'playerReady', ...Object.keys(MG_DEFAULTS)]);
  location.reload();
};
chrome.storage.onChanged.addListener(() => { if (!rec && !document.hasFocus()) load(); });
$('#ver').textContent = mgT`Версия ${chrome.runtime.getManifest().version}`;
load();
