# 中古ゲームソフト事件：中古店の棚に並ぶゲームソフトと、値札・コントローラー（実在の製品に似せない）
import sys, math
import paper
from paper import *
out = sys.argv[1] if len(sys.argv) > 1 else "public/images/guide"
p = Paper("#e8d9b8")
p.grad("#ead9b6", "#e0c89b")
# 棚の奥の壁と、上の棚板
p.sheet(rect(-40, 40, 1520, 420), "#caa978", z=0, thick=0, color2="#bd9a68")
p.shade(rect(-40, 34, 1520, 60), 0.45, 20)
p.sheet(rect(-40, -40, 1520, 84), "#a87b4c", z=14, thick=8, color2="#9a6e42")
# 箱のかたちのソフト（背の高さをそろえず、絵柄は風景や図形だけ）
def case(x, top, w, h, c, c2, art, tilt=0):
    cx0, cy0 = x + w / 2, top + h
    g = lambda b: rot(tilt, cx0, cy0, b) if tilt else b
    p.sheet(g(rect(x, top, w, h, 5)), c, z=11, thick=6, color2=c2)
    p.shade(g(rect(x + 13, top + 4, 2.4, h - 8)), 0.30, 0.8)
    m = raster(g(rect(x + 26, top + 18, w - 42, h - 62, 4)))
    p.sheet(g(rect(x + 26, top + 18, w - 42, h - 62, 4)), art[0], z=0, thick=0, color2=art[1], rim=0.02)
    for body, col, col2, z in art[2](x + 26, top + 18, w - 42, h - 62):
        p.sheet(g(body), col, z=z, thick=1.2 if z else 0, color2=col2, clip=m)
    p.shade(g(rect(x + 26, top + 18, w - 42, 5)), 0.28, 2.2, clip=m)
    p.sheet(g(rect(x + 26, top + h - 32, (w - 42) * .66, 10, 5)), "#f6efdd", z=1, thick=0.4)
def mount(x, y, w, h):
    return [(circ(x + w * .70, y + h * .28, w * .13), "#f0c35d", "#e8b347", 2),
            (path(f"M{x - 5},{y + h * .72}L{x + w * .34},{y + h * .34}L{x + w * .62},{y + h * .70}L{x + w * .78},{y + h * .54}L{x + w + 5},{y + h * .80}L{x + w + 5},{y + h + 9}L{x - 5},{y + h + 9}Z"), "#5f8f9c", "#4d7d8b", 4),
            (path(f"M{x - 5},{y + h * .86}C{x + w * .3},{y + h * .70} {x + w * .6},{y + h * .98} {x + w + 5},{y + h * .80}L{x + w + 5},{y + h + 9}L{x - 5},{y + h + 9}Z"), "#2f5876", "#264b68", 5)]
def road(x, y, w, h):
    return [(path(f"M{x - 5},{y + h * .50}C{x + w * .25},{y + h * .36} {x + w * .7},{y + h * .56} {x + w + 5},{y + h * .42}L{x + w + 5},{y + h + 9}L{x - 5},{y + h + 9}Z"), "#7ba383", "#648d6e", 4),
            (path(f"M{x + w * .47},{y + h * .49}L{x + w * .55},{y + h * .49}L{x + w * .92},{y + h + 9}L{x + w * .08},{y + h + 9}Z"), "#4a5566", "#3a4454", 1.5),
            ("".join(poly((x + w * (.508 - .012 * k), y + h * (.56 + .13 * k)), (x + w * (.512 + .012 * k), y + h * (.56 + .13 * k)), (x + w * (.516 + .016 * k), y + h * (.61 + .14 * k)), (x + w * (.504 - .016 * k), y + h * (.61 + .14 * k))) for k in range(4)), "#f6efdd", None, 0)]
def star(x, y, w, h):
    cx, cy = x + w * .5, y + h * .46
    pts = []
    for i in range(10):
        r = w * (.34 if i % 2 == 0 else .155); a = math.radians(-90 + 36 * i)
        pts.append((round(cx + r * math.cos(a), 1), round(cy + r * math.sin(a), 1)))
    return [(circ(cx, cy, w * .44), "#35507a", "#2b4468", 3), (poly(*pts), "#f0c35d", "#e5ad3f", 4)]
