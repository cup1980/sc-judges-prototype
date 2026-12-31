# オリンパス事件・日立事件：発明を表す電球と、会社に積み上がる硬貨、社員が受け取る小さな封筒と3枚の硬貨
import sys, math
import paper
from paper import *
out = sys.argv[1] if len(sys.argv) > 1 else "public/images/guide"
p = Paper("#d5e1e4")
p.grad("#c9dbe2", "#ece5d2")
p.glow(circ(728, 300, 300), 0.62, 80, (1, 0.95, 0.78))
# 会社の建物（奥）
def building(x, y, w, h, c, c2, cols, rows, win):
    p.sheet(rect(x, y, w, h, 3), c, z=7, thick=4, color2=c2)
    gx, gy = (w - 36) / cols, (h - 60) / rows
    p.sheet("".join(rect(round(x + 18 + i * gx + gx * .16, 1), round(y + 26 + j * gy, 1), round(gx * .68, 1), round(gy * .52, 1), 2) for i in range(cols) for j in range(rows)), win, z=1.2, thick=0, rim=0.04)
building(300, 236, 158, 400, "#a9bfca", "#93adbb", 4, 9, "#dfe8ea")
building(120, 150, 212, 490, "#8fabbb", "#7a99ac", 5, 11, "#e6ecea")
# 机
p.sheet(path("M-40,606C300,598 1100,598 1500,608L1500,900L-40,900Z"), "#e6cfa6", z=9, thick=5, color2="#d9bd8d")
for y, k in ((652, .15), (700, .13), (760, .12)):
    p.shade(path(f"M-20,{y}C380,{y - 8} 980,{y + 7} 1470,{y - 3}L1470,{y - 1}C980,{y + 9} 380,{y - 6} -20,{y + 2}Z"), k, 0.8)
# 積み上がる硬貨（左から右へ高くなる）
def stack(x, base, n, w=128, h=25):
    p.shade(f'<ellipse cx="{x + w / 2 + 12}" cy="{base + 4}" rx="{w * .66}" ry="13"/>', 0.5, 7)
    for i in range(n):
        dx = [0, 3, -2, 4, -3, 1, -4, 2][(i * 3 + n) % 8]
        y = base - (i + 1) * h
        p.sheet(rect(x + dx, y, w, h - 1.5, 7), "#e9ba50" if i % 2 else "#e0aa3c", z=3.2, thick=1.6, color2="#d39a2e")
        p.shade("".join(rect(x + dx + 12 + q * 9.6, y + 6, 2.4, h - 13) for q in range(11)), 0.20, 0.5)
stack(116, 668, 5)
stack(268, 676, 9)
stack(420, 684, 13)
# 光の筋（電球の周り）
cx, cy = 728, 292
rays = "".join(rot(a, cx, cy, rect(cx - 7, cy - (250 if i % 2 else 262), 14, 30 if i % 2 else 44, 7)) for i, a in enumerate(range(-90, 91, 15)))
p.sheet(rays, "#e7b24a", z=6, thick=2.5, color2="#dfa23a")
# 電球
p.shade(f'<ellipse cx="{cx + 16}" cy="640" rx="96" ry="16"/>', 0.55, 9)
bulb = f"M{cx - 70},484C{cx - 70},424 {cx - 176},388 {cx - 176},{cy}A176,176 0 1 1 {cx + 176},{cy}C{cx + 176},388 {cx + 70},424 {cx + 70},484Z"
p.sheet(path(bulb), "#fbe9b2", z=17, thick=8, color2="#f2cd6b", side="#c99a3e")
p.glow(circ(cx, cy + 6, 92), 0.75, 34, (1, 0.99, 0.9))
p.sheet(path(f"M{cx - 138},{cy - 14}C{cx - 136},{cy - 84} {cx - 88},{cy - 130} {cx - 30},{cy - 140}C{cx - 70},{cy - 116} {cx - 108},{cy - 76} {cx - 112},{cy - 8}C{cx - 116},{cy + 6} {cx - 136},{cy + 4} {cx - 138},{cy - 14}Z"), "#fffaf0", z=1.6, thick=0, rim=0.05)
# フィラメント
p.sheet(line(f"M{cx - 30},484L{cx - 46},{cy + 62}", 9) + line(f"M{cx + 30},484L{cx + 46},{cy + 62}", 9), "#3c5a80", z=5, thick=2.4)
p.sheet(line(f"M{cx - 46},{cy + 62}C{cx - 40},{cy + 8} {cx - 20},{cy + 8} {cx - 15},{cy + 44}C{cx - 10},{cy + 8} {cx + 10},{cy + 8} {cx + 15},{cy + 44}C{cx + 20},{cy + 8} {cx + 40},{cy + 8} {cx + 46},{cy + 62}", 11), "#c9785c", z=7, thick=3)
# 口金
p.sheet(path(f"M{cx - 34},584h68l-12,26q-4,8 -13,8h-18q-9,0 -13,-8Z"), "#24406b", z=6, thick=3)
for i, (w, y) in enumerate(((150, 480), (142, 507), (132, 534), (118, 561))):
    p.sheet(rect(cx - w / 2, y, w, 25, 11), "#d9d3c2" if i else "#24406b", z=6, thick=3, color2="#b9b19b" if i else "#1b3156")
# 社員の封筒
ex, ey, a = 1048, 408, 6
E = lambda b: rot(a, ex + 104, ey + 126, b)
p.shade(f'<ellipse cx="{ex + 124}" cy="{ey + 262}" rx="126" ry="13"/>', 0.45, 8)
p.sheet(E(rect(ex, ey, 208, 252, 5)), "#d8b382", z=13, thick=5, color2="#c79c66")
p.sheet(E(path(f"M{ex - 1},{ey}h210l-20,50q-3,7 -11,7h-148q-8,0 -11,-7Z")), "#c89c66", z=5, thick=2.6, color2="#bd8f58")
p.sheet(E(rect(ex + 42, ey + 92, 124, 104, 3)), "#f4ebd7", z=1.6, thick=0.8)
p.sheet(E(rect(ex + 60, ey + 116, 88, 9, 4) + rect(ex + 60, ey + 138, 62, 9, 4) + rect(ex + 60, ey + 160, 76, 9, 4)), "#8fa3b0", z=0.6, thick=0, rim=0.03)
# 3枚の硬貨
def coin(x, y, r, c, c2, hole=False):
    p.shade(f'<ellipse cx="{x + 5}" cy="{y + 7}" rx="{r * 1.02}" ry="{r * 1.0}"/>', 0.28, 5)
    p.sheet(ring(x, y, r, r * .22) if hole else circ(x, y, r), c, z=6, thick=3.2, color2=c2)
    p.sheet(ring(x, y, r * .80, r * .70), c2, z=0.9, thick=0, rim=0.08)
coin(1010, 704, 38, "#c98a62", "#b5744c")
coin(1112, 722, 38, "#e6bb58", "#cf9a35", hole=True)
coin(1214, 706, 42, "#dcdcd2", "#b9bbb3")
p.blinds(0.075, 7, -32, 64, 150, -240, 15)
p.save("furikaeri-shokumu-hatsumei", out)
