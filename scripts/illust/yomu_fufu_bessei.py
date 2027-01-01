# 夫婦別姓（2021年大法廷決定）：それぞれの姓を使うと書いた婚姻届。色の違う二人の名札と判子、両方に印の付いた四角、重なる二つの指輪
import sys, math
import paper
from paper import *
out = sys.argv[1] if len(sys.argv) > 1 else "public/images/guide"
NAVY, NAVY2, TERRA, TERRA2, RED = "#2b4a78", "#203a62", "#d18263", "#bd6c4e", "#c8503f"
p = Paper("#c4d8df")
p.grad("#cbdee4", "#b3ccd6")
# 左上の葉と花
def leaf(x, y, a, s, c, c2):
    g = lambda b: f'<g transform="translate({x} {y}) rotate({a}) scale({s})">{b}</g>'
    p.sheet(g(path("M0,0C16,-34 60,-44 104,-6C62,30 18,28 0,0Z")), c, z=7, thick=2.6, color2=c2)
    p.sheet(g(line("M8,-1C40,-8 66,-8 92,-5", 2.6)), "#e4efe4", z=0.5, thick=0, rim=0)
def sprig(pts, leaves):
    p.sheet(line(pts, 7), "#5f8674", z=5, thick=2)
    for l in leaves:
        leaf(*l)
G, G2, H, H2 = "#7fae97", "#659a82", "#578a78", "#467664"
sprig("M-20,250C70,236 150,180 214,92", ((20, 244, 48, 1.05, H, H2), (74, 222, -112, 1.0, G, G2), (104, 200, 30, 1.0, G, G2), (150, 160, -126, 0.92, H, H2), (170, 138, 12, 0.9, H, H2), (212, 94, -62, 0.86, G, G2)))
def flower(x, y, r, a0):
    p.sheet("".join(f'<ellipse cx="{x + r * .62 * math.cos(math.radians(a0 + i * 60)):.1f}" cy="{y + r * .62 * math.sin(math.radians(a0 + i * 60)):.1f}" rx="{r * .50}" ry="{r * .36}" transform="rotate({a0 + i * 60} {x + r * .62 * math.cos(math.radians(a0 + i * 60)):.1f} {y + r * .62 * math.sin(math.radians(a0 + i * 60)):.1f})"/>' for i in range(6)), "#fdf6e6", z=8, thick=3, color2="#f0e2c6")
    p.sheet(circ(x, y, r * .27), "#e6b54e", z=4, thick=2, color2="#d19c36")
flower(76, 92, 62, 10)
flower(168, 268, 46, 32)
# 左下の葉と花
sprig("M-20,640C40,664 90,706 128,764", ((26, 660, -66, 0.9, G, G2), (62, 688, 88, 0.95, H, H2), (96, 722, -52, 0.86, H, H2), (128, 764, 30, 0.8, G, G2)))
flower(56, 768, 40, 22)
# 婚姻届（2枚重ね）
F = lambda b: rot(-3, 660, 400, b)
p.sheet(rot(1.2, 660, 400, rect(304, 96, 716, 606, 5)), "#e9dcc1", z=9, thick=3)
p.sheet(F(rect(300, 88, 720, 612, 5)), "#fdf7e9", z=12, thick=4, color2="#f5ebd4")
p.sheet(F(rect(540, 120, 240, 26, 8)), NAVY, z=1.2, thick=0.8)
frame = "M336,174H984V664H336ZM660,174V664M336,324H984M336,430H984"
p.sheet(F(line(frame, 3.6, "butt")), "#9fb2bd", z=0.5, thick=0, rim=0)
# 二人の名札と、形の違う印影
for x, c, c2, w in ((362, NAVY, NAVY2, (112, 76)), (686, TERRA, TERRA2, (84, 118))):
    p.sheet(F(rect(x, 206, 196, 88, 11)), c, z=7, thick=3.6, color2=c2)
    p.sheet(F(rect(x + 28, 230, w[0], 14, 7) + rect(x + 28, 256, w[1], 14, 7)), "#fdf3de", z=0.8, thick=0, rim=0.04)
    p.sheet(F(ring(x + 242, 250, 34, 28)), RED, z=0.5, thick=0, rim=0)