def castle(x, y, w, h):
    b = y + h + 6
    return [(circ(x + w * .26, y + h * .24, w * .12), "#f8f1de", None, 2),
            (path(f"M{x + w * .16},{b}L{x + w * .16},{y + h * .50}h{w * .08}v{h * .05}h{w * .06}v{-h * .05}h{w * .08}v{h * .12}h{w * .06}V{y + h * .32}h{w * .07}v{h * .05}h{w * .06}v{-h * .05}h{w * .07}v{h * .05}h{w * .06}v{-h * .05}h{w * .07}V{y + h * .60}h{w * .08}V{b}Z"), "#8a7aa0", "#75658c", 4),
            (path(f"M{x - 5},{y + h * .84}C{x + w * .3},{y + h * .74} {x + w * .7},{y + h * .92} {x + w + 5},{y + h * .78}L{x + w + 5},{b}L{x - 5},{b}Z"), "#4c6e63", "#3d5c52", 4)]
B = 450  # 棚板の高さ
case(62, B - 306, 214, 306, "#2f5482", "#274871", ("#cfe0e6", "#a9c8d4", mount))
case(300, B - 286, 200, 286, "#c9785c", "#b9674c", ("#f2dfb4", "#ecc98c", road))
case(940, B - 300, 210, 300, "#4f8f8b", "#427d79", ("#e9d3b3", "#dcb98d", castle))
case(1168, B - 280, 198, 280, "#e0a93b", "#d0982d", ("#dfe6df", "#b9ccc9", star), 0)
# 中央：開いたケースとディスク
p.sheet(rect(548, B - 292, 342, 292, 8), "#dfe4e2", z=12, thick=6, color2="#cdd5d5")
p.sheet(rect(564, B - 276, 310, 260, 6), "#b9c4c8", z=0, thick=0, color2="#a8b5bb", rim=0.03)
p.shade(rect(564, B - 276, 310, 14), 0.35, 6)
dx, dy = 719, B - 146
p.sheet(circ(dx, dy, 116), "#f4f1e6", z=9, thick=3, color2="#dfe0da", side="#8f9ba1")
disc = raster(circ(dx, dy, 113))
for a0, col in ((-62, "#bcd6df"), (-34, "#d8c7dd"), (-8, "#f1dcb0"), (118, "#bcd6df"), (146, "#d8c7dd"), (172, "#f1dcb0")):
    a, b = math.radians(a0), math.radians(a0 + 26)
    p.sheet(poly((dx, dy), (dx + 160 * math.cos(a), dy + 160 * math.sin(a)), (dx + 160 * math.cos(b), dy + 160 * math.sin(b))), col, z=0, thick=0, rim=0, clip=disc * 0.72)
p.shade(ring(dx, dy, 113, 111), 0.25, 0.7)
p.sheet(circ(dx, dy, 40), "#e9e6da", z=1.5, thick=0.6)
p.sheet(circ(dx, dy, 15), "#8f9ba1", z=0, thick=0, rim=0)
p.shade(ring(dx, dy, 16, 11), 0.4, 2)
# 棚板
p.sheet(rect(-40, B, 1520, 44), "#a87b4c", z=16, thick=9, color2="#96693e")
for y, k in ((B + 12, .18), (B + 27, .15)):
    p.shade(path(f"M-20,{y}C400,{y - 4} 1000,{y + 4} 1470,{y}L1470,{y + 1.6}C1000,{y + 5.6} 400,{y - 2.4} -20,{y + 1.6}Z"), k, 0.6)
