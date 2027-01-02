// Название для плеера: по нему IINA и её расширения ищут титры. Общий для overlay.js и grabber.js.
// Сначала название из адреса файла (Show-2026-Dub/s01e01_1080.mp4 → Show S01E01), затем оригинальное
// название со страницы, затем местное без «смотреть онлайн» и т. п.
var mgTitle = (() => {
  const EP = /(?:^|[^a-z0-9])s(\d{1,2})[ ._-]*e(\d{1,4})(?!\d)|(?:^|[^a-z0-9])(\d{1,2})x(\d{2,3})(?!\d)/i;
  // С этого слова в имени файла начинаются сведения о релизе, а не название
  const STOP = /^((19|20)\d\d|\d{3,4}[pi]|4k|uhd|hdr\d*|jap|jpn|rus|ukr|eng|usa|kor|chn|fra|ger|ita|spa|tur|dub.*|sub(s|bed)?|multi|web.*|hd(tv|rip)?|b[dr]rip|bluray|dvd.*|[xh]\.?26[45]|hevc|avc|av1|aac|ac3|s\d{1,2}|season|lostfilm|newstudio|alexfilm|coldfilm|baibako|jaskier|hdrezka|amedia|kubik.*|anilib.*|anidub|nf\d*|amzn|dsnp)$/i;
  const words = (s) => s.split(/[\s._\-+()[\]]+/).filter(Boolean);
  const clean = (s) => {
    const w = words(s), n = w.findIndex((x, i) => i && STOP.test(x));
    const t = (n < 0 ? w : w.slice(0, n)).join(' ');
    // Случайный код вместо названия: длинное слово из букв и цифр
    return /\p{L}{2}/u.test(t) && !/^(video|index|master|playlist|media|movie|film|files?|stream|hls|dash|season|s\d+)\b/i.test(t) && !w.some((x) => x.length > 24 || (x.length > 9 && /\d/.test(x) && /\p{L}/u.test(x))) ? t : '';
  };
  const local = (s) => s.replace(/^\(\d+\)\s*/, '').split(/\s+[|•—–]\s+/)[0]
    .replace(/[\s,.:(\-–—]*(смотреть|дивитис[ья]|watch online|скачать|завантажити|онлайн|\d+([-–]\d+)?\s*сезон|сезон|(?<=[(,]\s*)(19|20)\d\d).*$/iu, '').trim();

  const fromUrl = (url) => {
    let seg;
    try { seg = new URL(url).pathname.split('/').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } }); } catch { return {}; }
    const file = (seg.pop() || '').replace(/\.[a-z0-9]{2,5}$/i, '');
    const m = EP.exec(file) || EP.exec(seg.at(-1) || '');
    if (!m) return {};
    const ep = `S${(m[1] || m[3]).padStart(2, '0')}E${(m[2] || m[4]).padStart(2, '0')}`;
    const own = EP.exec(file);
    return { ep, name: (own?.index > 1 && clean(file.slice(0, own.index))) || [...seg].reverse().slice(0, 2).map(clean).find(Boolean) || '' };
  };

  // Названия со страницы: работает и внутри executeScript, поэтому без внешних ссылок
  const page = () => {
    const orig = document.querySelector('[itemprop="alternativeHeadline"],[itemprop="alternateName"],.origin-name,.original-name,.original-title');
    const name = document.querySelector('h1[itemprop="name"],h1 [itemprop="name"]') || (document.querySelectorAll('h1').length === 1 ? document.querySelector('h1') : null);
    const text = (e) => (e?.content || e?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 150);
    return { orig: text(orig), name: text(name), title: document.title };
  };

  const make = (url, p = {}) => {
    const u = fromUrl(url);
    const n = /^s(\d{1,2})e(\d{1,4})$/i.exec(p.ep || ''); // номер серии из плеера, если в адресе его нет
    if (!u.ep && n) u.ep = `S${n[1].padStart(2, '0')}E${n[2].padStart(2, '0')}`;
    const base = u.name || local(p.orig || '') || local(p.name || '') || local(p.title || '');
    return [base, u.ep].filter(Boolean).join(' ').replace(/[\r\n]+/g, ' ').slice(0, 150);
  };
  return { make, page };
})();
