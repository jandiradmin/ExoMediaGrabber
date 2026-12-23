// Запуск yt-dlp через посредника (native/ytdlp_host.py). Общий для background.js и grabber.js.
// onMsg получает {type:'status', text} | {type:'progress', percent, speed, eta} | {type:'done', ok, file?, dir?, error?}
const YTDLP_HOST = 'com.mediagrabber.ytdlp';

// action: 'dub' — после скачивания озвучить по-русски через SoniTranslate (native/dub.py)
function runYtdlp({ url, title, action, src, file }, onMsg) {
  let finished = false;
  const done = (m) => { if (!finished) { finished = true; onMsg({ type: 'done', ...m, ...(m.error && { error: mgTm(m.error) }) }); } };
  let port;
  try {
    port = chrome.runtime.connectNative(YTDLP_HOST);
  } catch (e) {
    done({ ok: false, error: e.message });
    return;
  }
  port.onMessage.addListener((m) => {
    if (m?.type === 'done') { done(m); port.disconnect(); } else if (!finished) onMsg(m.text ? { ...m, text: mgTm(m.text) } : m);
  });
  port.onDisconnect.addListener(() => {
    const err = chrome.runtime.lastError?.message || '';
    done({
      ok: false,
      error: /not found|forbidden|not allowed/i.test(err)
        ? mgT('Посредник yt-dlp не установлен. В Терминале: bash <папка расширения>/native/install.sh, затем перезапустите браузер')
        : err || mgT('посредник yt-dlp неожиданно закрылся'),
    });
  });
  chrome.storage.local.get(['dub', 'ytdlp']).then((r) => {
    if (!finished) port.postMessage({ url, title, action, src, file, dub: mgMerge('dub', r.dub), dir: mgMerge('ytdlp', r.ytdlp).dir });
  }).catch((e) => done({ ok: false, error: e.message }));
}

// Короткое поручение посреднику: {action: 'reveal'|'open', path} или {action: 'choose-dir'} → {ok, dir?, error?}
function nativeCall(msg) {
  return new Promise((resolve) => {
    let port;
    try { port = chrome.runtime.connectNative(YTDLP_HOST); } catch (e) { resolve({ ok: false, error: e.message }); return; }
    port.onMessage.addListener((m) => { if (m?.type === 'done') { resolve(m); port.disconnect(); } });
    port.onDisconnect.addListener(() => resolve({ ok: false, error: chrome.runtime.lastError?.message || mgT('посредник закрылся') }));
    port.postMessage(msg);
  });
}

function ytdlpText(m, action) {
  if (m.type === 'status') return m.text;
  if (m.type === 'progress') return `yt-dlp: ${m.percent}${m.speed ? ` · ${m.speed}` : ''}${m.eta ? mgT` · осталось ${m.eta}` : ''}`;
  if (m.ok) {
    const home = /^\/Users\/[^/]+/;
    return mgT`Готово: ${(m.file || m.dir || '').replace(home, '~')}`;
  }
  return mgT`${action === 'dub' ? mgT('Дубляж') : 'yt-dlp'}: ошибка — ${m.error}`;
}
