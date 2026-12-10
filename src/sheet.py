# Stitch recorded screencast frames into a changed-frame contact sheet for vision LLMs.
# Usage: python src/sheet.py <recording_dir_with_jpgs_and_events.json>

import json
import os
import sys
from PIL import Image, ImageChops, ImageDraw, ImageStat

d = sys.argv[1]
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

# Cap at 24 frames evenly spaced, preserving first and last.
if len(kept) > 24:
    step = (len(kept) - 1) / 23
    kept = [kept[round(i * step)] for i in range(24)]

def after(t):
    prior = [e for e in events if e['ms'] <= t]
    return prior[-1]['what'] if prior else 'initial'

cols, w = 6, 230
first = Image.open(os.path.join(d, kept[0]))
h = int(w * first.height / first.width)
rows = (len(kept) + cols - 1) // cols
sheet = Image.new('RGB', (cols * (w + 8), rows * (h + 40)), (11, 12, 14))
dr = ImageDraw.Draw(sheet)

for i, f in enumerate(kept):
    x, y = (i % cols) * (w + 8), (i // cols) * (h + 40)
    sheet.paste(Image.open(os.path.join(d, f)).convert('RGB').resize((w, h)), (x, y + 36))
    dr.text((x + 4, y + 4), f'{ms(f)} ms', fill=(233, 165, 59))
    dr.text((x + 4, y + 19), after(ms(f))[:34], fill=(200, 200, 200))

out = os.path.join(d, 'sheet1.png')
sheet.save(out)
print(f'Contact sheet: {out} ({len(kept)} of {len(files)} frames where screen changed).')
