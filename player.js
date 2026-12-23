// Вопрос перед первым открытием PotPlayer: установлен ли он. Узнать это сам браузер не даёт,
// а без плеера ссылка potplayer: молча ничего не делает. Общий для overlay.js и grabber.js.
// Возвращает true, если плеер можно открывать.
var mgPlayerReady = async (player, parent = document.documentElement) => {
  if (!player.site) return true;
  const { playerReady } = await chrome.storage.local.get('playerReady');
  if (playerReady === player.name) return true;

  document.querySelector('[data-mg-ask]')?.remove();
  const host = document.createElement('div');
  host.dataset.mgAsk = '';
  host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;inset:0;';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
    <style>
      .back { position:fixed; inset:0; display:grid; place-items:center; padding:16px; background:rgba(0,0,0,.45); }
      .box { box-sizing:border-box; max-width:400px; padding:20px 22px; border-radius:14px; background:#1b1b22; color:#fff;
        font:400 14px/1.5 system-ui,sans-serif; box-shadow:0 10px 40px rgba(0,0,0,.5); }
      h2 { margin:0 0 8px; font-size:17px; } p { margin:0 0 16px; color:#c9c9d4; }
      .acts { display:flex; flex-wrap:wrap; gap:8px; }
      button { font:600 13px system-ui,sans-serif; padding:9px 14px; border-radius:8px; border:1px solid #444452; background:#2a2a34; color:#fff; cursor:pointer; }
      button.main { background:#5b5bd6; border-color:#5b5bd6; }
      button:focus-visible { outline:2px solid #fff; outline-offset:2px; }
    </style>
    <div class="back"><div class="box" role="dialog" aria-modal="true" aria-labelledby="h">
      <h2 id="h">${mgT`Нужен ${player.name}`}</h2>
      <p>${mgT`Кнопка ▶ открывает видео в программе ${player.name}. Если её ещё нет, скачайте с ${new URL(player.site).hostname}, установите и нажмите ▶ снова.`}</p>
      <div class="acts"><button class="main" data-r="get">${mgT`Скачать ${player.name}`}</button><button data-r="ok">Уже установлен, открыть</button><button data-r="no">Отмена</button></div>
    </div></div>`;
  mgTr(root, true);
  parent.append(host);
  root.querySelector('.main').focus();

  const answer = await new Promise((resolve) => {
    // Нажатия не отдаём сайту: иначе YouTube поставит ролик на паузу или перемотает
    for (const t of ['click', 'dblclick', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'keydown', 'keyup']) {
      host.addEventListener(t, (e) => {
        e.stopPropagation();
        if (t === 'keydown' && e.code === 'Escape') resolve('no');
      });
    }
    root.addEventListener('click', (e) => {
      const r = e.target.closest('button')?.dataset.r || (e.target.className === 'back' ? 'no' : '');
      if (r) resolve(r);
    });
  });
  host.remove();
  if (answer === 'get') window.open(player.site, '_blank', 'noopener');
  if (answer !== 'ok') return false;
  await chrome.storage.local.set({ playerReady: player.name });
  return true;
};
