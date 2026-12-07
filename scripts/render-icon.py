"""Render the plugin's CT letter mark to PNG at the sizes the catalog and README need.

The artwork matches the Settings navigation icon: a C arc and a T in Claude's warm
accent on a dark tile. The arc is filled as one annular polygon rather than
stroked as a polyline, which keeps large sizes free of seams; everything renders
at 4x and downsamples, so edges and round caps stay clean.

usage: python render-icon.py <outDir>
"""
import math
import os
import sys

from PIL import Image, ImageDraw

BACKGROUND = (31, 36, 48)  # #1f2430
ACCENT = (217, 119, 87)  # #d97757

DESIGN = 64  # icon.svg's coordinate space
SUPERSAMPLE = 4

# The C in icon.svg: centre (30.3, 32.0), radius 9.9, stroke 7, gap centred on 0deg.
ARC_CENTER = (30.3, 32.0)
ARC_RADIUS = 9.9
ARC_STROKE = 7
ARC_FROM = 50
ARC_TO = 310
ARC_STEPS = 240

# The T: bar from x 38.4 to 51.6 at y 24.2, stem down to y 40.
BAR = ((38.4, 24.2), (51.6, 24.2))
STEM = ((45.0, 24.2), (45.0, 40.0))


def annular_polygon(center, radius, half_width, start_deg, end_deg, steps):
    cx, cy = center
    outer = radius + half_width
    inner = radius - half_width
    points = []
    for index in range(steps + 1):
        angle = math.radians(start_deg + (end_deg - start_deg) * index / steps)
        points.append((cx + outer * math.cos(angle), cy + outer * math.sin(angle)))
    for index in range(steps, -1, -1):
        angle = math.radians(start_deg + (end_deg - start_deg) * index / steps)
        points.append((cx + inner * math.cos(angle), cy + inner * math.sin(angle)))
    return points


def render(size):
    canvas = size * SUPERSAMPLE
    scale = canvas / DESIGN
    image = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)

    draw.rounded_rectangle(
        [0, 0, canvas - 1, canvas - 1], radius=14 * scale, fill=BACKGROUND + (255,)
    )

    half_width = ARC_STROKE / 2
    ring = annular_polygon(ARC_CENTER, ARC_RADIUS, half_width, ARC_FROM, ARC_TO, ARC_STEPS)
    draw.polygon([(x * scale, y * scale) for x, y in ring], fill=ACCENT + (255,))

    # Round caps at both arc ends, matching strokeLinecap="round".
    cap = half_width
    for angle_deg in (ARC_FROM, ARC_TO):
        angle = math.radians(angle_deg)
        cx = (ARC_CENTER[0] + ARC_RADIUS * math.cos(angle)) * scale
        cy = (ARC_CENTER[1] + ARC_RADIUS * math.sin(angle)) * scale
        r = cap * scale
        draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=ACCENT + (255,))

    for start, end in (BAR, STEM):
        x0, y0 = start[0] * scale, start[1] * scale
        x1, y1 = end[0] * scale, end[1] * scale
        draw.line([(x0, y0), (x1, y1)], fill=ACCENT + (255,), width=round(ARC_STROKE * scale))
        r = cap * scale
        for cx, cy in ((x0, y0), (x1, y1)):
            draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=ACCENT + (255,))

    return image.resize((size, size), Image.LANCZOS)


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else "assets"
    os.makedirs(out, exist_ok=True)
    for size in (180, 512):
        target = os.path.join(out, f"icon-{size}.png")
        render(size).save(target, "PNG", optimize=True)
        print(f"wrote {target} ({os.path.getsize(target)} bytes)")


if __name__ == "__main__":
    main()
