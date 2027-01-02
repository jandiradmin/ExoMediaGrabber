// Все серии плеера Playerjs (некоторые онлайн-стриминговые сервисы). Адрес серии плеер держит у себя и ставит в видео,
// только когда её выбрали. Поэтому штатной командой api('file', 'id:…') по очереди выбираем каждую серию, читаем адрес
// у самого видео и возвращаем ту, что была. Всё происходит за доли секунды, сами серии не загружаются.
// Функция уходит в страницу через executeScript (world: MAIN), поэтому без внешних ссылок.
// go = false — только узнать, есть ли список. Ответ: null или { rows: [{ url, title }], blob }
var mgEpisodes = (go) => {
  const list = [];
  try { for (const p of Object.values(window.pljssglobal || {})) if (typeof p?.api === 'function') list.push(p); } catch { /* noop */ }
  if (!list.length && typeof window.Playerjs === 'function') {
    for (const k of ['player', 'playerjs', 'pjs']) { try { if (typeof window[k]?.api === 'function') list.push(window[k]); } catch { /* noop */ } }
  }
  const get = (p, c, v) => { try { return v === undefined ? p.api(c) : p.api(c, v); } catch { return undefined; } };
  const p = list.find((x) => get(x, 'playlist_id') && Number(get(x, 'playlist_length')) > 1);
  if (!p) return null;
  // Серии перебираем по номерам в id: s1e3 → сезон 1, серия 3; x-0-5; ep12
  const id0 = String(get(p, 'playlist_id'));
  const m = /^(.*?)(\d+)(\D+)(\d+)(\D*)$/.exec(id0) || /^(\D*)()()(\d+)(\D*)$/.exec(id0);
  if (!m) return null;
  if (!go) return { rows: [] };

  const videos = () => [document, window.documentPictureInPicture?.window?.document].filter(Boolean).flatMap((d) => [...d.querySelectorAll('video')]);
  const src = (v) => v.src || v.querySelector('source')?.src || '';
  const t0 = Number(get(p, 'time')) || 0;
  const playing = videos().some((v) => !v.paused && !v.ended && src(v) && v.readyState > 1);
  // Поток (HLS через blob): адресов у видео нет, а смена серии только оборвёт просмотр
  if (videos().length && videos().every((v) => !/^https?:/.test(src(v)))) return { rows: [], blob: true };

  const seen = new Map(); // видео → [[заголовок, адрес]]
  const pad = (n, like) => String(n).padStart(/^0\d/.test(like) ? like.length : 1, '0');
  const pick = (id) => {
    if (get(p, 'file', `id:${id}`) === false || String(get(p, 'playlist_id')) !== id) return false;
    const title = String(get(p, 'title') || get(p, 'playlist_title') || id).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    for (const v of videos()) { if (!seen.has(v)) seen.set(v, []); seen.get(v).push([title, src(v)]); }
    return true;
  };
  // Сайт на каждую смену серии шлёт «просмотрено». Это не просмотр, поэтому на время перебора (он синхронный,
  // другой код страницы в это время не работает) запросы не отправляем.
  const X = XMLHttpRequest.prototype;
  const own = { send: X.send, fetch: window.fetch, beacon: Navigator.prototype.sendBeacon };
  X.send = () => {};
  window.fetch = () => new Promise(() => {});
  Navigator.prototype.sendBeacon = () => true;
  let total = 0;
  const until = performance.now() + 4000;
  try {
    const seasons = m[2] ? Math.max(Number(m[2]), get(p, 'playlist_folders')?.length || 0) + 3 : 0;
    let longest = Number(m[4]);
    for (let s = 0; s <= seasons; s++) {
      for (let e = 0, miss = 0; (miss < 5 || e <= longest + 3) && total < 2000 && performance.now() < until; e++) {
        if (pick(m[1] + (m[2] ? pad(s, m[2]) : '') + m[3] + pad(e, m[4]) + m[5])) { total++; miss = 0; longest = Math.max(longest, e); } else miss++;
      }
    }
  } finally {
    X.send = own.send;
    window.fetch = own.fetch;
    Navigator.prototype.sendBeacon = own.beacon;
  }

  // Возвращаем серию, место и паузу
  get(p, 'file', `id:${id0}`);
  let n = 0;
  const back = setInterval(() => {
    const v = videos().find((x) => src(x) && x.readyState > 1);
    if (!v && ++n < 50) return;
    clearInterval(back);
    if (!v) return;
    if (t0 > 3 && Math.abs(v.currentTime - t0) > 3) get(p, 'seek', t0);
    if (playing) return;
    // видео в окне «картинка в картинке» ставит на паузу pip-hook.js, остальные — сам плеер
    if (v.hasAttribute('data-mg-in-pip')) document.dispatchEvent(new CustomEvent('mg-pjs', { detail: '{"pause":true}' }));
    else get(p, 'pause');
  }, 100);

  // Серии — у того видео, где адрес менялся (на странице могут быть и другие, например реклама)
  const rows = [], had = new Set();
  let blob = false;
  for (const all of seen.values()) {
    if (new Set(all.map((x) => x[1])).size < 2) continue;
    for (const [title, url] of all) {
      if (!/^https?:/.test(url)) { blob = true; continue; }
      if (!had.has(url)) { had.add(url); rows.push({ url, title }); }
    }
  }
  return { rows, blob: blob && !rows.length };
};
