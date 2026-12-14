"""Дубляж скачанного видео на русский через локальный SoniTranslate.

Запускается из ytdlp_host.py питоном из окружения SoniTranslate:
    python dub.py <видео> <папка результата> [настройки JSON: voice, whisper, original]
Пишет в stdout по одному JSON-сообщению на строку: {"type": "status"|"done", ...}.
Работает отдельной сессией, поэтому закрытие браузера не прерывает дубляж.
В SoniTranslate уходит только звук; видеоряд копируется из оригинала без перекодирования.
"""
import fcntl
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request

SONI_DIR = os.path.expanduser(os.environ.get('SONITR_DIR', '~/SoniTranslate'))
SERVER = 'http://127.0.0.1:7860'
API = 'batch_multilingual_media_conversion_1'
VOICES = ['ru-RU-SvetlanaNeural-Female', 'ru-RU-DmitryNeural-Male']  # первый — по умолчанию
WHISPERS = ['medium', 'small', 'large-v3']
LOG = os.path.expanduser('~/Library/Logs/mediagrabber-dub.log')
STEPS = [('transcrib', 'распознаю речь'), ('align', 'расставляю фразы по времени'), ('diariz', 'определяю говорящих'),
         ('translat', 'перевожу'), ('text to speech', 'озвучиваю'), ('creating final', 'собираю дорожку')]


class DubError(Exception):
    pass


def emit(**m):
    try:
        print(json.dumps(m, ensure_ascii=False), flush=True)
    except OSError:
        # браузер закрыт, дальше работаем молча
        sys.stdout = open(os.devnull, 'w')


def status(text, percent=None):
    emit(type='status', text=f'Дубляж: {text}…', **({'percent': round(percent, 1)} if percent is not None else {}))


# Доля этапов во всей работе, % (скачивание — первые 10 %, его считает расширение)
# С голосом Silero озвучка быстрая, большую часть времени занимают распознавание и перевод
SPAN_LOCAL = {'готовлю звук': (10, 12), 'распознаю речь': (12, 55), 'расставляю фразы по времени': (55, 62),
              'определяю говорящих': (62, 64), 'перевожу': (64, 70)}
SPAN = {'готовлю звук': (10, 12), 'распознаю речь': (12, 35), 'расставляю фразы по времени': (35, 40),
        'определяю говорящих': (40, 42), 'перевожу': (42, 47), 'озвучиваю': (47, 95), 'собираю дорожку': (95, 98)}


def log_counts():
    """Последний счётчик tqdm «79/162 [» из лога SoniTranslate (если сервер запустили мы)."""
    import re
    try:
        with open(LOG, 'rb') as f:
            f.seek(max(0, os.path.getsize(LOG) - 4000))
            tail = f.read().decode('utf-8', 'ignore')
    except OSError:
        return None
    m = re.findall(r'(\d+)/(\d+) \[', tail)
    return (int(m[-1][0]), int(m[-1][1])) if m else None


def ffmpeg(*args):
    r = subprocess.run(['ffmpeg', '-v', 'error', '-nostdin', '-y', *args], capture_output=True, text=True)
    if r.returncode:
        raise DubError(f'ffmpeg: {r.stderr.strip()[-300:]}')


def streams(path, kind):
    r = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', kind, '-show_entries', 'stream=index',
                        '-of', 'csv=p=0', path], capture_output=True, text=True)
    return len(r.stdout.split())


def alive():
    try:
        with urllib.request.urlopen(SERVER, timeout=3) as r:
            return r.status == 200
    except OSError:
        return False


def start_server(log):
    status('запускаю SoniTranslate')
    p = subprocess.Popen([sys.executable, 'app_rvc.py', '--cpu_mode'], cwd=SONI_DIR,
                         stdin=subprocess.DEVNULL, stdout=log, stderr=log)
    for _ in range(180):
        if alive():
            return p
        if p.poll() is not None:
            break
        time.sleep(1)
    p.kill()
    raise DubError(f'SoniTranslate не запустился, подробности в {LOG}')


