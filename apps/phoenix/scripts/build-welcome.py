"""Draws the welcome's words as outlines, into crates/settings/assets.

    python scripts/build-welcome.py "path/to/Inter[opsz,wght].ttf"

They're set in Inter's heaviest display cut, which nothing else uses, so the outlines of two lines
come with the app instead of a whole font. Inter is under the SIL Open Font License.
"""

import sys
from pathlib import Path

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

OUT = Path(__file__).parent.parent / "crates/settings/assets"
TRACKING = -0.028

font = instantiateVariableFont(TTFont(sys.argv[1]), {"wght": 900, "opsz": 32})
glyphs, names, em = font.getGlyphSet(), font.getBestCmap(), font["head"].unitsPerEm
scale = 100 / em
OUT.mkdir(parents=True, exist_ok=True)
for file, text in {"welcome-to": "Welcome to", "phoenix": "Phoenix"}.items():
    pen, x = SVGPathPen(glyphs, lambda v: f"{v:.2f}".rstrip("0").rstrip(".")), 0
    for letter in text:
        glyph = glyphs[names[ord(letter)]]
        glyph.draw(TransformPen(pen, (scale, 0, 0, -scale, x * scale, 76)))
        x += glyph.width + TRACKING * em
    width = (x - TRACKING * em) * scale
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width:.1f} 100"><path d="{pen.getCommands()}"/></svg>\n'
    (OUT / f"{file}.svg").write_text(svg)
    print(file, f"{width:.1f} x 100")
