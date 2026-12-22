#!/usr/bin/env python3
"""Split Google Sans into the Latin the site is written in, and the rest.

The full fonts in archive/fonts carry 1,288 glyphs and a grade axis (GRAD) no
style here sets, and the page preloads the upright one ahead of everything
else. The Latin files hold what the site's text and most visitors' typing
need, with the weight and optical size axes untouched, so they draw the same.
The others hold every remaining character; their unicode-range in
app/globals.css means a browser fetches one only for text that needs it. The
italic is used for one word, so that word has a file of its own.

Prints the @font-face rules to paste into app/globals.css.

Usage: uv run --no-project --with fonttools --with brotli python \
    scripts/subset-fonts.py
"""
import hashlib
from io import BytesIO
from pathlib import Path
from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

root = Path(__file__).resolve().parents[1]
# Google Fonts' own "latin" range, with the arrows the interface uses.
LATIN = [
    (0x0000, 0x00FF), (0x0131, 0x0131), (0x0152, 0x0153), (0x02BB, 0x02BC),
    (0x02C6, 0x02C6), (0x02DA, 0x02DA), (0x02DC, 0x02DC), (0x0304, 0x0304),
    (0x0308, 0x0308), (0x0329, 0x0329), (0x2000, 0x206F), (0x20AC, 0x20AC),
    (0x2122, 0x2122), (0x2190, 0x2199), (0x2212, 0x2212), (0x2215, 0x2215),
    (0xFEFF, 0xFEFF), (0xFFFD, 0xFFFD),
]
# "Say hello.", over the contact form (app/terminal-experience.tsx).
ITALIC_WORD = 'hello.'
# What browsers apply by default, and the tabular figures the styles ask for.
FEATURES = ['kern', 'mark', 'mkmk', 'ccmp', 'locl', 'calt', 'liga', 'rlig', 'tnum']


def ranges(codes):
    runs = []
    for code in sorted(codes):
        if runs and code == runs[-1][1] + 1:
            runs[-1][1] = code
        else:
            runs.append([code, code])
    return ', '.join(
        f'U+{a:04X}' if a == b else f'U+{a:04X}-{b:04X}' for a, b in runs
    )


def write(source, name, style, codes):
    font = TTFont(source, recalcTimestamp=False)
    options = Options()
    options.layout_features = FEATURES
    options.notdef_outline = True
    options.name_IDs = ['*']
    subsetter = Subsetter(options)
    subsetter.populate(unicodes=codes)
    subsetter.subset(font)
    # Reopened, because the subsetter leaves tables the instancer can't read.
    plain = BytesIO()
    font.flavor = None
    font.save(plain)
    plain.seek(0)
    font = TTFont(plain, recalcTimestamp=False)
    font = instantiateVariableFont(font, {'GRAD': None})
    font.flavor = 'woff2'
    data = BytesIO()
    font.save(data)
    digest = hashlib.sha256(data.getvalue()).hexdigest()[:12]
    path = root / 'public/fonts' / f'google-sans-{name}-{digest}.woff2'
    path.write_bytes(data.getvalue())
    print(f"""/* {path.stat().st_size:,} bytes, {len(codes)} characters */
@font-face {{
  font-family: 'Google Sans';
  src: url('/fonts/{path.name}') format('woff2');
  font-weight: 400 700;
  font-style: {style};
  font-display: swap;
  unicode-range: {ranges(codes)};
}}""")


for style, label in (('normal', 'regular'), ('italic', 'italic')):
    [source] = (root / 'archive/fonts').glob(f'google-sans-{label}-*.woff2')
    have = set(TTFont(source).getBestCmap())
    latin = {c for c in have if any(a <= c <= b for a, b in LATIN)}
    write(source, f'{label}-ext', style, have - latin)
    write(source, f'{label}-latin', style, latin)
    if style == 'italic':
        # Last, so it is chosen over the Latin file for the letters it has.
        write(source, 'italic-hello', style, {ord(c) for c in ITALIC_WORD})
