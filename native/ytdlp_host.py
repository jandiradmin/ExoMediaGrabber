"""Посредник (native messaging host) между расширением ExoMediaGrabber и yt-dlp.

Расширение открывает соединение, присылает {"url", "title"} и получает
сообщения {"type": "progress"|"status"|"done", ...}. Файл сохраняется в
~/Downloads/<title>/. Если сайт требует входа, повторяем с cookies браузера,
из которого нас запустили (определяется по родительскому процессу).
С {"action": "dub"} скачанное видео передаётся в dub.py, и в папке остаётся
только файл с русским дубляжом.
"""
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import time

EXTRA_PATH = ['/opt/homebrew/bin', '/usr/local/bin', os.path.expanduser('~/.local/bin')]
os.environ['PATH'] = os.pathsep.join(EXTRA_PATH + [os.environ.get('PATH', '/usr/bin:/bin')])

NEEDS_LOGIN = re.compile(r'login|log in|sign in|cookies|private|rate.?limit|authentication|not available|confirm you', re.I)
BROWSERS = [('vivaldi', 'vivaldi'), ('brave', 'brave'), ('edge', 'edge'), ('opera', 'opera'),
            ('chromium', 'chromium'), ('chrome', 'chrome'), ('arc', 'chrome')]


def read_msg():
    raw = sys.stdin.buffer.read(4)
    if len(raw) < 4:
        return None
    n = struct.unpack('=I', raw)[0]
    return json.loads(sys.stdin.buffer.read(n).decode('utf-8'))


def send(obj):
    data = json.dumps(obj, ensure_ascii=False).encode('utf-8')
    try:
        sys.stdout.buffer.write(struct.pack('=I', len(data)) + data)
        sys.stdout.buffer.flush()
    except (BrokenPipeError, OSError):
        pass  # вкладку закрыли — yt-dlp докачает молча


def parent_browser():
    try:
        ppid = os.getppid()
        cmd = subprocess.run(['ps', '-o', 'comm=', '-p', str(ppid)], capture_output=True, text=True).stdout.lower()
        for needle, name in BROWSERS:
            if needle in cmd:
                return name
    except Exception:
        pass
    return 'chrome'


def sanitize(s, limit=100):
    s = re.sub(r'[\x00-\x1f\x7f<>:"/\\|?*~]', '_', str(s or ''))
    s = re.sub(r'\s+', ' ', s).strip().strip('. ')
    return (s[:limit].strip() if len(s) > limit else s) or 'video'


def run(ytdlp, url, outdir, cookies_from=None):
    cmd = [ytdlp, '--newline', '--progress', '--no-playlist', '--no-mtime',
           '-S', 'res,ext:mp4:m4a', '--merge-output-format', 'mp4',
           '-P', outdir, '-o', '%(title).150B [%(id)s].%(ext)s',
           '--progress-template', 'download:MGPROG %(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s',
           '--print', 'after_move:MGFILE %(filepath)s']
    if cookies_from:
        cmd += ['--cookies-from-browser', cookies_from]
    cmd.append(url)
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
    files, tail, last = [], [], 0.0
    for line in p.stdout:
        line = line.rstrip('\n')
        if line.startswith('MGPROG '):
            now = time.time()
            if now - last >= 0.5:
                last = now
                pct, speed, eta = (line[7:].split('|') + ['', '', ''])[:3]
                send({'type': 'progress', 'percent': pct.strip(), 'speed': speed.strip(), 'eta': eta.strip()})
        elif line.startswith('MGFILE '):
            files.append(line[7:])
        elif line.strip():
            tail = (tail + [line])[-15:]
            if '[Merger]' in line:
                send({'type': 'status', 'text': 'Склеиваю видео и звук…'})
    code = p.wait()
    errors = [l for l in tail if 'ERROR' in l] or tail[-3:]
    return code, files, '\n'.join(errors)


