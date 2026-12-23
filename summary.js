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

// Разметка ответа: заголовки, списки, **жирный** и [мм:сс]. Только через textContent — HTML из ответа не попадёт на страницу
function inline(el, text) {
  for (const part of text.split(/(\*\*[^*]+\*\*|\[\d{1,2}(?::\d{2}){1,2}\])/)) {
    if (!part) continue;
    if (part.startsWith('**') && part.length > 4) el.append(Object.assign(document.createElement('b'), { textContent: part.slice(2, -2) }));
    else if (/^\[\d/.test(part)) el.append(stamp(part.slice(1, -1).split(':').reduce((a, n) => a * 60 + Number(n), 0), part));
    else el.append(part);
  }
}
function renderSummary(text) {
  const out = [];
  let ul = null;
  for (const line of text.split('\n')) {
    const li = line.match(/^\s*[-*•]\s+(.+)/), h = line.match(/^#+\s+(.+)/);
    if (li) {
      if (!ul) out.push(ul = document.createElement('ul'));
      inline(ul.appendChild(document.createElement('li')), li[1]);
      continue;
    }
    if (!line.trim()) continue;
    ul = null;
    const el = document.createElement(h ? 'h3' : 'p');
    inline(el, h ? h[1] : line);
    out.push(el);
  }
  $('#sum').replaceChildren(...out);
}

const plain = () => paras.map((p) => `[${time(p.t)}] ${p.text}`).join('\n\n');

function showText(cues, info) {
  paras = toParas(cues);
  auto = !!info.auto;
  if (!paras.length) return false;
  $('#text').replaceChildren(...paras.map((p) => {
    const el = document.createElement('p');
    el.append(stamp(p.t), Object.assign(document.createElement('span'), { textContent: p.text }));
    return el;
  }));
  const words = paras.reduce((n, p) => n + p.text.split(' ').length, 0);
  note($('#textNote'), [auto ? 'Автоматические субтитры, возможны ошибки' : 'Субтитры из видео', info.lang && `язык: ${info.lang}`,
    `слов: ${words.toLocaleString('ru')}`, info.partial && 'загружена только часть, которую успел получить плеер'].filter(Boolean).join(' · '), info.partial);
  $('#copyText').hidden = $('#save').hidden = false;
  $('#run').disabled = false;
  return true;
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
    note($('#sumNote'), 'Для вывода нужен ключ Claude API. Добавьте его в настройках (раздел «Текст и вывод») и нажмите «Сделать вывод». ');
    const b = Object.assign(document.createElement('button'), { textContent: 'Открыть настройки', onclick: () => chrome.runtime.openOptionsPage() });
    $('#sumNote').append(b);
    return;
  }
  const { ai } = await chrome.storage.local.get('ai');
  const { model } = mgMerge('ai', ai);
  $('#run').disabled = true;
  $('#copySum').hidden = true;
  $('#sum').replaceChildren();
  note($('#sumNote'), `${AI_MODELS[model]?.name || 'Claude'} читает текст…`);
  try {
    const r = await aiSummary({ title: job.title, auto, transcript: plain(), model }, (t) => { note($('#sumNote'), 'Пишет…'); renderSummary(t); });
    summary = r.text;
    const cost = `Стоимость ≈ $${r.cost < 0.01 ? r.cost.toFixed(4) : r.cost.toFixed(2)}`;
    note($('#sumNote'), r.cut ? `Ответ обрезан по длине. ${cost}` : cost, r.cut);
    $('#copySum').hidden = false;
    // после перезагрузки страницы показываем готовое, а не платим второй раз
    sessionStorage.setItem(`sum_${id}`, JSON.stringify({ summary, cost }));
  } catch (e) {
    note($('#sumNote'), e.message, true);
  }
  $('#run').textContent = 'Сделать заново';
  $('#run').disabled = false;
}

const copy = async (b, text) => {
  await navigator.clipboard.writeText(text);
  b.textContent = 'Скопировано';
  setTimeout(() => { b.textContent = 'Копировать'; }, 1500);
};
$('#run').onclick = run;
$('#copySum').onclick = (e) => copy(e.target, summary);
$('#copyText').onclick = (e) => copy(e.target, plain());
$('#save').onclick = () => {
  const md = [`# ${job.title}`, job.url, summary, '## Текст', plain()].filter(Boolean).join('\n\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
  a.download = `${job.title.replace(/[\\/:*?"<>|~\x00-\x1f]/g, '_').slice(0, 100).trim() || 'video'}.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
};

(async () => {
  const k = `sum_${id}`;
  job = (await chrome.storage.session.get(k))[k];
  if (!job) { note($('#textNote'), 'Данные этой страницы уже удалены. Нажмите кнопку «Текст и вывод» на видео ещё раз', true); return; }
  $('#title').textContent = job.title;
  document.title = `${job.title} — текст и вывод`;
  $('#meta').textContent = job.url;

  let ok = job.cues?.length && !job.partial && showText(job.cues, job);
  if (!ok) {
    const r = MG_MAC ? await fromYtdlp() : { ok: false, error: 'В плеере субтитров нет. Поиск через yt-dlp пока работает только на Mac' };
    ok = r.ok && showText(r.cues, r);
    if (ok) await chrome.storage.session.set({ [k]: { ...job, cues: r.cues, lang: r.lang, auto: r.auto, partial: false } }).catch(() => {});
    else if (job.cues?.length) ok = showText(job.cues, job);
    if (!ok) note($('#textNote'), r.error || 'В субтитрах нет текста', true);
  }
  if (!ok) { note($('#sumNote'), 'Без субтитров вывод сделать не из чего'); return; }
  let saved = null; try { saved = JSON.parse(sessionStorage.getItem(k)); } catch {}
  if (saved) {
    summary = saved.summary;
    renderSummary(summary);
    note($('#sumNote'), saved.cost);
    $('#copySum').hidden = false;
    $('#run').textContent = 'Сделать заново';
  } else run();
})();
