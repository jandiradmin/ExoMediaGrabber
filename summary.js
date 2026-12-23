'use strict';
// Страница «Текст и вывод»: субтитры видео одним текстом и вывод по ним.
// Субтитры — из самого плеера (overlay.js), а если там их нет или они неполные — через yt-dlp (native/ytdlp_host.py).
const $ = (s) => document.querySelector(s);
const id = new URLSearchParams(location.search).get('id');
let job = null;   // { url, title, duration, cues, lang, partial }
let paras = [];   // [{ t, text }]
let auto = false;
let summary = '';

const time = (s) => {
  s = Math.floor(s);
  const p = (n) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}` : `${Math.floor(s / 60)}:${p(s % 60)}`;
};
const note = (el, text, err) => { el.textContent = text; el.classList.toggle('err', !!err); };

// Реплики [секунда, текст] → абзацы. В автоматических субтитрах YouTube каждая реплика повторяет
// строку предыдущей, поэтому строку, которая только что была, пропускаем.
function toParas(cues) {
  const box = document.createElement('textarea'); // раскрывает &amp; и т. п., разметку не исполняет
  const out = [];
  let last = '', lastT = 0;
  for (const [t, raw] of cues) {
    for (const l of String(raw).split('\n')) {
      box.innerHTML = l.replace(/<[^>]*>/g, '').replace(/\{\\[^}]*\}/g, '');
      const line = box.value.replace(/\s+/g, ' ').trim();
      if (!line || line === last) continue;
      const p = out.at(-1);
      const full = p && (t - p.t > 60 || (t - p.t > 25 && /[.!?…]["»”]?$/.test(p.text)));
      if (!p || full || t - lastT > 8) out.push({ t, text: line }); else p.text += ` ${line}`;
      last = line; lastT = t;
    }
  }
  return out;
}

// Ссылка на момент ролика — только для YouTube, у других сайтов общего способа нет
function momentUrl(t) {
  let u; try { u = new URL(job.url); } catch { return null; }
  if (!/(^|\.)youtube(-nocookie)?\.com$/.test(u.hostname)) return null;
  const v = u.searchParams.get('v') || u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]+)/)?.[1];
  return v ? `https://www.youtube.com/watch?v=${v}&t=${Math.floor(t)}s` : null;
}
function stamp(t, text = time(t)) {
  const href = momentUrl(t);
  const el = document.createElement(href ? 'a' : 'span');
  if (href) Object.assign(el, { href, target: '_blank', rel: 'noopener' });
  el.className = 'ts';
  el.textContent = text;
  return el;
}

const make = (tag, props, ...kids) => { const el = Object.assign(document.createElement(tag), props); el.append(...kids); return el; };
const copy = async (b, text) => {
  const label = b.dataset.label ||= b.textContent;
  try { await navigator.clipboard.writeText(text); b.textContent = mgT('Скопировано'); } catch { b.textContent = mgT('Не вышло'); }
  clearTimeout(b.timer);
  b.timer = setTimeout(() => { b.textContent = label; }, 1500);
};

// Раздел с заголовком, временем и кнопкой копирования. fold — свёрнут, раскрывается щелчком по заголовку
function section({ t, title, body, text, fold, open }) {
  const btn = make('button', { textContent: mgT('Копировать'), ariaLabel: mgT`Копировать: ${title}`, onclick: (e) => { e.preventDefault(); copy(btn, text); } });
  const bar = make(fold ? 'summary' : 'div', { className: 'bar' }, ...(t == null ? [] : [stamp(t)]), make('b', { textContent: title }), btn);
  return make(fold ? 'details' : 'div', { className: 'sec', ...(fold && { open: !!open }) }, bar, make('div', { className: 'body' }, ...body));
}

