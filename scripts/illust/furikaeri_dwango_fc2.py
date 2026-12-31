# ドワンゴ対FC2事件：動画の上を流れるコメントと、海の向こうに置かれたサーバー
import sys, math
import paper
from paper import *
out = sys.argv[1] if len(sys.argv) > 1 else "public/images/guide"
p = Paper("#cfe0e9")
p.grad("#bcd5e3", "#e6e7dc")
p.glow(circ(1180, 180, 200), 0.4, 80, (1, 0.96, 0.84))
for x, y, s in ((1022, 150, .68), (1300, 118, .9), (1130, 54, .46)):
    p.sheet(move(x, y, '<path d="M-130,22C-128,2 -96,-8 -74,2C-64,-26 -14,-34 6,-10C30,-28 74,-18 76,6C104,0 130,8 132,22Z"/>', s), "#f8f3e6", z=7, thick=2)
# 遠くの陸（サーバーのある国）
p.sheet(hills([(780, 520), (900, 476), (1010, 430), (1150, 452), (1290, 408), (1420, 440), (1520, 430)]), "#9fbccb", z=5, color2="#b9ced6")
p.sheet(hills([(880, 560), (980, 520), (1090, 492), (1230, 486), (1370, 498), (1520, 480)]), "#6f9a86", z=8, color2="#577f70")
# サーバー（3本の棚）
def server(x, y, w, h, c, c2):
    p.sheet(rect(x, y, w, h, 5), c, z=11, thick=7, color2=c2)
    n = int((h - 24) // 34)
    for i in range(n):
        yy = y + 14 + i * 34
        p.sheet(rect(x + 11, yy, w - 22, 25, 3), "#33507a", z=1.4, thick=1, color2="#2a4368", rim=0.08)
        p.sheet("".join(rect(x + 19 + k * 9, yy + 8, 4.4, 9, 1.6) for k in range(int((w - 62) // 9))), "#8fb0c8", z=0, thick=0, rim=0)
        p.sheet(circ(x + w - 22, yy + 12.5, 3.8), ("#f0c35d", "#7fc0ae", "#f0c35d")[i % 3], z=0.6, thick=0, rim=0)
        p.sheet(circ(x + w - 33, yy + 12.5, 3.8), ("#7fc0ae", "#7fc0ae", "#d9886d")[i % 3], z=0.6, thick=0, rim=0)
p.shade(f'<ellipse cx="1188" cy="506" rx="200" ry="14"/>', 0.35, 9)
server(1030, 286, 104, 214, "#24406b", "#1c3459")
server(1148, 238, 112, 262, "#2c4b79", "#223d66")
server(1274, 300, 100, 200, "#24406b", "#1c3459")
def pine(x, y, s): return move(x, y, '<path d="M0,-70L20,-38L12,-38L30,-12L18,-12L38,18L-38,18L-18,-12L-30,-12L-12,-38L-20,-38Z"/><rect x="-5" y="18" width="10" height="14"/>', s)
for x, y, s in ((984, 486, .72), (1010, 500, .56), (1406, 482, .74)):
    p.sheet(pine(x, y, s), "#3d6657", z=5, thick=2)
# 海
p.sheet(waves(538, 7, 160, 40), "#8fb6c6", z=7, color2="#7aa6ba")
p.sheet(waves(576, 10, 200, 120), "#6296b0", z=9, color2="#5088a4")
p.sheet(waves(622, 13, 240, 20), "#437c9b", z=10, color2="#36698a")
# 国境を表す点線（海の上の細い紙）
for i in range(9):
    p.sheet(rot(9, 846, 420, rect(842, 60 + i * 72, 9, 40, 4.5)), "#fbf6e8", z=5, thick=1.6)
# サーバーから届く帯と、プログラムのファイル
band = "M1034,372C968,352 930,300 868,300S760,352 700,350"
p.sheet(line(band, 17, "butt"), "#e0a93b", z=11, thick=3.5, color2="#d3972c", gdir="h")
def doc(x, y, a, c, s=1.0):
    g = lambda b: rot(a, x, y, move(x, y, b, s))
    p.sheet(g('<path d="M-30,-38L12,-38L30,-20L30,38L-30,38Z"/>'), c, z=11, thick=3.5)
    p.sheet(g('<path d="M12,-38L12,-20L30,-20Z"/>'), "#cbbd9c", z=1, thick=0, rim=0)
    p.sheet(g(rect(-19, -8, 38, 6, 3) + rect(-19, 5, 38, 6, 3) + rect(-19, 18, 24, 6, 3)), "#5f87a8", z=0, thick=0, rim=0)
doc(962, 334, 12, "#f8f1de", .92)
doc(792, 316, -10, "#f8f1de", .92)
# 手前の机
p.sheet(path("M-40,690C360,676 760,684 1010,712C1090,722 1130,760 1140,900L-40,900Z"), "#d9bd8d", z=14, thick=7, color2="#c7a570")
for y, k in ((736, .15), (776, .13)):
    p.shade(path(f"M-20,{y}C300,{y - 8} 700,{y + 2} 1010,{y + 12}L1010,{y + 14}C700,{y + 4} 300,{y - 6} -20,{y + 2}Z"), k, 0.8)
# 画面
sx, sy, sw, sh = 78, 118, 640, 432
p.shade(f'<ellipse cx="{sx + sw / 2 + 20}" cy="712" rx="230" ry="18"/>', 0.45, 12)
p.sheet(path(f"M{sx + sw / 2 - 56},{sy + sh}L{sx + sw / 2 + 56},{sy + sh}L{sx + sw / 2 + 76},{sy + sh + 126}L{sx + sw / 2 - 76},{sy + sh + 126}Z"), "#1f3358", z=9, thick=4, color2="#182a4a")
p.sheet(rect(sx + sw / 2 - 158, sy + sh + 118, 316, 26, 9), "#27406b", z=8, thick=7, color2="#1f3358")
p.sheet(rect(sx, sy, sw, sh, 18), "#27406b", z=17, thick=10, color2="#1c3157")
vx, vy, vw, vh = sx + 24, sy + 24, sw - 48, sh - 86
scr = raster(rect(vx, vy, vw, vh, 6))
p.sheet(rect(vx, vy, vw, vh, 6), "#f3dcae", z=0, thick=0, color2="#e9c3a0", rim=0)
p.sheet(circ(vx + 432, vy + 122, 50), "#f7efd9", z=4, thick=1.5, clip=scr)
p.sheet(hills([(vx - 20, vy + 250), (vx + 90, vy + 178), (vx + 210, vy + 236), (vx + 340, vy + 160), (vx + 470, vy + 232), (vx + 620, vy + 176)]), "#8fa9c0", z=4, thick=1.5, color2="#7896b0", clip=scr)
p.sheet(hills([(vx - 20, vy + 286), (vx + 130, vy + 236), (vx + 290, vy + 290), (vx + 450, vy + 238), (vx + 620, vy + 282)]), "#5f8a93", z=6, thick=1.5, color2="#4c7680", clip=scr)
p.sheet(hills([(vx - 20, vy + 318), (vx + 170, vy + 290), (vx + 370, vy + 326), (vx + 620, vy + 300)]), "#335a72", z=7, thick=1.5, color2="#294b61", clip=scr)
p.shade(path(f"M{vx - 40},{vy - 40}h{vw + 80}v{vh + 80}h{-vw - 80}ZM{vx},{vy}v{vh}h{vw}v{-vh}Z", 'fill-rule="evenodd"'), 0.5, 7, clip=scr)
# 流れるコメント（文字は入れない。長さの違う紙の帯）
for x, y, w, c in ((40, 34, 176, "#fffaf0"), (300, 26, 232, "#fffaf0"), (150, 82, 246, "#fffaf0"), (452, 78, 190, "#f0c35d"), (-46, 130, 200, "#fffaf0"), (226, 134, 150, "#d9886d"), (430, 140, 250, "#fffaf0"), (74, 186, 220, "#fffaf0"), (352, 194, 180, "#fffaf0")):
    p.sheet(rect(vx + x, vy + y, w, 27, 13.5), c, z=7, thick=2.6, clip=scr)
# 再生バー
by = vy + vh + 30
p.sheet(path(f"M{vx + 8},{by - 13}L{vx + 30},{by}L{vx + 8},{by + 13}Z"), "#f8f1de", z=1.4, thick=1)
p.sheet(rect(vx + 52, by - 4, vw - 66, 8, 4), "#6d88ab", z=0, thick=0, rim=0)
p.sheet(rect(vx + 52, by - 4, 250, 8, 4), "#e0a93b", z=0.6, thick=0, rim=0)
p.sheet(circ(vx + 302, by, 10), "#f8f1de", z=2, thick=1.6)
p.blinds(0.07, 7, -30, 60, 160, -260, 16)
p.save("furikaeri-dwango-fc2", out)
