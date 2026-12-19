# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow>=11,<13"]
# ///
"""Generate the app's offline PNG and maskable icons."""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
for name, size, maskable in [
    ("icon-192.png", 192, False),
    ("icon-512.png", 512, False),
    ("icon-maskable.png", 512, True),
]:
    image = Image.new("RGB", (size, size), "#101815")
    draw = ImageDraw.Draw(image)
    scale = size / 512
    inset = 20 if maskable else 0
    for x, top, bottom in [(130, 186, 326), (182, 152, 360), (330, 152, 360), (382, 186, 326)]:
        x = (x - 256) * (0.8 if maskable else 1) + 256
        top += inset
        bottom -= inset
        draw.line((int(x * scale), int(top * scale), int(x * scale), int(bottom * scale)), fill="#c5f277", width=max(1, int(36 * scale)))
        radius = 18 * scale
        for y in [top, bottom]:
            draw.ellipse((x * scale - radius, y * scale - radius, x * scale + radius, y * scale + radius), fill="#c5f277")
    draw.line((int(182 * scale), int(256 * scale), int(330 * scale), int(256 * scale)), fill="#c5f277", width=max(1, int(36 * scale)))
    image.save(ROOT / name, optimize=True)
