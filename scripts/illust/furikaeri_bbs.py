# BBS事件：アルミホイールを積んで海を渡る貨物船（ホイールは特定の製品に似ない5本スポーク）
import sys, math
import paper
from paper import *
paper.VIEW[:] = [40, 24, 1360, 765]
out = sys.argv[1] if len(sys.argv) > 1 else "public/images/guide"
p = Paper("#efe3c9")
p.grad("#f1e4c6", "#d5e1e6")
p.glow(circ(1010, 250, 190), 0.55, 70, (1, 0.93, 0.74))
p.sheet(circ(1010, 236, 82), "#e9b64f", z=5, thick=2, color2="#e2a43c")
# 雲
for x, y, s in ((250, 128, 1.0), (640, 92, 0.72), (1260, 120, 0.9)):
    p.sheet(move(x, y, '<path d="M-130,22C-128,2 -96,-8 -74,2C-64,-26 -14,-34 6,-10C30,-28 74,-18 76,6C104,0 130,8 132,22Z"/>', s), "#f8f2e4", z=7, thick=2)
# 遠い山
p.sheet(hills([(-60, 420), (90, 318), (230, 392), (380, 330), (560, 430), (720, 455)]), "#a9bfca", z=5, color2="#c5d3d8")
p.sheet(hills([(760, 460), (900, 420), (1060, 345), (1180, 388), (1330, 300), (1500, 380)]), "#a9bfca", z=5, color2="#c5d3d8")
# 左の陸（海外の工場）
p.sheet(hills([(-60, 420), (60, 402), (190, 418), (300, 446), (400, 500), (460, 560)]), "#6f9a86", z=8, color2="#5a8474")
fx, fy = 62, 330
p.sheet(rect(fx + 168, fy - 62, 20, 130), "#c9785c", z=4, thick=2.5)
p.sheet(rect(fx + 200, fy - 40, 18, 110), "#c9785c", z=4, thick=2.5)
p.sheet(poly((fx, fy + 98), (fx, fy + 26), (fx + 46, fy), (fx + 46, fy + 26), (fx + 92, fy), (fx + 92, fy + 26), (fx + 138, fy), (fx + 138, fy + 26), (fx + 226, fy + 26), (fx + 226, fy + 98)), "#f0e6d0", z=6, thick=3.5)
for i in range(6):
    p.sheet(rect(fx + 16 + i * 34, fy + 50, 20, 24, 2), "#3c5a80", z=1.5, thick=0, rim=0.05)