def pick_subs(info):
    """Дорожка субтитров: (язык, автоматические?). Сначала на языке видео, авторские раньше автоматических."""
    subs = {k: v for k, v in (info.get('subtitles') or {}).items() if k not in ('live_chat', 'danmaku', 'rechat')}
    auto = info.get('automatic_captions') or {}
    lang = info.get('language') or ''
    base = lang.split('-')[0]

    def match(tracks):
        if not base:
            return None
        return next((k for k in (lang, base) if k in tracks), None) or next((k for k in tracks if k.split('-')[0] == base), None)

    if match(subs):
        return match(subs), False
    # «xx-orig» — распознанная речь; остальные автоматические дорожки YouTube — её машинный перевод
    orig = [k for k in auto if k.endswith('-orig')]
    k = next((o for o in orig if base and o == f'{base}-orig'), None) or (orig[0] if len(orig) == 1 else None)
    if k:
        return k, True
    if subs:
        return next((k for p in ('ru', 'en') for k in subs if k.split('-')[0] == p), next(iter(subs))), False
    k = match(auto) or (orig[0] if orig else None) or next((p for p in ('ru', 'en') if p in auto), None) or next(iter(auto), None)
    return (k, True) if k else (None, False)


CUE_TIME = re.compile(r'^(?:(\d+):)?(\d+):(\d+)[.,](\d+)\s*-->')


def parse_vtt(text):
    """VTT или SRT → [[секунда, текст], …]. Разметку и повторы строк убирает расширение (summary.js)."""
    cues, cur = [], None
    for line in text.replace('\r\n', '\n').split('\n'):
        m = CUE_TIME.match(line)
        if m:
            cur = [int(m[1] or 0) * 3600 + int(m[2]) * 60 + int(m[3]) + float('0.' + m[4]), '']
            cues.append(cur)
        elif not line.strip():
            # у YouTube внутри реплики бывает строка из пробела; конец реплики — совсем пустая
            if not line:
                cur = None
        elif cur is not None:
            cur[1] += ('\n' if cur[1] else '') + line
    return [c for c in cues if c[1]]


def subtitles(ytdlp, url):
    """Субтитры видео без скачивания самого видео."""
    send({'type': 'status', 'text': 'yt-dlp: ищу субтитры…'})
    tmp = tempfile.mkdtemp(prefix='mgsubs-')
    try:
        def info_of(extra):
            r = subprocess.run([ytdlp, '-J', '--skip-download', '--no-playlist', '--ignore-no-formats-error', *extra, '--', url],
                               capture_output=True, text=True, encoding='utf-8', stdin=subprocess.DEVNULL)
            errors = [l for l in r.stderr.splitlines() if 'ERROR' in l]
            try:
                data = json.loads(r.stdout)
            except ValueError:
                data = None
            return data if isinstance(data, dict) else None, '\n'.join(errors)

        extra = []
        info, err = info_of(extra)
        if not info and NEEDS_LOGIN.search(err):
            browser = parent_browser()
            send({'type': 'status', 'text': f'Нужен вход — повторяю с cookies из {browser}…'})
            extra = ['--cookies-from-browser', browser]
            info, err = info_of(extra)
        if not info:
            send({'type': 'done', 'ok': False, 'error': f'yt-dlp не смог открыть это видео: {err[-300:] or "неизвестная ошибка"}'})
            return
        lang, auto = pick_subs(info)
        if not lang:
            send({'type': 'done', 'ok': False, 'error': 'У этого видео нет субтитров'})
            return
        send({'type': 'status', 'text': f'Скачиваю субтитры ({lang})…'})
        meta = os.path.join(tmp, 'info.json')
        with open(meta, 'w', encoding='utf-8') as f:
            json.dump(info, f)
        r = subprocess.run([ytdlp, '--load-info-json', meta, '--skip-download', '--ignore-no-formats-error', *extra,
                            '--write-auto-subs' if auto else '--write-subs', '--sub-langs', re.escape(lang),
                            '--sub-format', 'vtt/srt/best', '--convert-subs', 'vtt', '-P', tmp, '-o', 'subs.%(ext)s'],
                           capture_output=True, text=True, encoding='utf-8', stdin=subprocess.DEVNULL)
        files = [f for f in os.listdir(tmp) if f.endswith(('.vtt', '.srt'))]
        if not files:
            errors = [l for l in r.stderr.splitlines() if 'ERROR' in l or 'Unable to download' in l]
            text = '\n'.join(errors)
            send({'type': 'done', 'ok': False, 'error': 'Сайт временно ограничил запросы субтитров, попробуйте позже' if '429' in text
                  else f'Субтитры есть, но не скачались: {text[-300:] or "неизвестная ошибка"}'})
            return
        with open(os.path.join(tmp, files[0]), encoding='utf-8', errors='replace') as f:
            cues = parse_vtt(f.read())
        for i in range(0, len(cues), 1000):  # Chrome принимает от посредника не больше 1 МБ за раз
            send({'type': 'cues', 'cues': cues[i:i + 1000]})
        send({'type': 'done', 'ok': True, 'lang': re.sub(r'-orig$', '', lang), 'auto': auto,
              'chapters': [[c.get('start_time') or 0, c.get('title') or ''] for c in info.get('chapters') or []]})
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def soni_python():
    """Питон из conda-окружения sonitr, где установлен SoniTranslate."""
    if not os.path.isfile(os.path.join(os.path.expanduser(os.environ.get('SONITR_DIR', '~/SoniTranslate')), 'app_rvc.py')):
        return None
    envs = [os.environ.get('SONITR_ENV', '')]
    try:
        with open(os.path.expanduser('~/.conda/environments.txt')) as f:
            envs += [l.strip() for l in f if os.path.basename(l.strip()) == 'sonitr']
    except OSError:
        pass
    envs += ['/opt/homebrew/Caskroom/miniconda/base/envs/sonitr', os.path.expanduser('~/miniconda3/envs/sonitr')]
    return next((p for p in (os.path.join(e, 'bin/python') for e in envs if e) if os.access(p, os.X_OK)), None)


