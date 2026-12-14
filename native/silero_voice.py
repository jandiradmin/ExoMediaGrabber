"""Русская озвучка переведённых субтитров офлайн-голосом Silero (без интернета).

dub.py получает от SoniTranslate переведённые субтитры (.srt) и вызывает voice_track():
каждая фраза озвучивается и ставится на своё время. Фразы не замедляются; слишком длинные
ускоряются не больше чем в MAX_RATE раз и могут занять паузу до следующей фразы.
Модель: ~/SoniTranslate/offline_models/silero/v5_ru.pt (models.silero.ai, лицензия CC BY-NC-SA).
"""
import os
import re
import subprocess

SONI_DIR = os.path.expanduser(os.environ.get('SONITR_DIR', '~/SoniTranslate'))
MODEL = os.path.join(SONI_DIR, 'offline_models', 'silero', 'v5_ru.pt')
SPEAKERS = ['xenia', 'baya', 'kseniya', 'aidar', 'eugene']  # первый — по умолчанию
SR = 48000
MAX_RATE = 1.3   # сильнее ускорять — получается скороговорка
GAP = 0.05       # пауза между фразами, с
MAX_CHARS = 800  # длиннее Silero не берёт — делим по предложениям


# ---------------------------------------------------------------- текст
ONES = ['ноль', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять', 'десять',
        'одиннадцать', 'двенадцать', 'тринадцать', 'четырнадцать', 'пятнадцать', 'шестнадцать',
        'семнадцать', 'восемнадцать', 'девятнадцать']
TENS = ['', '', 'двадцать', 'тридцать', 'сорок', 'пятьдесят', 'шестьдесят', 'семьдесят', 'восемьдесят', 'девяносто']
HUNDREDS = ['', 'сто', 'двести', 'триста', 'четыреста', 'пятьсот', 'шестьсот', 'семьсот', 'восемьсот', 'девятьсот']
SCALES = [(10 ** 9, ('миллиард', 'миллиарда', 'миллиардов'), False),
          (10 ** 6, ('миллион', 'миллиона', 'миллионов'), False),
          (1000, ('тысяча', 'тысячи', 'тысяч'), True)]


def plural(n, forms):
    n %= 100
    if 11 <= n <= 19:
        return forms[2]
    n %= 10
    return forms[0] if n == 1 else forms[1] if 2 <= n <= 4 else forms[2]


def _triple(n, fem=False):
    words = []
    h, r = divmod(n, 100)
    if h:
        words.append(HUNDREDS[h])
    if r >= 20:
        t, r = divmod(r, 10)
        words.append(TENS[t])
    if r:
        words.append(('одна', 'две')[r - 1] if fem and r in (1, 2) else ONES[r])
    return words


def number(n, fem=False):
    """Целое число словами: 2014 → «две тысячи четырнадцать»; fem — «одна», «две» (перед «тысяча», «минута»)."""
    if n == 0:
        return 'ноль'
    if n >= 10 ** 12:
        return ' '.join(ONES[int(d)] for d in str(n))
    words = []
    for value, forms, scale_fem in SCALES:
        q, n = divmod(n, value)
        if q:
            words += _triple(q, scale_fem) + [plural(q, forms)]
    return ' '.join(words + _triple(n, fem))


LETTERS = {'a': 'эй', 'b': 'би', 'c': 'си', 'd': 'ди', 'e': 'и', 'f': 'эф', 'g': 'джи', 'h': 'эйч', 'i': 'ай',
           'j': 'джей', 'k': 'кей', 'l': 'эл', 'm': 'эм', 'n': 'эн', 'o': 'оу', 'p': 'пи', 'q': 'кью', 'r': 'ар',
           's': 'эс', 't': 'ти', 'u': 'ю', 'v': 'ви', 'w': 'дабл ю', 'x': 'экс', 'y': 'уай', 'z': 'зи'}
TRANSLIT = [('sh', 'ш'), ('ch', 'ч'), ('th', 'т'), ('ph', 'ф'), ('oo', 'у'), ('ee', 'и'), ('kh', 'х'),
            ('zh', 'ж'), ('ts', 'ц'), ('ck', 'к'), ('qu', 'кв'), ('a', 'а'), ('b', 'б'), ('c', 'к'), ('d', 'д'),
            ('e', 'е'), ('f', 'ф'), ('g', 'г'), ('h', 'х'), ('i', 'и'), ('j', 'дж'), ('k', 'к'), ('l', 'л'),
            ('m', 'м'), ('n', 'н'), ('o', 'о'), ('p', 'п'), ('q', 'к'), ('r', 'р'), ('s', 'с'), ('t', 'т'),
            ('u', 'а'), ('v', 'в'), ('w', 'у'), ('x', 'кс'), ('y', 'и'), ('z', 'з')]


def latin(word):
    """Латиница кириллицей: CNN → «си эн эн», Trump → «трамп» (приблизительно)."""
    if word.isupper() and len(word) <= 5:
        return ' '.join(LETTERS[c] for c in word.lower())
    w, out, i = word.lower(), '', 0
    while i < len(w):
        for a, b in TRANSLIT:
            if w.startswith(a, i):
                out += b
                i += len(a)
                break
        else:
            i += 1
    return out


