"""Relights the opening's daylight art for dusk and for night.

The tour's sky, its two drifting clouds and the Golden Gate sprites are one
picture by day. This repaints those same files, so the clouds, the horizon
and the bridge keep their places at every hour and nothing in the stylesheet
has to move. The light is worked out from the picture itself: how white a
pixel is says how much cloud is there, its brightness says how squarely that
cloud faces the light, and the blue gaps are where the eye sees down through
the deck.

Reads and writes public/images. Usage:
  uv run --no-project --with pillow --with numpy --with scipy \
    python scripts/make-sky-hours.py [output directory]
"""

import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

IMAGES = Path(__file__).resolve().parent.parent / "public/images"
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else IMAGES
HORIZON = 0.555  # Share of the photograph's height.
rng = np.random.default_rng(787)


def rgb(value):
    return np.array([int(value[i : i + 2], 16) for i in (1, 3, 5)]) / 255


def ramp(t, stops):
    """Colours at positions, blended smoothly; t is any array."""
    at = [s[0] for s in stops]
    colours = np.array([rgb(s[1]) for s in stops])
    return np.stack([np.interp(t, at, colours[:, c]) for c in range(3)], -1)


def smooth(low, high, x):
    t = np.clip((x - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    return a + (b - a) * (t[..., None] if np.ndim(t) else t)


def screen(a, b):
    return 1 - (1 - a) * (1 - b)


def load(name):
    image = Image.open(IMAGES / name)
    alpha = np.asarray(image.getchannel("A")) if image.mode == "RGBA" else None
    return np.asarray(image.convert("RGB")).astype(float) / 255, alpha


def save(pixels, name, alpha=None, quality=60):
    pixels = pixels * 255
    if alpha is None:
        # Noise under a level, so the long night gradients don't band.
        pixels = pixels + (rng.random(pixels.shape[:2]) - 0.5)[..., None] * 1.6
    else:
        pixels = pixels * (alpha > 0)[..., None]
    image = Image.fromarray(np.clip(pixels, 0, 255).round().astype(np.uint8))
    if alpha is None:
        image.save(OUT / f"{name}.jpg", quality=86, optimize=True, progressive=True)
    else:
        image.putalpha(Image.fromarray(alpha))
        image.save(OUT / f"{name}.png", optimize=True)
    image.save(OUT / f"{name}.avif", quality=quality)
    sizes = [
        (OUT / f"{name}{kind}").stat().st_size
        for kind in (".avif", ".jpg" if alpha is None else ".png")
    ]
    print(f"{name}: {image.size[0]}x{image.size[1]}, {sizes} bytes")
    return image


def noise(shape, scale, seed):
    field = gaussian_filter(np.random.default_rng(seed).random(shape), scale)
    return (field - field.min()) / (field.max() - field.min())


sky, _ = load("cruise-sky.jpg")
height, width = sky.shape[:2]
y, x = np.mgrid[0:height, 0:width]
v, u = y / height, x / width
light = sky @ np.array([0.2126, 0.7152, 0.0722])
blue = sky[..., 2] - sky[..., 0]
above = 1 - smooth(HORIZON - 0.012, HORIZON + 0.012, v)

# Cirrus: how much whiter a pixel is than the clear sky on its own row.
clear = np.array([np.percentile(row, 88) for row in blue])
clear = gaussian_filter(np.maximum(clear, 0.05), 20)
cirrus = np.clip(1 - blue / clear[:, None], 0, 1) ** 1.25 * smooth(0, 0.05, clear[:, None])
# The deck: its broad light and shade, with the billows' detail kept.
broad = gaussian_filter(light, 26)
detail = light - broad
deck = np.clip(0.5 + (broad - 0.72) * 1.5 + detail * 2.1, 0, 1)
gaps = smooth(0.16, 0.36, gaussian_filter(blue, 5)) * (1 - above)
far = 1 - smooth(HORIZON, 0.80, v)  # Haze over the distant deck.


def dusk():
    # The sun has just gone, low on the right, where the photograph's own
    # warm light comes from.
    toward = smooth(0.15, 1.0, u)
    away = ramp(v / HORIZON, [(0, "#1f3157"), (0.45, "#44537f"), (0.78, "#6f6485"), (1, "#956f80")])
    near = ramp(v / HORIZON, [(0, "#2c3b62"), (0.45, "#6d6485"), (0.78, "#c57f70"), (1, "#f0a061")])
    air = mix(away, near, toward)
    glow = np.exp(-(((u - 0.97) / 0.34) ** 2 + ((v - HORIZON) / 0.15) ** 2))
    air = screen(air, glow[..., None] * rgb("#ff8f3c") * 0.68)
    streak = mix(ramp(v / HORIZON, [(0, "#94809c"), (0.6, "#c48d8c"), (1, "#e2a582")]), rgb("#ffb27a"), toward * 0.5)
    top = mix(air, streak, np.clip(cirrus * 0.85, 0, 1))
    shade = mix(rgb("#2c3557"), rgb("#4a4062"), toward)
    lit = mix(rgb("#a98a9f"), rgb("#f4ab85"), toward)
    low = mix(shade, lit, smooth(0.12, 0.98, deck))
    low = mix(low, rgb("#26345a"), gaps * 0.62)
    low = mix(low, mix(rgb("#8d6d80"), rgb("#eaa074"), toward), far * 0.62)
    # The nearest cloud falls into shadow, which seats the controls over it.
    low = low * (1 - 0.3 * smooth(0.72, 1.0, v))[..., None]
    return mix(low, top, above)


def night():
    # A clear night over the marine layer: the Moon's side is the right, as
    # the sun's was, and the city glows up through the deck.
    moon = smooth(0.1, 1.0, u)
    air = ramp(v / HORIZON, [(0, "#050a18"), (0.5, "#0b1630"), (0.85, "#17264a"), (1, "#263457")])
    glow = np.exp(-(((u - 0.30) / 0.42) ** 2 + ((v - HORIZON - 0.01) / 0.085) ** 2))
    air = screen(air, glow[..., None] * rgb("#8a5a3c") * 0.42)
    top = mix(air, rgb("#35446b"), np.clip(cirrus * 0.42, 0, 1))
    # Stars, thinning toward the horizon and behind the cirrus.
    count = 1500
    field = np.zeros((height, width))
    for sy, sx, power in zip(
        rng.random(count) ** 1.25 * HORIZON * height,
        rng.random(count) * width,
        rng.pareto(2.6, count),
    ):
        field[int(sy), int(sx)] += min(0.16 + power * 0.32, 2.6)
    stars = gaussian_filter(field, 0.62) * 2.5 + gaussian_filter(field, 1.5) * 1.7
    stars *= (1 - smooth(0.62, 1.0, v / HORIZON)) * (1 - np.clip(cirrus * 1.4, 0, 1))
    top = screen(top, np.clip(stars, 0, 1)[..., None] * rgb("#dfe8ff"))

    shade = rgb("#0a1226")
    lit = mix(rgb("#3f4f74"), rgb("#7c8db3"), moon)
    low = mix(shade, lit, smooth(0.2, 1.0, deck) ** 1.25)
    low = mix(low, rgb("#070d1d"), gaps * 0.6)
    low = mix(low, mix(rgb("#33405f"), rgb("#3a496f"), moon), far * 0.55)
    # The city under the deck, on the left around the bridge: streets of
    # lights through the breaks, smaller and closer together with distance,
    # and their glow on the undersides of the cloud beside them.
    city = np.exp(-(((u - 0.26) / 0.30) ** 2 + ((v - 0.76) / 0.16) ** 2))
    breaks = smooth(0.35, 0.95, gaussian_filter(gaps, 4))
    blocks = 0.25 + 0.75 * smooth(0.35, 0.7, noise((height, width), 20, 28))
    spill = city * (0.16 + 0.84 * gaussian_filter(breaks * blocks, 9))
    low = screen(low, spill[..., None] * rgb("#ff9d52") * 0.34)
    lamps = np.zeros((height, width, 3))
    tints = [rgb("#ffb066"), rgb("#ffc98a"), rgb("#ffe6c4"), rgb("#cfe0ff")]
    count = 26000
    rows = HORIZON + 0.06 + (rng.random(count) ** 1.5) * 0.36
    cols = rng.random(count) * 0.75
    for lv, lu, power, tint in zip(
        rows, cols, rng.pareto(2.4, count), rng.choice(4, count, p=[0.45, 0.3, 0.17, 0.08])
    ):
        # Along streets: rows and columns drawn toward a skewed grid.
        near = (lv - HORIZON) / 0.42
        step = 0.006 + 0.02 * near
        lv = HORIZON + round((lv - HORIZON) / step + rng.normal(0, 0.16)) * step + lu * 0.03
        iy, ix = int(lv * height), int(lu * width)
        if not (0 <= iy < height and 0 <= ix < width):
            continue
        reach = city[iy, ix] * breaks[iy, ix] * blocks[iy, ix]
        lamps[iy, ix] += tints[tint] * reach * min(0.35 + power * 0.5, 3)
    points = np.stack(
        [gaussian_filter(lamps[..., c], 0.75) * 3.2 + gaussian_filter(lamps[..., c], 5) * 9 for c in range(3)], -1
    )
    low = screen(low, np.clip(points, 0, 1))
    low = low * (1 - 0.38 * smooth(0.74, 1.0, v))[..., None]
    return mix(low, top, above)


def cloud(shade, lit, edge):
    pixels, alpha = load("cloud-sprite.png")
    tone = pixels @ np.array([0.2126, 0.7152, 0.0722])
    wide = gaussian_filter(tone * (alpha > 8), 22) / np.maximum(gaussian_filter((alpha > 8) * 1.0, 22), 1e-3)
    facing = np.clip(0.5 + (wide - 0.72) * 1.3 + (tone - wide) * 2.0, 0, 1)
    across = np.linspace(0, 1, pixels.shape[1])[None, :] * np.ones(pixels.shape[:1])[:, None]
    painted = mix(rgb(shade), mix(rgb(lit), rgb(edge), smooth(0.2, 1, across)), smooth(0.15, 1.0, facing))
    return painted, alpha


def bridge(name, dark, bright, haze, haze_amount, lamps):
    pixels, alpha = load(name)
    tone = pixels @ np.array([0.2126, 0.7152, 0.0722])
    solid = alpha > 60
    low, high = np.percentile(tone[solid], [3, 97])
    painted = mix(rgb(dark), rgb(bright), np.clip((tone - low) / (high - low), 0, 1))
    painted = mix(painted, rgb(haze), haze_amount)
    if lamps:
        rows = np.linspace(0, 1, pixels.shape[0])[:, None] * np.ones(pixels.shape[1])
        # Floodlights from the roadway: warmer and brighter toward the deck.
        painted = screen(painted, (smooth(0.0, 0.75, rows) * 0.36)[..., None] * rgb("#ff8a48"))
    return painted, alpha


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    small = []
    for hour, paint in (("dusk", dusk), ("night", night)):
        image = save(paint(), f"cruise-sky-{hour}", quality=62)
        small.append((hour, image.resize((24, 14), Image.LANCZOS)))
    for hour, look in (
        ("dusk", ("#4a4466", "#c391a0", "#f6b08c")),
        ("night", ("#0f1930", "#4d5d84", "#8494ba")),
    ):
        painted, alpha = cloud(*look)
        save(painted, f"cloud-sprite-{hour}", alpha)
    for name in ("golden-gate", "golden-gate-portrait"):
        for hour, look in (
            ("dusk", ("#3d2136", "#b5564a", "#7c5a70", 0.18, False)),
            ("night", ("#1b1220", "#7a3330", "#1a2340", 0.12, True)),
        ):
            painted, alpha = bridge(f"{name}.png", *look)
            save(painted, f"{name}-{hour}", alpha)
    # The blurred stand-ins the stylesheet carries inline.
    import base64
    import io

    for hour, image in small:
        data = io.BytesIO()
        image.save(data, "WEBP", quality=50)
        print(hour, "data:image/webp;base64," + base64.b64encode(data.getvalue()).decode())