p.sheet(F(line("M604,229V271M588,240H620M588,257H620", 5)), RED, z=0.4, thick=0, rim=0)
p.sheet(F(line("M912,235H944V266H912ZM928,235V266M912,250.5H944", 5)), RED, z=0.4, thick=0, rim=0)
# 記入欄
p.sheet(F("".join(rect(x, y, w, 11, 5) for x, y, w in ((362, 354, 250), (362, 386, 176), (686, 354, 214), (686, 386, 262), (362, 622, 236), (686, 622, 150)))), "#aebfc8", z=0.5, thick=0, rim=0.02)
# 両方に印の付いた四角
for x, c, c2 in ((376, NAVY, NAVY2), (700, TERRA, TERRA2)):
    p.sheet(F(rect(x, 474, 104, 104, 10)), "#fffdf6", z=3, thick=1.8)
    p.sheet(F(line(f"M{x + 5},479h94v94h-94Z", 7)), "#8299a8", z=0.6, thick=0, rim=0.03)
    p.sheet(F(path(f"M{x + 16},{520}L{x + 32},{505}L{x + 51},{527}L{x + 104},{454}L{x + 124},{468}L{x + 54},{562}Z")), c, z=8, thick=3.6, color2=c2)
    p.sheet(F(rect(x + 136, 506, 96, 13, 6) + rect(x + 136, 534, 66, 13, 6)), "#aebfc8", z=0.5, thick=0, rim=0.02)
# 2本の判子
def hanko(x, y, a, c, c2, mark):
    """机に寝かせた判子。左の丸い面に朱肉が付いている"""
    g = lambda b: rot(a, x, y, b)
    p.sheet(g(path(f"M{x - 104},{y - 36}H{x + 92}C{x + 124},{y - 36} {x + 124},{y + 36} {x + 92},{y + 36}H{x - 104}Z")), c, z=12, thick=4, color2=c2)
    p.shade(g(rect(x - 96, y + 12, 200, 20, 9)), 0.34, 6)
    p.sheet(g(rect(x - 70, y - 23, 156, 9, 4)), "#ffffff", z=0, thick=0, rim=0, tex=0, clip=np.full((PH, PW), 0.34, np.float32))
    p.sheet(g(f'<ellipse cx="{x - 104}" cy="{y}" rx="25" ry="36"/>'), "#f3dcc0", z=1.5, thick=1, rim=0.10)
    p.sheet(g(f'<ellipse cx="{x - 104}" cy="{y}" rx="19" ry="29"/>'), RED, z=0.5, thick=0, rim=0.04)
    p.sheet(g(f'<g transform="translate({x - 104} {y}) scale(0.62 1)">{line(mark, 4.5)}</g>'), "#f3dcc0", z=0.3, thick=0, rim=0)
hanko(1232, 160, 9, NAVY, NAVY2, "M0,-17V17M-13,-7H13M-13,7H13")
hanko(1246, 292, -7, TERRA, TERRA2, "M-13,-14H13V14H-13ZM0,-14V14M-13,0H13")
# 重なる二つの指輪（左の輪が、上の交点では右の輪の前に出る）
ax, ay, bx, by, R, r = 1086, 590, 1236, 556, 124, 94
def band(x, y, c, c2, hi):
    p.sheet(ring(x, y, R, r), c, z=10, thick=6, color2=c2)
    p.sheet(ring(x, y, R - 7, R - 13), hi, z=0, thick=0, rim=0, tex=0, clip=np.full((PH, PW), 0.60, np.float32))
    p.sheet(ring(x, y, r + 8, r + 5), c2, z=0, thick=0, rim=0, tex=0)
band(ax, ay, "#efc566", "#cf9a35", "#fbe7b0")
before = p.img.copy()
band(bx, by, "#e9e9e2", "#b4b9b8", "#ffffff")
# 交点：二つの円の中心から求め、上の1か所だけ左の輪を前に戻す
d = math.hypot(bx - ax, by - ay); h = math.sqrt(((R + r) / 2) ** 2 - (d / 2) ** 2)
ux, uy = (bx - ax) / d, (by - ay) / d
mx, my = (ax + bx) / 2 + uy * h, (ay + by) / 2 - ux * h
area = gaussian_filter(raster(circ(mx, my, 46)), 3 * SS)
p.shade(ring(ax + 6, ay + 8, R + 3, r - 3), 0.50, 5, clip=area * raster(ring(bx, by, R, r)))
m = (np.maximum(raster(ring(ax, ay, R, r)), raster(ring(ax + 2, ay + 4, R, r))) * area)[..., None]
p.img = p.img * (1 - m) + before * m
p.save("yomu-fufu-bessei-2021", out)