def dub(python, video, outdir, options):
    env = dict(os.environ, PYTHONUTF8='1', LANG='en_US.UTF-8')
    env['PATH'] = os.path.dirname(python) + os.pathsep + env['PATH']
    script = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'dub.py')
    p = subprocess.Popen([python, script, video, outdir, json.dumps(options or {})], env=env, stdin=subprocess.DEVNULL,
                         stdout=subprocess.PIPE, text=True, encoding='utf-8', start_new_session=True)
    finished = False
    for line in p.stdout:
        try:
            m = json.loads(line)
        except ValueError:
            continue
        finished = finished or m.get('type') == 'done'
        send(m)
    if not finished:
        send({'type': 'done', 'ok': False, 'error': f'дубляж прервался (код {p.wait()})'})


def base_dir(msg):
    """Папка из настроек расширения или «Загрузки»."""
    d = os.path.expanduser(str(msg.get('dir') or '').strip())
    if d and os.path.isabs(d):
        try:
            os.makedirs(d, exist_ok=True)
            return d
        except OSError:
            pass
    return os.path.expanduser('~/Downloads')


def prompt(msg, default):
    """Заголовок окна выбора на языке расширения — строкой AppleScript."""
    text = str(msg.get('prompt') or default).replace('\\', '\\\\').replace('"', '\\"')
    return f'"{text}"'


def service(msg):
    """Короткие поручения расширения: показать файл в Finder, открыть, выбрать папку."""
    action = msg.get('action')
    if action in ('reveal', 'open'):
        path = os.path.expanduser(str(msg.get('path') or ''))
        if not os.path.exists(path):
            path = os.path.dirname(path)
        if not path or not os.path.exists(path):
            send({'type': 'done', 'ok': False, 'error': 'файл не найден'})
            return
        subprocess.run(['open', '-R', path] if action == 'reveal' and os.path.isfile(path) else ['open', path])
        send({'type': 'done', 'ok': True})
    elif action == 'choose-files':
        script = ['tell application "System Events" to activate',
                  f'set fs to choose file with prompt {prompt(msg, "Видео для дубляжа")} of type {{"public.movie", "public.audio"}} with multiple selections allowed',
                  'set out to ""', 'repeat with f in fs', 'set out to out & POSIX path of f & linefeed', 'end repeat', 'return out']
        r = subprocess.run(['osascript'] + [x for line in script for x in ('-e', line)], capture_output=True, text=True)
        files = [f for f in r.stdout.splitlines() if f.strip()]
        send({'type': 'done', 'ok': bool(files), 'files': files, 'error': '' if files else 'отменено'})
    elif action == 'choose-dir':
        r = subprocess.run(['osascript', '-e', 'tell application "System Events" to activate',
                            '-e', f'POSIX path of (choose folder with prompt {prompt(msg, "Папка для yt-dlp и дубляжа")})'],
                           capture_output=True, text=True)
        path = r.stdout.strip().rstrip('/')
        send({'type': 'done', 'ok': bool(path), 'dir': path, 'error': '' if path else 'отменено'})


