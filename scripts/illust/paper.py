"""切り絵（紙細工）風の挿絵を描く部品。

1枚の紙＝1つのSVG図形。影・紙の厚み・縁の光・紙の目を付けて、下から順に重ねる。
絵の中身は、記事ごとのファイル（furikaeri_bbs.py など）に書く。

使い方（リポジトリの一番上で）:
  python scripts/illust/furikaeri_bbs.py                 public/images/guide/ に 1440px と 640px の2枚を書く
  python scripts/illust/furikaeri_bbs.py /tmp            試し書き（出力先を変える）
必要なもの: numpy・scipy・Pillow と rsvg-convert（librsvg）。1枚10〜30秒。
描いたら src/guide-images.js に名前と説明文（alt）を足す。
"""
import subprocess, numpy as np
from io import BytesIO
from PIL import Image
from scipy.ndimage import gaussian_filter, shift as nshift, zoom

W, H, SS = 1440, 810, 2
PW, PH = W * SS, H * SS
rng = np.random.default_rng(7)
VIEW = [0, 0, 1440, 810]   # 構図の切り取り（x, y, 幅, 高さ）


def rgb(c):
    c = c.lstrip("#")
    return np.array([int(c[i:i + 2], 16) for i in (0, 2, 4)], np.float32) / 255


def raster(body):
    """SVGの中身（白で塗った図形）を 0〜1 のマスクにする"""
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{PW}" height="{PH}" viewBox="{VIEW[0]} {VIEW[1]} {VIEW[2]} {VIEW[3]}">'
           f'<g fill="#fff" stroke="none">{body}</g></svg>')
    p = subprocess.run(["rsvg-convert", "-w", str(PW), "-h", str(PH)], input=svg.encode(), capture_output=True, check=True)
    return np.asarray(Image.open(BytesIO(p.stdout)).convert("RGBA"), np.float32)[..., 3] / 255


