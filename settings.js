// Настройки по умолчанию, общие для всех частей расширения.
// var, а не const: на YouTube файл попадает в один мир дважды (youtube.js и overlay.js).
var MG_DEFAULTS = {
  youtube: {
    grid: true, cols: 10, minw: 220, noShorts: true, noGames: true, sideButtons: true, // sideButtons: пункты «⋮» кнопками у роликов справа
    quality: 'highres', keepVolume: true, keepSpeed: true,
    volume: true, volStep: 10,
    speed: true, speedStep: 0.1, wheelMods: ['Ctrl', 'Alt'],
    keysFaster: ['Ctrl+ArrowUp', 'Alt+ArrowUp'], keysSlower: ['Ctrl+ArrowDown', 'Alt+ArrowDown'], keysReset: [],
    keysBigger: ['Equal', 'Shift+Equal', 'NumpadAdd'], keysSmaller: ['Minus', 'NumpadSubtract'], // размер окна «картинка в картинке»
  },
  buttons: { iina: true, dl: true, dla: true, dlv: true, ytdlp: true, dub: true, sum: true, pip: true, copy: true, name: true, q: true },
  player: { app: 'auto' }, // auto | iina | potplayer
  dub: { voice: 'silero:xenia', whisper: 'medium', original: 25 },
  ai: { model: 'claude-opus-5-6', lang: '' }, // вывод по субтитрам: модель (список — в ai.js) и язык ('' — как у интерфейса)
  pip: { replace: true, auto: true, scroll: true, keepAwake: true, sizeWheel: 'Shift' }, // sizeWheel: с какой клавишей колесо меняет размер окна ('' — никогда)
  ytdlp: { dir: '' }, // папка для yt-dlp и дубляжа ('' — «Загрузки»)
  downloads: { parallel: 3, delay: 0 }, // очередь на странице результатов: файлов одновременно, пауза между ними (с) // окно расширения вместо картинки в картинке сайтов и браузера
  // Увеличение картинок при наведении: key — только с этой клавишей ('' — сразу), hosts — сайты, где выключено.
  // На YouTube превью при наведении и так проигрывается
  zoom: { on: true, delay: 300, key: '', hosts: ['youtube.com'] },
  // Правая кнопка и копирование: hosts — сайты, где правая кнопка разрешена всегда
  unlock: { hosts: [], cleanCopy: true, plainCopy: false, overlays: true },
};
var MG_MAC = /Mac/i.test(navigator.platform);
// Программа для кнопки ▶: на Mac — IINA, на Windows — PotPlayer. null — в этой системе открывать нечем.
var mgPlayer = (app) => {
  const id = app && app !== 'auto' ? app : MG_MAC ? 'iina' : /Win/i.test(navigator.platform) ? 'potplayer' : '';
  // Название IINA по ссылке не принимает, поэтому с ним отправляем плейлист из одной записи прямо в адресе (hex:// — протокол mpv)
  if (id === 'iina') return { name: 'IINA', href: (url, title) => {
    const list = title && /^https?:/.test(url) && `#EXTM3U\n#EXTINF:-1,${title}\n${url}\n`;
    const hex = list && [...new TextEncoder().encode(list)].map((b) => b.toString(16).padStart(2, '0')).join('');
    return `iina://weblink?url=${encodeURIComponent(hex ? `hex://${hex}` : url)}`;
  } };
  // Без «//» после схемы: иначе Chromium разбирает https как имя узла и теряет двоеточие
  if (id === 'potplayer') return { name: 'PotPlayer', site: 'https://potplayer.tv/', href: (url) => `potplayer:${url}` };
  return null;
};
var mgMerge = (name, saved) => ({ ...MG_DEFAULTS[name], ...saved });