def normalize(text):
    t = text.replace(' ', ' ')
    t = re.sub(r'(\d)[  ,](\d{3})\b', r'\1\2', t)  # 10 000, 10,000 — сначала, чтобы $1,500 не стал «1 и 500»
    t = re.sub(r'(\d+)\s*%', lambda m: f'{m.group(1)} {plural(int(m.group(1)), ("процент", "процента", "процентов"))}', t)
    t = re.sub(r'\$\s*(\d+)', lambda m: f'{m.group(1)} {plural(int(m.group(1)), ("доллар", "доллара", "долларов"))}', t)
    t = re.sub(r'(\d+)[.,](\d+)', lambda m: f'{number(int(m.group(1)), fem=True)} целых {number(int(m.group(2)))}', t)
    # «одна тысяча», «две минуты»: перед словами женского рода
    t = re.sub(r'\d+(?=\s+(тысяч|минут|секунд|недел|част|войн|стран|партий|партии))', lambda m: number(int(m.group()), fem=True), t)
    t = re.sub(r'\d+', lambda m: number(int(m.group())), t)
    t = re.sub(r'[A-Za-z]+', lambda m: latin(m.group()), t)
    t = re.sub(r'[«»"“”„()\[\]{}*_#/\\]', ' ', t)
    t = t.replace('—', '–')
    return re.sub(r'\s+', ' ', t).strip()


def chunks(text):
    if len(text) <= MAX_CHARS:
        return [text]
    out, cur = [], ''
    for s in re.split(r'(?<=[.!?…])\s+', text):
        if cur and len(cur) + len(s) + 1 > MAX_CHARS:
            out.append(cur)
            cur = ''
        cur = f'{cur} {s}'.strip()
    return out + ([cur] if cur else [])


# ---------------------------------------------------------------- субтитры и звук
def parse_srt(path):
    segs = []
    for block in re.split(r'\n\s*\n', open(path, encoding='utf-8-sig').read().strip()):
        lines = block.strip().splitlines()
        for i, line in enumerate(lines):
            m = re.match(r'(\d+):(\d+):(\d+)[,.](\d+)\s*-->\s*(\d+):(\d+):(\d+)[,.](\d+)', line)
            if m:
                g = [int(x) for x in m.groups()]
                start = g[0] * 3600 + g[1] * 60 + g[2] + g[3] / 1000
                end = g[4] * 3600 + g[5] * 60 + g[6] + g[7] / 1000
                text = ' '.join(lines[i + 1:]).strip()
                if text:
                    segs.append((start, end, text))
                break
    return segs


def tempo(audio, rate):
    import numpy as np
    r = subprocess.run(['ffmpeg', '-v', 'error', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', 'pipe:0',
                        '-filter:a', f'atempo={rate:.3f}', '-f', 'f32le', 'pipe:1'],
                       input=audio.astype('float32').tobytes(), capture_output=True)
    return np.frombuffer(r.stdout, dtype=np.float32) if r.returncode == 0 and r.stdout else audio


def load_model():
    import torch
    torch.set_num_threads(max(1, (os.cpu_count() or 2) // 2))
    model = torch.package.PackageImporter(MODEL).load_pickle('tts_models', 'model')
    model.to(torch.device('cpu'))
    return model


def voice_track(srt, total, speaker, out, progress=lambda i, n: None, log=None):
    """Озвучить субтитры srt в моно-wav out длиной total секунд."""
    import numpy as np
    import soundfile as sf
    if speaker not in SPEAKERS:
        speaker = SPEAKERS[0]
    model = load_model()
    segs = parse_srt(srt)
    track = np.zeros(int((total + 1) * SR), dtype=np.float32)
    prev_end = 0.0
    for i, (start, end, text) in enumerate(segs):
        progress(i, len(segs))
        t = normalize(text)
        if not re.search(r'[а-яё]', t, re.I):
            continue
        try:
            parts = [model.apply_tts(text=c, speaker=speaker, sample_rate=SR).numpy() for c in chunks(t)]
        except Exception as e:  # фраза, которую модель не прочла, не должна сорвать весь дубляж
            if log:
                print(f'silero: пропускаю «{t[:80]}»: {e}', file=log, flush=True)
            continue
        audio = np.concatenate(parts).astype(np.float32)
        place = max(start, prev_end + GAP)
        nxt = segs[i + 1][0] if i + 1 < len(segs) else max(total, end)
        avail = max(0.3, nxt - place)
        if len(audio) / SR > avail:
            audio = tempo(audio, min(len(audio) / SR / avail, MAX_RATE))
        s = int(place * SR)
        if s + len(audio) > len(track):
            track = np.pad(track, (0, s + len(audio) - len(track)))
        track[s:s + len(audio)] += audio
        prev_end = place + len(audio) / SR
    progress(len(segs), len(segs))
    sf.write(out, np.clip(track, -1, 1), SR)
    return out
