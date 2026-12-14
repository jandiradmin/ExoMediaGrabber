"""Посредник (native messaging host) между расширением Media Grabber и yt-dlp.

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
                  'set fs to choose file with prompt "Видео для дубляжа" of type {"public.movie", "public.audio"} with multiple selections allowed',
                  'set out to ""', 'repeat with f in fs', 'set out to out & POSIX path of f & linefeed', 'end repeat', 'return out']
        r = subprocess.run(['osascript'] + [x for line in script for x in ('-e', line)], capture_output=True, text=True)
        files = [f for f in r.stdout.splitlines() if f.strip()]
        send({'type': 'done', 'ok': bool(files), 'files': files, 'error': '' if files else 'отменено'})
    elif action == 'choose-dir':
        r = subprocess.run(['osascript', '-e', 'tell application "System Events" to activate',
                            '-e', 'POSIX path of (choose folder with prompt "Папка для yt-dlp и дубляжа")'],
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