// Разметка ответа: абзацы, списки, **жирный** и [мм:сс]. Только через textContent — HTML из ответа не попадёт на страницу
const secs = (s) => s.split(':').reduce((a, n) => a * 60 + Number(n), 0);
function inline(el, text) {
  for (const part of text.split(/(\*\*[^*]+\*\*|\[\d{1,2}(?::\d{2}){1,2}\])/)) {
    if (!part) continue;
    if (part.startsWith('**') && part.length > 4) el.append(make('b', { textContent: part.slice(2, -2) }));
    else if (/^\[\d/.test(part)) el.append(stamp(secs(part.slice(1, -1)), part));
    else el.append(part);
  }
  return el;
}
function blocks(lines) {
  const out = [];
  let ul = null;
  for (const line of lines) {
    const li = line.match(/^\s*[-*•]\s+(.+)/);
    if (li) {
      if (!ul) out.push(ul = make('ul'));
      ul.append(inline(make('li'), li[1]));
    } else if (line.trim()) { ul = null; out.push(inline(make('p'), line)); }
  }
  return out;
}
// Ответ → разделы [{ t, title, lines }]. t есть у разделов с отметкой времени в заголовке
function parseSummary(text) {
  const list = [];
  for (const line of text.split('\n')) {
    const h = line.match(/^#+\s+(?:\[(\d{1,2}(?::\d{2}){1,2})\]\s*)?(.*)/);
    if (h) list.push({ t: h[1] ? secs(h[1]) : null, title: h[2].replace(/\*\*/g, '').trim(), lines: [] });
    else if (list.length) list.at(-1).lines.push(line);
    else if (line.trim()) list.push({ t: null, title: mgT('Коротко'), lines: [line] });
  }
  return list;
}
function renderSummary(text) {
  const box = $('#sum');
  const wasOpen = [...box.children].map((el) => el.open); // пока ответ печатается, раскрытое остаётся раскрытым
  const list = parseSummary(text);
  box.replaceChildren(...list.map((s, i) => {
    const body = s.lines.join('\n').replace(/\*\*/g, '').trim(); // для буфера обмена — без разметки
    return section({ ...s, body: blocks(s.lines), fold: s.t != null, open: wasOpen[i], text: `${s.t != null ? `[${time(s.t)}] ` : ''}${s.title}\n\n${body}` });
  }));
  return list;
}

const lineOf = (p) => `[${time(p.t)}] ${p.text}`;
const plain = () => paras.map(lineOf).join('\n\n');

// Исходный текст по разделам: заголовки из вывода, без него — главы видео, а если нет и их — отрезки по 5 минут
let chapters = [];
function renderText(heads) {
  let marks = heads?.length ? heads : chapters;
  if (!marks.length) marks = paras.filter((p, i) => !i || Math.floor(p.t / 300) > Math.floor(paras[i - 1].t / 300)).map((p) => ({ t: p.t, title: `${p.text.split(' ').slice(0, 9).join(' ')}…` }));
  marks = [...marks].sort((a, b) => a.t - b.t);
  const groups = marks.map((m) => ({ ...m, list: [] }));
  for (const p of paras) (groups.findLast((g) => g.t <= p.t + 1) || groups[0]).list.push(p); // отметка в выводе округлена до секунды
  $('#text').replaceChildren(...groups.filter((g) => g.list.length).map((g) => section({
    t: g.t, title: g.title, fold: true, text: `[${time(g.t)}] ${g.title}\n\n${g.list.map(lineOf).join('\n\n')}`,
    body: g.list.map((p) => make('p', {}, stamp(p.t), ' ', p.text)),
  })));
}

function showText(cues, info) {
  paras = toParas(cues);
  auto = !!info.auto;
  chapters = (info.chapters || []).map(([t, title]) => ({ t, title: title || time(t) }));
  if (!paras.length) return false;
  renderText();
  const words = paras.reduce((n, p) => n + p.text.split(' ').length, 0);
  note($('#textNote'), [auto ? mgT('Автоматические субтитры, возможны ошибки') : mgT('Субтитры из видео'), info.lang && mgT`язык: ${info.lang}`,
    mgT`слов: ${words.toLocaleString(mgLang.code)}`, info.partial && mgT('загружена только часть, которую успел получить плеер')].filter(Boolean).join(' · '), info.partial);
  $('#copyText').hidden = $('#save').hidden = $('#openText').hidden = false;
  $('#run').disabled = false;
  return true;
}
function showSummary(text) {
  summary = text;
  const heads = renderSummary(text).filter((s) => s.t != null);
  if (heads.length) renderText(heads);
  $('#copySum').hidden = false;
  $('#openSum').hidden = !heads.length;
}

function fromYtdlp() {
  return new Promise((resolve) => {
    const cues = [];
    runYtdlp({ url: job.url, title: job.title, action: 'subs' }, (m) => {
      if (m.type === 'status') note($('#textNote'), m.text);
      else if (m.type === 'cues') cues.push(...m.cues);
      else if (m.type === 'done') resolve({ ...m, cues });
    });
  });
}

async function run() {
  if (!aiKey.get()) {
    note($('#sumNote'), mgT('Для вывода нужен ключ Claude API. Добавьте его в настройках (раздел «Текст и вывод») и нажмите «Сделать вывод». '));
    const b = Object.assign(document.createElement('button'), { textContent: mgT('Открыть настройки'), onclick: () => chrome.runtime.openOptionsPage() });
    $('#sumNote').append(b);
    return;
  }
  const { ai } = await chrome.storage.local.get('ai');
  const { model, lang } = mgMerge('ai', ai);
  $('#run').disabled = true;
  $('#copySum').hidden = $('#openSum').hidden = true;
  $('#sum').replaceChildren();
  note($('#sumNote'), mgT`${AI_MODELS[model]?.name || 'Claude'} читает текст…`);
  try {
    const r = await aiSummary({ title: job.title, auto, transcript: plain(), model, lang }, (t) => { note($('#sumNote'), mgT('Пишет…')); renderSummary(t); });
    showSummary(r.text);
    const cost = mgT`Стоимость ≈ $${r.cost < 0.01 ? r.cost.toFixed(4) : r.cost.toFixed(2)}`;
    note($('#sumNote'), r.cut ? mgT`Ответ обрезан по длине. ${cost}` : cost, r.cut);
    // после перезагрузки страницы показываем готовое, а не платим второй раз
    sessionStorage.setItem(`sum_${id}`, JSON.stringify({ summary, cost }));
  } catch (e) {
    note($('#sumNote'), e.message, true);
  }
  $('#run').textContent = mgT('Сделать заново');
  $('#run').disabled = false;
}

$('#run').onclick = run;
$('#copySum').onclick = (e) => copy(e.target, summary.replace(/\*\*|^#+\s+/gm, ''));
for (const [b, box] of [['#openSum', '#sum'], ['#openText', '#text']]) {
  const all = () => [...$(box).querySelectorAll('details')];
  const label = () => { $(b).textContent = all().length && all().every((d) => d.open) ? mgT('Свернуть всё') : mgT('Развернуть всё'); };
  $(b).onclick = () => { const open = !all().every((d) => d.open); for (const d of all()) d.open = open; };
  $(box).addEventListener('toggle', label, true);
}
$('#copyText').onclick = (e) => copy(e.target, plain());
$('#save').onclick = () => {
  const md = [`# ${job.title}`, job.url, summary, `## ${mgT('Исходный текст')}`, plain()].filter(Boolean).join('\n\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
  a.download = `${job.title.replace(/[\\/:*?"<>|~\x00-\x1f]/g, '_').slice(0, 100).trim() || 'video'}.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
};

(async () => {
  const k = `sum_${id}`;
  job = (await chrome.storage.session.get(k))[k];
  if (!job) { note($('#textNote'), mgT('Данные этой страницы уже удалены. Нажмите кнопку «Текст и вывод» на видео ещё раз'), true); return; }
  $('#title').textContent = job.title;
  document.title = mgT`${job.title} — текст и вывод`;
  $('#meta').textContent = job.url;

  let ok = job.cues?.length && !job.partial && showText(job.cues, job);
  if (!ok) {
    const r = MG_MAC ? await fromYtdlp() : { ok: false, error: mgT('В плеере субтитров нет. Поиск через yt-dlp пока работает только на Mac') };
    ok = r.ok && showText(r.cues, r);
    if (ok) await chrome.storage.session.set({ [k]: { ...job, cues: r.cues, lang: r.lang, auto: r.auto, chapters: r.chapters, partial: false } }).catch(() => {});
    else if (job.cues?.length) ok = showText(job.cues, job);
    if (!ok) note($('#textNote'), r.error || mgT('В субтитрах нет текста'), true);
  }
  if (!ok) { note($('#sumNote'), mgT('Без субтитров вывод сделать не из чего')); return; }
  let saved = null; try { saved = JSON.parse(sessionStorage.getItem(k)); } catch {}
  if (saved) {
    showSummary(saved.summary);
    note($('#sumNote'), saved.cost);
    $('#run').textContent = mgT('Сделать заново');
  } else run();
})();