def silero_speaker(options):
    """'silero:xenia' → 'xenia'; None — голос Microsoft (онлайн, через SoniTranslate)."""
    v = str(options.get('voice') or '')
    return v.split(':', 1)[1] if v.startswith('silero:') else None


def translate(audio, options):
    """Распознать и перевести. С голосом Silero — вернуть переведённые субтитры (.srt),
    иначе SoniTranslate озвучивает сам и возвращает дорожку (.mp3)."""
    voice, whisper = options.get('voice'), options.get('whisper')
    local = silero_speaker(options) is not None
    span = SPAN_LOCAL if local else SPAN
    original = options.get('original', 25)
    from gradio_client import Client
    c = Client(SERVER, verbose=False)
    dep = next((d for d in c.config['dependencies'] if d.get('api_name') == API), None)
    if not dep:
        raise DubError(f'на {SERVER} отвечает не SoniTranslate')
    props = {x['id']: x['props'] for x in c.config['components']}
    args = [props[i].get('value') for i in dep['inputs']]
    labels = [props[i].get('label') for i in dep['inputs']]
    for label, value in {
        'Video Path.': audio, 'Whisper ASR model': whisper if whisper in WHISPERS else WHISPERS[0], 'Compute type': 'float32',
        'Source language': 'Automatic detection', 'Translate audio to': 'Russian (ru)',
        'Min speakers': 1, 'Max speakers': 1, 'TTS Speaker 1': voice if voice in VOICES else VOICES[0],
        'Volume original audio': min(100, max(0, original)) / 100 if isinstance(original, (int, float)) else 0.25,
        'Translation process': 'offline_opus_mt', 'Output type': 'subtitle' if local else 'audio (mp3)',
    }.items():
        if label not in labels:
            raise DubError(f'в SoniTranslate нет настройки «{label}»')
        args[labels.index(label)] = value

    job = c.submit(*args, api_name='/' + API)
    t0, step = time.time(), 'готовлю звук'
    while not job.done():
        data = job.status().progress_data
        unit = data[-1] if data else None
        desc = (unit.desc or '').lower() if unit else ''
        step = next((ru for en, ru in STEPS if en in desc), step)
        counts = None
        if unit is not None and getattr(unit, 'length', None) and getattr(unit, 'index', None) is not None:
            counts = (unit.index, unit.length)
        elif step == 'озвучиваю':
            counts = log_counts()
        a, b = span.get(step, (10, 12))
        percent = a + (b - a) * min(1, counts[0] / counts[1]) if counts and counts[1] else a
        s = int(time.time() - t0)
        count = f' {counts[0]} / {counts[1]}' if counts else ''
        status(f'{step}{count} · {s // 60}:{s % 60:02d}', percent)
        time.sleep(2)
    try:
        files = job.result()
    except Exception as e:
        if 'No offline translation model' in str(e):
            raise DubError('переводчик умеет только с английского на русский, а в этом видео другой язык') from e
        raise DubError(str(e)[-300:]) from e
    files = [files] if isinstance(files, str) else files
    subs = [open(f, encoding='utf-8').read() for f in files if f.endswith('.srt')]
    if len(subs) == 2 and subs[0] == subs[1]:
        raise DubError('речь в видео уже на русском')
    if local:
        srts = [f for f in files if f.endswith('.srt')]
        if not srts:
            raise DubError('SoniTranslate не вернул субтитры')
        return next((f for f in srts if '__ru' in os.path.basename(f)), srts[0])
    return next(f for f in files if f.endswith('.mp3'))


