"""Собрать GIF из кадров CDP screencast (mascot-record.cjs).

    python3 frames-to-gif.py <папка кадров> <out.gif> [шаг мс = 40] [ширина = 720]
    python3 frames-to-gif.py --concat <out.gif> <a.gif> <b.gif> …

Кадры screencast приходят только при изменении картинки, поэтому порядок
кадров — не время. Скрипт берёт метки времени из times.txt и пересчитывает
запись на ровную сетку (по умолчанию 40 мс): на каждый шаг — последний кадр,
пришедший к этому моменту. Одинаковые подряд шаги склеиваются в один кадр
с суммарной задержкой. Нужен Pillow.
"""
import sys

from PIL import Image


def load(folder, step_ms, width):
    rows = [line.split() for line in open(f'{folder}/times.txt') if line.strip()]
    times = [(float(t), name) for name, t in rows]
    if not times:
        raise SystemExit(f'{folder}: нет кадров')
    t0, t_end = times[0][0], times[-1][0]
    frames, durations = [], []
    i, last_name = 0, None
    t = t0
    while t <= t_end + 1e-9:
        while i + 1 < len(times) and times[i + 1][0] <= t:
            i += 1
        name = times[i][1]
        if name == last_name:
            durations[-1] += step_ms
        else:
            im = Image.open(f'{folder}/{name}').convert('RGB')
            if im.width > width:
                im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
            frames.append(im)
            durations.append(step_ms)
            last_name = name
        t += step_ms / 1000
    return frames, durations


def save(out, frames, durations):
    pal = [f.quantize(colors=128, method=Image.Quantize.MEDIANCUT) for f in frames]
    pal[0].save(out, save_all=True, append_images=pal[1:], duration=durations, loop=0, optimize=False, disposal=1)
    total = sum(durations) / 1000
    print(f'{out}: {len(frames)} кадров, {total:.1f} с')


def main():
    if sys.argv[1] == '--concat':
        out, parts = sys.argv[2], sys.argv[3:]
        frames, durations = [], []
        size = None
        for p in parts:
            g = Image.open(p)
            for k in range(g.n_frames):
                g.seek(k)
                im = g.convert('RGB')
                size = size or im.size
                if im.size != size:
                    canvas = Image.new('RGB', size, 'white')
                    canvas.paste(im.resize((size[0], round(im.height * size[0] / im.width))) if im.width != size[0] else im, (0, 0))
                    im = canvas
                frames.append(im)
                durations.append(g.info.get('duration', 40))
        save(out, frames, durations)
        return
    folder, out = sys.argv[1], sys.argv[2]
    step = int(sys.argv[3]) if len(sys.argv) > 3 else 40
    width = int(sys.argv[4]) if len(sys.argv) > 4 else 720
    frames, durations = load(folder, step, width)
    save(out, frames, durations)


if __name__ == '__main__':
    main()