def _noise():
    """紙の目。端がつながるように作る（どこから切り出しても継ぎ目が出ない）"""
    g = lambda sg: gaussian_filter(rng.standard_normal((PH, PW)).astype(np.float32), sg, mode="wrap")
    def z(a): return (a - a.mean()) / (a.std() + 1e-6)
    fine, mid, fib, fib2 = z(g(0.9)), z(g(2.6)), z(g((0.8, 7))), z(g((6, 0.8)))
    big = z(gaussian_filter(rng.standard_normal((PH // 10, PW // 10)).astype(np.float32), 8, mode="wrap"))
    big = zoom(big, 10, order=1, mode="grid-wrap", grid_mode=True)
    big = gaussian_filter(big, 6, mode="wrap")
    # 紙のこまかな凹凸に、左上から光が当たった見え方
    hgt = z(g(1.4)) + z(g(3.5)) * 1.2
    emb = z(np.roll(hgt, (1, 1), (0, 1)) - np.roll(hgt, (-1, -1), (0, 1)))
    return 0.30 * fine + 0.30 * mid + 0.32 * fib + 0.24 * fib2 + 0.42 * big + 0.75 * emb


NOISE = _noise()


class Paper:
    def __init__(self, base="#dfe8ee", tex=0.022):
        self.img = np.ones((PH, PW, 3), np.float32) * rgb(base)
        self._tex(np.ones((PH, PW), np.float32), tex)

    def _roll(self):
        return np.roll(NOISE, (int(rng.integers(PH)), int(rng.integers(PW))), (0, 1))

    def _tex(self, m, amt):
        self.img *= (1 + amt * self._roll() * m)[..., None]

    def grad(self, top, bottom, body=None, horizontal=False):
        """紙の色を上から下（左から右）へ変える"""
        n = PW if horizontal else PH
        t = np.linspace(0, 1, n, dtype=np.float32)
        t = t[None, :, None] if horizontal else t[:, None, None]
        col = rgb(top) * (1 - t) + rgb(bottom) * t
        m = raster(body) if body else np.ones((PH, PW), np.float32)
        self.img = self.img * (1 - m[..., None]) + col * m[..., None]
        self._tex(m, 0.022)

    def sheet(self, body, color, z=8, thick=2.5, color2=None, tex=0.026, shade=0.40, rim=0.16, side=None, gdir="v", clip=None, ao=0.30):
        """1枚の紙を重ねる。z＝下の紙からの高さ（影の長さ）、thick＝紙の厚み（px）、ao＝ふちの周りの薄暗がり"""
        M = raster(body)
        if clip is not None:
            M = M * clip
        ys, xs = np.where(M.max(1) > 0.004)[0], np.where(M.max(0) > 0.004)[0]
        if not len(ys):
            return M
        pad = int((z * 3.2 + thick + 12) * SS)
        y0, y1, x0, x1 = max(0, ys[0] - pad), min(PH, ys[-1] + pad), max(0, xs[0] - pad), min(PW, xs[-1] + pad)
        box = (slice(y0, y1), slice(x0, x1))
        m, img = M[box], self.img[box]
        cl = clip[box] if clip is not None else None
        dx, dy = 0.75, 1.0
        mv = lambda a, b: nshift(m, (a, b), order=1, mode="nearest")
        # 影（遠くまで伸びる柔らかい影・きわの濃い影・ふちの周りの薄暗がり）
        if z > 0:
            for s, k in ((gaussian_filter(mv(z * dy * SS, z * dx * SS), z * 0.62 * SS), shade),
                         (gaussian_filter(mv(z * 0.35 * dy * SS, z * 0.35 * dx * SS), max(1.2, z * 0.18) * SS), shade * 0.55),
                         (gaussian_filter(m, max(1.5, z * 0.75) * SS), ao)):
                s = s * k
                if cl is not None:
                    s = s * cl
                img = img * (1 - s[..., None] * (1 - np.array([0.10, 0.13, 0.24], np.float32)))
        c1, c2 = rgb(color), rgb(color2 or color)
        # 厚み（右下へずらした暗い側面）
        if thick:
            sc = rgb(side) if side else c1 * 0.66
            n = int(round(thick * SS))
            for i in range(n, 0, -1):
                e = mv(i, i * 0.55)
                if cl is not None:
                    e = e * cl
                img = img * (1 - e[..., None]) + sc * (0.86 + 0.14 * (1 - i / n)) * e[..., None]
        # 表の面
        if gdir == "v":
            t = np.clip((np.arange(y0, y1, dtype=np.float32) - ys[0]) / max(1, ys[-1] - ys[0]), 0, 1)[:, None, None]
        else:
            t = np.clip((np.arange(x0, x1, dtype=np.float32) - xs[0]) / max(1, xs[-1] - xs[0]), 0, 1)[None, :, None]
        face = (c1 * (1 - t) + c2 * t) * (1 + tex * self._roll()[box])[..., None]
        # 縁の光（左上）と、縁の沈み（右下）
        lo = np.clip(m - mv(1.6 * SS, 1.2 * SS), 0, 1)
        hi = np.clip(m - mv(-1.4 * SS, -1.0 * SS), 0, 1)
        face = face + (gaussian_filter(lo, 0.8 * SS) * rim)[..., None] - (gaussian_filter(hi, 0.9 * SS) * rim * 0.55)[..., None] * face
        self.img[box] = img * (1 - m[..., None]) + face * m[..., None]
        return M

    def shade(self, body, k=0.2, blur=14, col=(0.10, 0.13, 0.24), clip=None):
        """紙の上に落ちる柔らかい影"""
        s = gaussian_filter(raster(body), blur * SS) * k
        if clip is not None:
            s = s * clip
        self.img *= 1 - s[..., None] * (1 - np.array(col, np.float32))

    def glow(self, body, k=0.2, blur=30, col=(1.0, 0.95, 0.82)):
        s = (gaussian_filter(raster(body), blur * SS) * k)[..., None]
        self.img = self.img * (1 - s) + np.array(col, np.float32) * s

    def blinds(self, k=0.10, n=6, angle=-28, w=46, gap=92, x0=-200, blur=9, clip=None):
        """窓から差す光の縞"""
        bars = "".join(f'<rect x="{x0 + i * (w + gap)}" y="-900" width="{w}" height="2800"/>' for i in range(n))
        s = gaussian_filter(raster(f'<g transform="rotate({angle} 720 405)">{bars}</g>'), blur * SS) * k
        if clip is not None:
            s = s * clip
        self.img *= 1 - s[..., None] * (1 - np.array([0.16, 0.20, 0.34], np.float32))

    def save(self, slug, out):
        im = np.clip(self.img, 0, 1)
        yy, xx = np.mgrid[0:PH, 0:PW].astype(np.float32)
        light = 1.035 - 0.085 * ((xx / PW) * 0.55 + (yy / PH) * 0.45)
        r = np.hypot((xx - PW * 0.5) / PW, (yy - PH * 0.48) / PH)
        im = im * (light * (1 - 0.16 * np.clip(r - 0.36, 0, 1)))[..., None]
        a = Image.fromarray((np.clip(im, 0, 1) * 255 + 0.5).astype(np.uint8))
        big = a.resize((W, H), Image.LANCZOS)
        big.save(f"{out}/{slug}-1440.jpg", quality=86, optimize=True, progressive=True)
        big.resize((640, 360), Image.LANCZOS).save(f"{out}/{slug}-640.jpg", quality=84, optimize=True, progressive=True)
        return big


# ── 形の部品 ──
def circ(x, y, r): return f'<circle cx="{x}" cy="{y}" r="{r}"/>'
def ring(x, y, r1, r2):
    return (f'<path fill-rule="evenodd" d="M{x - r1},{y}a{r1},{r1} 0 1,0 {2 * r1},0a{r1},{r1} 0 1,0 {-2 * r1},0Z'
            f'M{x - r2},{y}a{r2},{r2} 0 1,0 {2 * r2},0a{r2},{r2} 0 1,0 {-2 * r2},0Z"/>')
def rect(x, y, w, h, r=0): return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}"/>'
def poly(*p): return '<polygon points="' + " ".join(f"{a},{b}" for a, b in p) + '"/>'
def path(d, extra=""): return f'<path d="{d}" {extra}/>'
def line(d, w, cap="round"): return f'<path d="{d}" fill="none" stroke="#fff" stroke-width="{w}" stroke-linecap="{cap}" stroke-linejoin="round"/>'
def rot(a, x, y, body): return f'<g transform="rotate({a} {x} {y})">{body}</g>'
def move(x, y, body, s=1): return f'<g transform="translate({x} {y}) scale({s})">{body}</g>'


def waves(y, amp, lam, ph, bottom=900):
    """波の形の紙"""
    x = -lam + ph
    d = f"M{x},{bottom}L{x},{y}"
    while x < W + lam:
        d += f"C{x + lam * .28},{y - amp} {x + lam * .46},{y - amp} {x + lam * .62},{y - amp * .15}S{x + lam * .9},{y + amp * .55} {x + lam},{y}"
        x += lam
    return path(d + f"L{x},{bottom}Z")


def hills(pts, bottom=900):
    """なめらかな山並み。pts＝頂点と谷の座標"""
    d = f"M{pts[0][0]},{bottom}L{pts[0][0]},{pts[0][1]}"
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        m = (x0 + x1) / 2
        d += f"C{m},{y0} {m},{y1} {x1},{y1}"
    return path(d + f"L{pts[-1][0]},{bottom}Z")
