# Stitch recorded screencast frames into a changed-frame contact sheet for vision LLMs.
# Usage: python src/sheet.py <recording_dir_with_jpgs_and_events.json> [most_frames]

import json
import os
import sys
from PIL import Image, ImageChops, ImageDraw, ImageFont, ImageStat

d = sys.argv[1]
most = max(2, int(sys.argv[2])) if len(sys.argv) > 2 else 24
files = sorted(f for f in os.listdir(d) if f.endswith('.jpg'))
with open(os.path.join(d, 'events.json'), encoding='utf-8') as fh:
    events = json.load(fh)

ms = lambda f: int(f.split('_')[1][:-4])

kept, last = [], None
for f in files:
    im = Image.open(os.path.join(d, f)).convert('L').resize((60, 130))
    if last is None or ImageStat.Stat(ImageChops.difference(im, last)).mean[0] > 1.5:
        kept.append(f)
        last = im

if files and kept[-1] != files[-1]:
    kept.append(files[-1])  # always include final settled frame

def action(t):
    return max((i for i, e in enumerate(events) if e['ms'] <= t), default=-1)

def after(t):
    return events[action(t)]['what'] if action(t) >= 0 else 'initial'

def spread(fs, n):
    return fs if len(fs) <= n else [fs[-1]] if n == 1 else [fs[round(i * (len(fs) - 1) / (n - 1))] for i in range(n)]

# Too many frames: every action gets an equal share, first to last, so a long pinch can't crowd out a quick swipe.
if len(kept) > most:
    groups = {}
    for f in kept:
        groups.setdefault(max(0, action(ms(f))), []).append(f)
    if len(groups) > most:
        kept = spread(kept, most)
    else:
        left, share = most, {}
        for n, (k, fs) in enumerate(sorted(groups.items(), key=lambda g: len(g[1]))):
            share[k] = min(len(fs), left // (len(groups) - n))
            left -= share[k]
        kept = [f for k in sorted(groups) for f in spread(groups[k], share[k])]

cols, w = (4, 300) if most <= 12 else (6, 230)
first = Image.open(os.path.join(d, kept[0]))
h = int(w * first.height / first.width)
rows = (len(kept) + cols - 1) // cols
sheet = Image.new('RGB', (cols * (w + 16) + 16, rows * (h + 56) + 16), (201, 206, 212))
dr = ImageDraw.Draw(sheet)
try:
    font = ImageFont.load_default(15)
except TypeError:  # Pillow before 10.1 has one size
    font = ImageFont.load_default()

for i, f in enumerate(kept):
    x, y = 16 + (i % cols) * (w + 16), (i // cols) * (h + 56)
    sheet.paste(Image.open(os.path.join(d, f)).convert('RGB').resize((w, h)), (x, y + 56))
    dr.text((x, y + 12), after(ms(f))[:w // 7], fill=(28, 33, 38), font=font)
    dr.text((x, y + 31), f'{ms(f)} ms', fill=(80, 88, 96), font=font)

out = os.path.join(d, 'sheet1.png')
sheet.save(out)
print(f'Contact sheet: {out} ({len(kept)} of {len(files)} frames where screen changed).')