# 値札（ひもで棚から下がる。金額は書かず、線だけ）
def tag(x, y, a, c, c2):
    g = lambda b: rot(a, x, y, b)
    p.sheet(line(f"M{x},{y - 34}C{x + 5},{y - 16} {x - 3},{y - 4} {x},{y + 12}", 3), "#6b4c2e", z=2, thick=0, rim=0)
    p.sheet(g(path(f"M{x - 26},{y + 6}L{x},{y - 14}L{x + 26},{y + 6}L{x + 26},{y + 92}Q{x + 26},{y + 98} {x + 20},{y + 98}L{x - 20},{y + 98}Q{x - 26},{y + 98} {x - 26},{y + 92}Z")), c, z=8, thick=3, color2=c2)
    p.sheet(g(circ(x, y + 7, 5.4)), "#7a5a38", z=0, thick=0, rim=0)
    p.sheet(g(rect(x - 15, y + 36, 30, 7, 3.5) + rect(x - 15, y + 52, 30, 7, 3.5) + rect(x - 15, y + 68, 19, 7, 3.5)), "#35507a", z=0.6, thick=0, rim=0)
tag(170, B + 44, -6, "#f8f1de", "#efe5cc")
tag(402, B + 44, 5, "#f0c35d", "#e5ad3f")
tag(1046, B + 44, -4, "#f0c35d", "#e5ad3f")
tag(1268, B + 44, 6, "#f8f1de", "#efe5cc")
# 手前の台とコントローラー（丸みのある汎用の形）
p.sheet(path("M-40,662C360,650 1080,650 1500,664L1500,900L-40,900Z"), "#d9bd8d", z=14, thick=6, color2="#c9a772")
cx, cy = 716, 632
p.shade(f'<ellipse cx="{cx + 14}" cy="{cy + 96}" rx="236" ry="26"/>', 0.45, 13)
p.sheet(line(f"M{cx},{cy - 58}C{cx - 4},{cy - 112} {cx + 122},{cy - 92} {cx + 214},{cy - 62}S{cx + 420},{cy + 12} {cx + 560},{cy - 8}S{cx + 760},{cy + 40} {cx + 800},{cy + 60}", 11), "#2c3a55", z=5, thick=3, rim=0.10)
body = f"M{cx - 128},{cy - 62}C{cx - 70},{cy - 74} {cx + 70},{cy - 74} {cx + 128},{cy - 62}C{cx + 196},{cy - 58} {cx + 232},{cy - 10} {cx + 246},{cy + 54}C{cx + 256},{cy + 104} {cx + 214},{cy + 126} {cx + 178},{cy + 94}C{cx + 150},{cy + 68} {cx + 128},{cy + 48} {cx + 92},{cy + 46}L{cx - 92},{cy + 46}C{cx - 128},{cy + 48} {cx - 150},{cy + 68} {cx - 178},{cy + 94}C{cx - 214},{cy + 126} {cx - 256},{cy + 104} {cx - 246},{cy + 54}C{cx - 232},{cy - 10} {cx - 196},{cy - 58} {cx - 128},{cy - 62}Z"
p.sheet(path(body), "#f4ecd9", z=15, thick=11, color2="#e2d5b9", side="#b8a98a")
p.sheet(circ(cx - 128, cy - 2, 47), "#e6dabf", z=0, thick=0, rim=0.05); p.shade(ring(cx - 128, cy - 2, 48, 45), 0.25, 1.2)
p.sheet(circ(cx + 128, cy - 2, 47), "#e6dabf", z=0, thick=0, rim=0.05); p.shade(ring(cx + 128, cy - 2, 48, 45), 0.25, 1.2)
p.sheet(path(f"M{cx - 141},{cy - 36}h26v21h21v26h-21v21h-26v-21h-21v-26h21Z"), "#2c3a55", z=4, thick=3.5, color2="#233049")
p.sheet(circ(cx + 108, cy + 12, 17), "#c9785c", z=4, thick=3.5)
p.sheet(circ(cx + 148, cy - 16, 17), "#4f8f8b", z=4, thick=3.5)
p.sheet(rot(-24, cx - 20, cy + 4, rect(cx - 36, cy - 2, 32, 12, 6)), "#8c98a2", z=2, thick=1.5)
p.sheet(rot(-24, cx + 24, cy + 4, rect(cx + 8, cy - 2, 32, 12, 6)), "#8c98a2", z=2, thick=1.5)
p.blinds(0.075, 7, -30, 60, 158, -260, 16)
p.save("furikaeri-chuko-game", out)