def local_voice(srt, audio, options, tmp, log):
    """Озвучить субтитры голосом Silero и смешать с оригиналом (громкость оригинала из настроек)."""
    import silero_voice
    if not os.path.exists(silero_voice.MODEL):
        raise DubError(f'нет модели голоса: {silero_voice.MODEL}')
    total = float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', audio],
                                 capture_output=True, text=True).stdout.strip() or 0)
    t0 = time.time()

    def progress(i, n):
        s = int(time.time() - t0)
        status(f'озвучиваю {i} / {n} · {s // 60}:{s % 60:02d}', 70 + 25 * (i / n if n else 1))

    track = silero_voice.voice_track(srt, total, silero_speaker(options), os.path.join(tmp, 'voice.wav'), progress, log)
    status('собираю дорожку', 96)
    original = options.get('original', 25)
    vol = min(100, max(0, original)) / 100 if isinstance(original, (int, float)) else 0.25
    mixed = os.path.join(tmp, 'mixed.wav')
    ffmpeg('-i', audio, '-i', track, '-filter_complex',
           f'[0:a]volume={vol}[o];[1:a]aresample=44100,pan=stereo|c0=c0|c1=c0[v];'
           '[o][v]amix=inputs=2:normalize=0:duration=first,alimiter=limit=0.95[m]',
           '-map', '[m]', mixed)
    return mixed


def dub(video, outdir, log, options):
    if not streams(video, 'a'):
        raise DubError('в видео нет звука')
    tmp = tempfile.mkdtemp(prefix='mgdub-')
    server = None
    lock = open(os.path.join(tempfile.gettempdir(), 'mediagrabber-dub.lock'), 'w')
    try:
        audio = os.path.join(tmp, f'dub{int(time.time())}.wav')  # без запятых: SoniTranslate делит по ним пути
        ffmpeg('-i', video, '-map', '0:a:0', '-ac', '2', '-ar', '44100', audio)
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            status('жду, пока закончится предыдущий')
            fcntl.flock(lock, fcntl.LOCK_EX)
        if not alive():
            server = start_server(log)
        voice = translate(audio, options)
        if silero_speaker(options) is not None:
            voice = local_voice(voice, audio, options, tmp, log)

        status('соединяю с видео', 98)
        base = os.path.splitext(os.path.basename(video))[0]
        os.makedirs(outdir, exist_ok=True)
        out = os.path.join(outdir, f'{base} (дубляж).mp4')
        part = os.path.join(tmp, 'out.mp4')
        ffmpeg('-i', video, '-i', voice, '-map', '0:v?', '-map', '1:a:0', '-map', '0:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k',
               '-metadata:s:a:0', 'language=rus', '-metadata:s:a:0', 'title=Дубляж',
               '-metadata:s:a:1', 'title=Оригинал', '-disposition:a:0', 'default', '-disposition:a:1', '0',
               '-movflags', '+faststart', part)
        shutil.move(part, out)
        return out
    finally:
        if server:
            server.terminate()
            try:
                server.wait(15)
            except subprocess.TimeoutExpired:
                server.kill()
        shutil.rmtree(tmp, ignore_errors=True)


def main():
    video, outdir = sys.argv[1:3]
    log = open(LOG, 'w')
    sys.stderr = log
    try:
        out = dub(video, outdir, log, json.loads(sys.argv[3]) if len(sys.argv) > 3 else {})
        emit(type='done', ok=True, file=out, dir=outdir)
    except DubError as e:
        emit(type='done', ok=False, error=str(e))
    except Exception as e:
        import traceback
        traceback.print_exc()
        emit(type='done', ok=False, error=f'{type(e).__name__}: {e}'[:300])
    finally:
        # исходник лежит во временной папке, созданной посредником; чужие папки (файл с диска) не трогаем
        src_dir = os.path.dirname(os.path.realpath(video))
        if os.path.basename(src_dir).startswith('mgdub-src-') and src_dir.startswith(os.path.realpath(tempfile.gettempdir())):
            shutil.rmtree(src_dir, ignore_errors=True)


if __name__ == '__main__':
    main()
