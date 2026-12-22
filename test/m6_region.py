# v3-M6 helper: region statistics of a screenshot (same thresholds as capture.mjs regionStats).
# usage: python m6_region.py <png> [x0 y0 x1 y1 ...]   (coordinates in 1280x720 reference space, scaled to the image)
import sys
from PIL import Image

REGIONS = {  # name: (x0, y0, x1, y1) in 1280x720 reference space
    'dash':    (420, 350, 860, 470),   # capture.mjs cockpit-framing band (darkRatio must stay > 0.5)
    'cluster': (420, 350, 860, 560),   # central instrument area (wheel + dials) — R1 brightness comparison
    'cabin':   (0, 300, 1280, 720),    # whole cabin (below the windshield)
    'upper':   (100, 220, 1180, 330),  # scene through the windshield (brightRatio > 0.3)
    'hood':    (300, 600, 980, 700),   # bonnet band (redRatio > 0.5)
    'window':  (100, 60, 1180, 300),   # outside view above the dash (near-white ratio must be ~0)
}

def stats(img, box):
    sx, sy = img.width / 1280, img.height / 720
    x0, y0, x1, y1 = [int(round(v * (sx if i % 2 == 0 else sy))) for i, v in enumerate(box)]
    x0, y0 = max(0, x0), max(0, y0); x1, y1 = min(img.width, x1), min(img.height, y1)
    px = img.convert('RGB').crop((x0, y0, x1, y1)).getdata()
    n = len(px); dark = bright = red = nearwhite = 0; s = 0
    for r, g, b in px:
        v = r + g + b; s += v
        if v < 180: dark += 1
        if v > 330: bright += 1
        if r > 90 and r > 1.6 * (g + b): red += 1
        if r > 235 and g > 235 and b > 235: nearwhite += 1
    return {'mean': round(s / n / 3, 1), 'darkRatio': round(dark / n, 3), 'brightRatio': round(bright / n, 3),
            'redRatio': round(red / n, 3), 'nearWhiteRatio': round(nearwhite / n, 5), 'px': [x0, y0, x1, y1]}

if __name__ == '__main__':
    img = Image.open(sys.argv[1])
    print(sys.argv[1], img.size)
    names = sys.argv[2:] or list(REGIONS)
    for name in names:
        box = REGIONS.get(name) or tuple(int(v) for v in name.split(','))
        print(f'  {name:8s} {stats(img, box)}')
