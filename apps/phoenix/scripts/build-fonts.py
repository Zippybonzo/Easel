"""Cuts the static fonts in crates/ui/assets/fonts from Google Fonts' variable ones.

    git clone --depth 1 --filter=blob:none --sparse https://github.com/google/fonts gf
    git -C gf sparse-checkout set ofl/inter ofl/jetbrainsmono
    pip install fonttools && python scripts/build-fonts.py gf/ofl

GPUI has no letter spacing, and one line of text has one font size. So two faces have the
difference built in: "Inter Tight Heading" is Inter set 1% tighter, as the web app sets titles and
headings, and "Inline Mono" is JetBrains Mono at 85%, as it sets code within a line. Both fonts
are under the SIL Open Font License with no reserved names.
"""

import sys
import warnings
from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

warnings.filterwarnings("ignore")
SOURCE = Path(sys.argv[1])
OUT = Path(__file__).parent.parent / "crates/ui/assets/fonts"

INTER = "inter/Inter[opsz,wght].ttf"
INTER_ITALIC = "inter/Inter-Italic[opsz,wght].ttf"
MONO = "jetbrainsmono/JetBrainsMono[wght].ttf"
WEIGHTS = {400: "Regular", 500: "Medium", 600: "SemiBold", 700: "Bold"}


def make(source, family, weight, file, italic=False, tracking=0.0, scale=1.0):
    font = TTFont(SOURCE / source)
    axes = {"wght": weight} | ({"opsz": 14} if "opsz" in source else {})
    font = instantiateVariableFont(font, axes)
    style = WEIGHTS[weight]
    if italic:
        style = "Italic" if weight == 400 else f"{style} Italic"

    names = font["name"]
    for name_id in (16, 17, 21, 22, 25):
        names.removeNames(nameID=name_id)
    postscript = f"{family.replace(' ', '')}-{style.replace(' ', '')}"
    for name_id, value in {
        1: family, 2: style, 4: f"{family} {style}", 6: postscript, 16: family, 17: style,
    }.items():
        names.setName(value, name_id, 3, 1, 0x409)
        names.setName(value, name_id, 1, 0, 0)

    os2 = font["OS/2"]
    os2.usWeightClass = weight
    bold, regular = weight == 700, weight == 400 and not italic
    os2.fsSelection = (os2.fsSelection & ~0b1100001) | italic | bold << 5 | regular << 6
    font["head"].macStyle = bold | italic << 1

    if tracking:
        delta = round(tracking * font["head"].unitsPerEm)
        advances = font["hmtx"].metrics
        for glyph, (advance, bearing) in advances.items():
            # Combining marks barely advance at all; leave those be.
            if advance > 100:
                advances[glyph] = (advance + delta, bearing)
    if scale != 1.0:
        # The same outlines on a bigger em come out smaller.
        font["head"].unitsPerEm = round(font["head"].unitsPerEm / scale)

    font.save(OUT / f"{file}.ttf")
    print(file)


for weight, style in WEIGHTS.items():
    make(INTER, "Inter", weight, f"Inter-{style}")
make(INTER_ITALIC, "Inter", 400, "Inter-Italic", italic=True)
make(INTER_ITALIC, "Inter", 700, "Inter-BoldItalic", italic=True)
for weight in (600, 700):
    make(INTER, "Inter Tight Heading", weight, f"InterTight-{WEIGHTS[weight]}", tracking=-0.01)
for weight in (400, 700):
    make(MONO, "JetBrains Mono", weight, f"JetBrainsMono-{WEIGHTS[weight]}")
    make(MONO, "Inline Mono", weight, f"InlineMono-{WEIGHTS[weight]}", scale=0.85)
