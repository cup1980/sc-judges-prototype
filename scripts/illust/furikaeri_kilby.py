# キルビー事件：半導体の基板と大きなICチップの上に置かれた、真ん中で裂けた特許の証書（文字は入れない）
import sys, math
import paper
from paper import *
out = sys.argv[1] if len(sys.argv) > 1 else "public/images/guide"
p = Paper("#5f9b93", tex=0.03)
p.grad("#6ba69d", "#4b867f")
p.glow(circ(720, 380, 420), 0.22, 120, (0.93, 0.97, 0.9))
# 基板の配線（直線と45度の折れ線。端に丸い接点）
G, G2 = "#e6b54c", "#d59c33"
def trace(pts, w=11):
    d = "M" + "L".join(f"{x},{y}" for x, y in pts)
    p.sheet(line(d, w, "butt"), G, z=2.2, thick=1.4, color2=G2, rim=0.10)
def pad(x, y, r=19):
    p.sheet(ring(x, y, r, r * .42), G, z=3, thick=1.8, color2=G2, rim=0.12)
L, R, T, B = 398, 1042, 150, 668            # チップの左右上下
n = 8
ys = [round(T + 54 + i * (B - T - 108) / (n - 1), 1) for i in range(n)]
left = [(-40, -118), (96, -78), (40, -30), (186, -8), (-40, 14), (128, 40), (60, 86), (-40, 118)]
right = [(1330, -112), (1480, -70), (1252, -26), (1396, -6), (1480, 18), (1296, 46), (1480, 82), (1352, 120)]
for (x, dy), y in zip(left, ys):
    k = 300 - (abs(dy) * 0.2)
    yy = y + dy
    trace([(L - 30, y), (k, y), (k - abs(dy), yy), (x + (15 if x > 0 else 0), yy)])
    if x > 0: pad(x, yy)
for (x, dy), y in zip(right, ys):
    k = 1140 + (abs(dy) * 0.2)
    yy = y + dy
    trace([(R + 30, y), (k, y), (k + abs(dy), yy), (x - (15 if x < 1440 else 0), yy)])
    if x < 1440: pad(x, yy)
# 上下にのぞく小さな部品
def small(x, y, w, h, c, c2, a=0):
    b = lambda s: rot(a, x + w / 2, y + h / 2, s)
    p.sheet(b(rect(x - 16, y + h * .16, w + 32, h * .68, 3)), "#dcdcd2", z=3, thick=2, color2="#b9bbb3")
    p.sheet(b(rect(x, y, w, h, 5)), c, z=5, thick=3, color2=c2)
small(500, 44, 92, 46, "#c9785c", "#b5674c")
small(846, 44, 92, 46, "#f0e6d0", "#ddd0b2")
small(560, 736, 92, 44, "#f0e6d0", "#ddd0b2")
small(792, 736, 92, 44, "#c9785c", "#b5674c")
# チップの足
for y in ys:
    for x0, s in ((L, -1), (R, 1)):
        p.sheet(path(f"M{x0 - 6 * s},{y - 15}H{x0 + 46 * s}q{8 * s},0 {8 * s},8v14q0,8 {-8 * s},8H{x0 - 6 * s}Z"), "#e4e2d8", z=6, thick=3.4, color2="#b9bbb3")
# チップ本体
p.sheet(rect(L, T, R - L, B - T, 16), "#2b3a5a", z=17, thick=9, color2="#1d2944", side="#121a2e")
p.shade(path(f"M{L + 18},{T + 18}H{R - 18}V{B - 18}H{L + 18}ZM{L + 22},{T + 22}V{B - 22}H{R - 22}V{T + 22}Z", 'fill-rule="evenodd"'), 0.35, 1.0)
p.sheet(circ(L + 48, T + 46, 13), "#16203a", z=0, thick=0, rim=0.03)
# 裂けた証書（左右2枚。裂け目はぎざぎざ）
cx, cy, w, h = 720, 404, 470, 340
x0, x1, y0, y1 = cx - w / 2, cx + w / 2, cy - h / 2, cy + h / 2
zig = [(8, 0), (-14, 34), (10, 62), (-8, 96), (16, 128), (-12, 164), (8, 196), (-16, 232), (12, 262), (-6, 300), (6, 340)]
edge = [(cx + dx, y0 + dy) for dx, dy in zig]
lp = [(x0, y0)] + edge + [(x0, y1)]
rp = [(x1, y0)] + edge + [(x1, y1)]
PL = lambda b: f'<g transform="translate(-24 6) rotate(-6 {x0} {y1})">{b}</g>'
PR = lambda b: f'<g transform="translate(26 0) rotate(7 {x1} {y1})">{b}</g>'
clipL, clipR = raster(PL(poly(*lp))), raster(PR(poly(*rp)))
def cert(P, body_pts, clip):
    p.sheet(P(poly(*body_pts)), "#f8f0de", z=16, thick=4, color2="#eaddc1")
    fr = lambda i, t: f'<path fill-rule="evenodd" d="M{x0 + i},{y0 + i}H{x1 - i}V{y1 - i}H{x0 + i}ZM{x0 + i + t},{y0 + i + t}V{y1 - i - t}H{x1 - i - t}V{y0 + i + t}Z"/>'
    p.sheet(P(fr(18, 7)), "#d9a53a", z=0.7, thick=0.4, clip=clip, rim=0.05)
    p.sheet(P(fr(31, 2.4)), "#d9a53a", z=0, thick=0, clip=clip, rim=0)
    # 見出しと本文の帯（文字は入れない）
    p.sheet(P(rect(cx - 104, y0 + 58, 208, 22, 8)), "#24406b", z=0.9, thick=0.4, clip=clip, rim=0.05)
    p.sheet(P("".join(rect(cx - ww / 2, y0 + yy, ww, 9, 4) for ww, yy in ((300, 112), (340, 136), (316, 160), (250, 184)))), "#8fa3b0", z=0.4, thick=0, clip=clip, rim=0.03)
cert(PL, lp, clipL)
cert(PR, rp, clipR)
# 右の紙に付いた印章とリボン
sx, sy = cx + 118, y1 - 76
p.sheet(PR(poly((sx - 24, sy + 14), (sx - 40, sy + 92), (sx - 20, sy + 78), (sx - 4, sy + 94), (sx + 4, sy + 20))), "#b5674c", z=4, thick=2)
p.sheet(PR(poly((sx + 24, sy + 14), (sx + 40, sy + 92), (sx + 20, sy + 78), (sx + 4, sy + 94), (sx - 4, sy + 20))), "#b5674c", z=4, thick=2)
star = " ".join(f"{sx + (46 if i % 2 else 39) * math.cos(math.radians(i * 11.25)):.1f},{sy + (46 if i % 2 else 39) * math.sin(math.radians(i * 11.25)):.1f}" for i in range(32))
p.sheet(PR(f'<polygon points="{star}"/>'), "#cf7d60", z=6, thick=3, color2="#bd6a4e")
p.sheet(PR(ring(sx, sy, 29, 24)), "#f0d9b8", z=0.8, thick=0, rim=0.05)
p.blinds(0.075, 7, -30, 62, 150, -250, 16)
p.save("furikaeri-kilby", out)