def dub_file(msg):
    """Дубляж файла с диска: результат «<имя> (дубляж).mp4» рядом с оригиналом, оригинал не трогаем."""
    path = os.path.expanduser(str(msg.get('file') or ''))
    if not os.path.isfile(path):
        send({'type': 'done', 'ok': False, 'error': 'файл не найден'})
        return
    python = soni_python()
    if not python:
        send({'type': 'done', 'ok': False, 'error': 'SoniTranslate не найден (~/SoniTranslate и окружение conda sonitr)'})
        return
    outdir = os.path.dirname(path)
    if not os.access(outdir, os.W_OK):
        outdir = base_dir(msg)  # в папку оригинала писать нельзя — в папку из настроек
    dub(python, path, outdir, msg.get('dub'))


def main():
    msg = read_msg()
    if msg and msg.get('action') in ('reveal', 'open', 'choose-dir', 'choose-files'):
        service(msg)
        return
    if msg and msg.get('action') == 'dub-file':
        dub_file(msg)
        return
    if not msg or not msg.get('url'):
        send({'type': 'done', 'ok': False, 'error': 'пустой запрос'})
        return
    ytdlp = shutil.which('yt-dlp')
    if not ytdlp:
        send({'type': 'done', 'ok': False, 'error': 'yt-dlp не найден. Установите: brew install yt-dlp'})
        return
    if msg.get('action') == 'subs':
        subtitles(ytdlp, msg['url'])
        return
    outdir = os.path.join(base_dir(msg), sanitize(msg.get('title')))
    is_dub = msg.get('action') == 'dub'
    final_dir = outdir
    if is_dub:
        python = soni_python()
        if not python:
            send({'type': 'done', 'ok': False, 'error': 'SoniTranslate не найден (~/SoniTranslate и окружение conda sonitr)'})
            return
        outdir = tempfile.mkdtemp(prefix='mgdub-src-')
    else:
        os.makedirs(outdir, exist_ok=True)
    send({'type': 'status', 'text': 'yt-dlp: получаю информацию о видео…'})

    code, files, err = run(ytdlp, msg['url'], outdir)
    if code != 0 and NEEDS_LOGIN.search(err):
        browser = parent_browser()
        send({'type': 'status', 'text': f'Нужен вход — повторяю с cookies из {browser}…'})
        code, files, err = run(ytdlp, msg['url'], outdir, browser)

    # Страница yt-dlp не знакома, но у самого <video> есть прямая ссылка
    if code != 0 and is_dub and re.match(r'https?://', msg.get('src') or ''):
        code, files, err = run(ytdlp, msg['src'], outdir)

    if is_dub:
        if code == 0 and files:
            dub(python, files[-1], final_dir, msg.get('dub'))
        else:
            shutil.rmtree(outdir, ignore_errors=True)
            send({'type': 'done', 'ok': False, 'error': err[-500:] or 'не удалось скачать видео'})
        return

    if code == 0 and files:
        send({'type': 'done', 'ok': True, 'file': files[-1], 'dir': outdir})
    elif code == 0:
        send({'type': 'done', 'ok': True, 'file': '', 'dir': outdir})
    else:
        send({'type': 'done', 'ok': False, 'error': err[-500:] or f'yt-dlp завершился с кодом {code}'})


if __name__ == '__main__':
    main()
