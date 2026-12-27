#!/usr/bin/env python3
"""Generate src/glasses/font-metrics.generated.ts from @evenrealities/pretext font_measure.js.

Usage: python3 gen_font_metrics.py <path/to/font_measure.js> <out.ts>
Source: @evenrealities/pretext 0.1.4 dist/font_measure.js (MIT)
"""
import hashlib, json, sys

src, out = sys.argv[1], sys.argv[2]
s = open(src, encoding='utf-8').read()
i = s.find('const fontData = ') + len('const fontData = ')
k = s.find('\n};', i)
if k < 0:
    k = s.find('\n}', i)
D = json.loads(s[i:k + 2] if s[i:k + 2].strip().endswith('}') else s[i:k + 1])
sha = hashlib.sha256(open(src, 'rb').read()).hexdigest()[:16]

fonts = {f['name']: f for f in D['fonts']}
latin = {}
for name in ('evenroster', 'evenroster_crylgrek'):
    for cp, w in fonts[name]['glyphs'].items():
        c = int(cp)
        if c not in latin:
            latin[c] = w
cn = fonts['cn']
default = cn['default_adv_w']
ranges = sorted((int(a), int(b)) for a, b in cn['ranges'])
exc = {int(k2): v for k2, v in cn['exceptions'].items()}

def b36(n):
    digs = '0123456789abcdefghijklmnopqrstuvwxyz'
    if n == 0:
        return '0'
    neg = n < 0
    n = abs(n)
    o = ''
    while n:
        o = digs[n % 36] + o
        n //= 36
    return ('-' if neg else '') + o

# latin: "cp:w;cp:w;..."
latin_s = ';'.join(f'{c}:{w}' for c, w in sorted(latin.items()))
# ranges: delta encoded "gapFromPrevEnd:len" — gap = a - prev_b - 1 (>=0), len = b - a
rp = []
prev = -1
for a, b in ranges:
    rp.append(f'{b36(a - prev - 1)}:{b36(b - a)}')
    prev = b
ranges_s = ';'.join(rp)
# exceptions: sorted by cp, delta from previous cp: "delta:w"
ex = []
prev = 0
for c in sorted(exc):
    ex.append(f'{b36(c - prev)}:{b36(exc[c])}')
    prev = c
exc_s = ';'.join(ex)

lines = []
lines.append('/**')
lines.append(' * G2 font advance widths — generated from @evenrealities/pretext 0.1.4 (MIT) font_measure.js')
lines.append(f' * (font_measure.js sha256:{sha}). DO NOT EDIT by hand; regenerate with scripts/gen_font_metrics.py.')
lines.append(' * Advance widths are in 1/16 px; pixel width = (advance + 8) >> 4. Line height 27px.')
lines.append(' */')
lines.append(f'export const LINE_HEIGHT_PX = {int(D["line_height"])}')
lines.append(f'export const CN_DEFAULT_ADV_W = {default}')
lines.append(f'export const LATIN_ADV_W: string = {json.dumps(latin_s)}')
lines.append(f'export const CN_RANGE_ADV_W: string = {json.dumps(ranges_s)} // gap:len base36, sorted, relative to previous range end')
lines.append(f'export const CN_EXCEPTION_ADV_W: string = {json.dumps(exc_s)} // cpDelta:width base36, sorted')
lines.append('')
open(out, 'w', encoding='utf-8').write('\n'.join(lines))
print('wrote', out, len('\n'.join(lines)), 'bytes; latin', len(latin), 'ranges', len(ranges), 'exceptions', len(exc))
