#!/usr/bin/env python3
"""
Generates display-font.ts (typeface.js data for THREE's Font / TextGeometry) from an
OpenType font. Dev tool only — not part of the runtime build. Requires fontTools:

    pip install --target /tmp/pylib fonttools
    PYTHONPATH=/tmp/pylib python3 runtime/src/three/fonts/make-font.py \
        /usr/share/fonts/opentype/inter/InterDisplay-Bold.otf runtime/src/three/fonts/display-font.ts

Coordinates are rescaled to 500 units/em and rounded. The glyph set is ASCII, Latin-1 and
common typographic punctuation. Accented letters are stored as base glyph + shared mark
outline + offset ("composites"/"marks", expanded at runtime by font.ts); characters outside
the set are mapped at runtime (accents stripped, else "?").
"""
import json
import sys
import unicodedata

from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.ttLib import TTFont

SRC, DST = sys.argv[1], sys.argv[2]
UNITS = 500  # 1/500 em is far below visible error at title sizes
EXTRA = "‘’‚“”„†‡•…‰‹›€™−–—→←↑↓★♥✓×÷°"
CODEPOINTS = list(range(0x20, 0x7F)) + list(range(0xA0, 0x100)) + [ord(c) for c in EXTRA]
ARITY = {"m": 1, "l": 1, "q": 2, "b": 3}

font = TTFont(SRC)
upm = font["head"].unitsPerEm
scale = UNITS / upm
cmap = font.getBestCmap()
glyph_set = font.getGlyphSet()
hmtx = font["hmtx"]


def outline(name):
    """Contours as lists of (op, [(x, y), ...]) in font units; typeface.js point order."""
    pen = DecomposingRecordingPen(glyph_set)
    glyph_set[name].draw(pen)
    result, cur = [], None
    for op, args in pen.value:
        if op == "moveTo":
            cur = [("m", [args[0]])]
            result.append(cur)
        elif op == "lineTo":
            cur.append(("l", [args[0]]))
        elif op == "curveTo":
            (c1, c2, end) = args
            cur.append(("b", [end, c1, c2]))  # typeface.js: end point first, then controls
        elif op == "qCurveTo":
            pts = list(args)
            for i in range(len(pts) - 1):
                c = pts[i]
                if i < len(pts) - 2:
                    e = ((pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2)
                else:
                    e = pts[-1]
                cur.append(("q", [e, c]))
    return result


def key(contour, dx=0, dy=0):
    return tuple((op, tuple((x + dx, y + dy) for x, y in pts)) for op, pts in contour)


def bbox_min(contours):
    xs = [p[0] for c in contours for _, pts in c for p in pts]
    ys = [p[1] for c in contours for _, pts in c for p in pts]
    return min(xs), min(ys)


def fmt(contours, dx=0, dy=0):
    toks = []
    for c in contours:
        for op, pts in c:
            toks.append(op)
            for x, y in pts:
                toks.append(str(int(round((x + dx) * scale))))
                toks.append(str(int(round((y + dy) * scale))))
    return " ".join(toks)


raw = {}
for cp in CODEPOINTS + [0x131]:
    name = cmap.get(cp)
    if name is not None:
        raw[chr(cp)] = (outline(name), hmtx[name][0])

glyphs, marks, mark_index, composites = {}, [], {}, {}
for ch, (contours, adv) in raw.items():
    base = unicodedata.normalize("NFD", ch)[0]
    if base in "ij" and ord(ch) >= 0xC0:
        base = "\u0131"  # accented i is built on the dotless i
    if base != ch and base in raw and ord(ch) >= 0xC0:
        keys = [key(c) for c in contours]
        rest = None
        if all(key(c) in keys for c in raw[base][0]):
            base_keys = {key(c) for c in raw[base][0]}
            rest = [c for c in contours if key(c) not in base_keys]
        if rest:
            ox, oy = bbox_min(rest)
            mark_key = tuple(key(c, -ox, -oy) for c in rest)
            if mark_key not in mark_index:
                mark_index[mark_key] = len(marks)
                marks.append(fmt(rest, -ox, -oy))
            composites[ch] = [base, mark_index[mark_key], int(round(ox * scale)), int(round(oy * scale)), int(round(adv * scale))]
            continue
    entry = {"ha": int(round(adv * scale)), "o": fmt(contours)}
    glyphs[ch] = entry

all_pts = [p for cs, _ in raw.values() for c in cs for _, pts in c for p in pts]
hhea, post, names = font["hhea"], font["post"], font["name"]
family = names.getDebugName(1) or "Display"
copyright_ = names.getDebugName(0) or ""
data = {
    "glyphs": glyphs,
    "marks": marks,
    "composites": composites,
    "familyName": family,
    "ascender": int(round(hhea.ascent * scale)),
    "descender": int(round(hhea.descent * scale)),
    "underlinePosition": int(round(post.underlinePosition * scale)),
    "underlineThickness": int(round(post.underlineThickness * scale)),
    "boundingBox": {
        "xMin": int(round(min(p[0] for p in all_pts) * scale)),
        "yMin": int(round(min(p[1] for p in all_pts) * scale)),
        "xMax": int(round(max(p[0] for p in all_pts) * scale)),
        "yMax": int(round(max(p[1] for p in all_pts) * scale)),
    },
    "resolution": UNITS,
    "original_font_information": {
        "copyright": copyright_,
        "license": "SIL Open Font License 1.1 (https://openfontlicense.org)",
        "source": "https://github.com/rsms/inter",
    },
}
text = json.dumps(data, separators=(",", ":"), ensure_ascii=False)
with open(DST, "w", encoding="utf-8") as f:
    f.write("/**\n")
    f.write(" * GENERATED by make-font.py — do not edit. typeface.js data for THREE.Font (text3d).\n")
    f.write(f" * Font: {family}. {copyright_}\n")
    f.write(" * Licensed under the SIL Open Font License 1.1 (https://openfontlicense.org).\n")
    f.write(" * Kept as a JSON string: JSON.parse of one large literal is faster than evaluating it as JS.\n")
    f.write(" */\n")
    f.write("export const DISPLAY_FONT_JSON = ")
    # Single-quoted JS string: the JSON's double quotes need no escaping.
    f.write("'" + text.replace("\\", "\\\\").replace("'", "\\'") + "'")
    f.write(";\n")
print(f"{len(glyphs)} glyphs + {len(composites)} composites ({len(marks)} marks), {len(text)} bytes JSON, upm {upm}")