# 右の陸（港町）
p.sheet(hills([(1010, 560), (1080, 500), (1180, 440), (1290, 418), (1400, 396), (1500, 410)]), "#6f9a86", z=8, color2="#5a8474")
for x, y, w, h, c in ((1196, 372, 46, 74, "#f0e6d0"), (1246, 342, 40, 96, "#dfe6e6"), (1290, 366, 54, 70, "#efd9b4"), (1348, 330, 44, 92, "#f0e6d0"), (1396, 356, 60, 60, "#dfe6e6")):
    p.sheet(rect(x, y, w, h), c, z=5, thick=3)
    for r in range(int((h - 16) // 20)):
        for k in range(int((w - 10) // 15)):
            p.sheet(rect(x + 8 + k * 15, y + 12 + r * 20, 7, 10), "#52708f", z=0, thick=0, rim=0)
def pine(x, y, s): return move(x, y, '<path d="M0,-70L20,-38L12,-38L30,-12L18,-12L38,18L-38,18L-18,-12L-30,-12L-12,-38L-20,-38Z"/><rect x="-5" y="18" width="10" height="14"/>', s)
for x, y, s in ((1150, 470, .8), (1112, 492, .66), (330, 432, .72), (362, 452, .6)):
    p.sheet(pine(x, y, s), "#3d6657", z=5, thick=2)
# 海（奥）
p.sheet(waves(498, 7, 150, 20), "#8fb6c6", z=6, color2="#7aa6ba")
p.sheet(waves(532, 10, 190, 90), "#6b9bb3", z=8, color2="#5c8ea8")
# 船
hx, hy = 330, 470
p.shade(f'<ellipse cx="725" cy="640" rx="420" ry="26"/>', 0.35, 18)
# 甲板の奥のコンテナ
cont = [(470, 398, "#c9785c"), (470, 450, "#4f8f8b"), (566, 450, "#e0a93b"), (566, 398, "#6b8fb0"), (850, 450, "#c9785c"), (850, 398, "#e8dcc2"), (946, 450, "#6b8fb0")]
for x, y, c in cont:
    p.sheet(rect(x, y, 92, 48, 2), c, z=5, thick=3.5)
    p.shade("".join(rect(x + 9 + k * 11.6, y + 6, 2.6, 36) for k in range(7)), 0.30, 0.5)
# 操舵室
p.sheet(rect(1062, 382, 96, 124, 3), "#f3ead6", z=7, thick=4.5)
p.sheet(rect(1050, 366, 120, 22, 3), "#24406b", z=5, thick=3)
for k in range(4):
    p.sheet(rect(1072 + k * 20.5, 404, 14, 18, 2), "#3c5a80", z=1.5, thick=0, rim=0.05)
p.sheet(rect(1072, 442, 76, 7, 2), "#c9785c", z=1.5, thick=0)
p.sheet(rect(1096, 306, 34, 62, 3), "#c9785c", z=5, thick=3.5)
p.sheet(rect(1096, 320, 34, 12), "#f3ead6", z=1, thick=0)
# ホイール（甲板の中央に大きく立てる）
cx, cy, R = 754, 372, 142
p.shade(f'<ellipse cx="{cx + 18}" cy="500" rx="120" ry="14"/>', 0.45, 9)
p.sheet(circ(cx, cy, R), "#26334f", z=15, thick=11, side="#141d33", color2="#1f2b45")
p.shade(ring(cx, cy, R - 8, R - 14), 0.35, 1.0)
p.shade(ring(cx, cy, R - 21, R - 25), 0.25, 0.8)
p.sheet(circ(cx, cy, 104), "#8f9fae", z=0, thick=0, color2="#6d7f91", rim=0.05)
p.shade(ring(cx, cy, 110, 88), 0.45, 7)
p.sheet(ring(cx, cy, 107, 91), "#efe8d8", z=6, thick=4.5, side="#9aa3a8", color2="#d9d6c9")
spokes = ""
for i in range(5):
    a = i * 72 - 90
    spokes += rot(a + 90, cx, cy, path(f"M{cx - 19},{cy}C{cx - 15},{cy - 40} {cx - 13},{cy - 66} {cx - 22},{cy - 96}L{cx + 22},{cy - 96}C{cx + 13},{cy - 66} {cx + 15},{cy - 40} {cx + 19},{cy}Z"))
p.sheet(spokes + circ(cx, cy, 33), "#f4eddd", z=9, thick=5, side="#9aa3a8", color2="#dfdacb")
p.sheet(circ(cx, cy, 19), "#d9d3c2", z=3, thick=2.5)
for i in range(5):
    a = math.radians(i * 72 - 54)
    p.sheet(circ(round(cx + 25.5 * math.cos(a), 1), round(cy + 25.5 * math.sin(a), 1), 3.6), "#52606f", z=0.8, thick=0, rim=0)
# 船体
p.sheet(path("M300,498L1196,498L1236,462L1258,462C1252,520 1222,584 1176,640L384,640C340,604 312,556 300,498Z"), "#24406b", z=11, thick=5, color2="#1b3156")
p.sheet(path("M306,520L1236,520L1230,534L310,534Z"), "#f3ead6", z=1.6, thick=0.6)
p.sheet(path("M352,602L1204,602L1176,640L384,640Z"), "#b9614a", z=0.8, thick=0)
for k in range(9):
    p.sheet(circ(440 + k * 74, 566, 8), "#a9c3d6", z=1.4, thick=0, rim=0.05)
# 手前の波
p.sheet(waves(612, 14, 230, 150), "#4c83a0", z=10, color2="#3f7593")
p.sheet(waves(662, 17, 270, 30), "#37698c", z=11, color2="#2d5b7e")
p.sheet(waves(716, 19, 310, 190), "#28517a", z=12, color2="#21466b")
p.sheet(waves(768, 18, 350, 70), "#1e3e66", z=12, color2="#183356")
p.blinds(0.07, 7, -30, 60, 150, -260, 16)
p.save("furikaeri-bbs", out)
