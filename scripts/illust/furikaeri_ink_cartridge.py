# インクカートリッジ事件：使い終わったカートリッジに、もう一度インクのしずくを入れる（特定の製品に似せない）
import sys, math
import paper
from paper import *
out = sys.argv[1] if len(sys.argv) > 1 else "public/images/guide"
p = Paper("#cfdfe8")
p.grad("#c6dae6", "#dfe6e4")
# 壁の紙（大きな丸い矢印の下地）
p.glow(circ(720, 330, 330), 0.35, 90, (1, 0.98, 0.92))
# 机
p.sheet(path("M-40,632C300,622 1100,622 1500,634L1500,900L-40,900Z"), "#e6cfa6", z=9, thick=5, color2="#d9bd8d")
for y, k in ((676, .16), (716, .13), (768, .12)):
    p.shade(path(f"M-20,{y}C380,{y - 8} 980,{y + 7} 1470,{y - 3}L1470,{y - 1}C980,{y + 9} 380,{y - 6} -20,{y + 2}Z"), k, 0.8)
# 循環を表す2本の矢印
cx, cy, R = 720, 336, 246
def arc(a0, a1, r=R, w=46, head=62):
    f = lambda a, q: (round(cx + q * math.cos(math.radians(a)), 1), round(cy + q * math.sin(math.radians(a)), 1))
    (x0, y0), (x1, y1) = f(a0, r + w / 2), f(a1, r + w / 2)
    (x2, y2), (x3, y3) = f(a1, r - w / 2), f(a0, r - w / 2)
    hx, hy = f(a1 + 25, r); ox, oy = f(a1, r + head); ix, iy = f(a1, r - head)
    big = 1 if a1 - a0 > 180 else 0
    return path(f"M{x0},{y0}A{r + w / 2},{r + w / 2} 0 {big} 1 {x1},{y1}L{ox},{oy}L{hx},{hy}L{ix},{iy}L{x2},{y2}A{r - w / 2},{r - w / 2} 0 {big} 0 {x3},{y3}Z")
p.sheet(arc(-166, -32), "#5f9b93", z=13, thick=6, color2="#4b867f")
p.sheet(arc(14, 148), "#e0a93b", z=13, thick=6, color2="#d3972c")


def cartridge(x, y, s, ink=None, big=False):
    """縦長の箱・インクの窓・下の注ぎ口・金色の端子。特定の製品には似せない"""
    w, h, d = 214 * s, 300 * s, 78 * s
    k = 40 * s                       # 上面と側面の奥行きの見え方
    n = lambda v: round(v * s, 1)
    # 机に落ちる影
    p.shade(f'<ellipse cx="{x + w / 2 + d * .55}" cy="{y + h + n(40)}" rx="{w * .72}" ry="{n(17)}"/>', 0.55, 9 * max(s, .6))
    # 注ぎ口
    p.sheet(path(f"M{x + n(74)},{y + h - 4}h{n(66)}v{n(22)}q0,{n(10)} {-n(12)},{n(10)}h{-n(42)}q{-n(12)},0 {-n(12)},{-n(10)}Z"), "#c4b798", z=4 * s, thick=2.5 * s, color2="#ab9d7c")
    # 右のつめ
    p.sheet(path(f"M{x + w + d - 4},{y + n(16)}h{n(16)}q{n(12)},0 {n(12)},{n(14)}v{n(86)}q0,{n(9)} {-n(9)},{n(9)}h{-n(4)}q{-n(7)},0 {-n(7)},{-n(8)}v{-n(66)}q0,{-n(8)} {-n(8)},{-n(8)}Z"), "#d8cbad", z=7 * s, thick=3 * s, color2="#c4b798")
    # 箱（側面・上面・前面）
    p.sheet(poly((x + w, y), (x + w + d, y - k), (x + w + d, y + h - k), (x + w, y + h)), "#cfc3a8", z=13 * s, thick=3 * s, color2="#b5a786", ao=0.22)
    p.sheet(poly((x, y), (x + d, y - k), (x + w + d, y - k), (x + w, y)), "#fcf6e8", z=0, thick=0, color2="#efe5cf")
    p.sheet(rect(x, y, w, h, 3), "#f4ebd7", z=0, thick=0, color2="#e8dcc1")
    p.shade(rect(x + w - 1.5, y, 3, h), 0.25, 1.2)
    p.shade(rect(x, y - 1, w, 2.2), 0.12, 1.0)
    # インクの窓（前面から側面まで続く細長い窓）
    wx, wy, ww, wh = x + n(24), y + n(30), w - n(48), n(138)
    win = raster(rect(wx, wy, ww, wh, n(12)))
    p.sheet(rect(wx, wy, ww, wh, n(12)), "#c3d5df", z=0, thick=0, color2="#b1c7d4", rim=0)
    if big:
        p.sheet(path(f"M{wx - 10},{wy + n(48)}C{wx + n(36)},{wy + n(32)} {wx + n(70)},{wy + n(62)} {wx + n(100)},{wy + n(48)}S{wx + n(150)},{wy + n(36)} {wx + ww + 10},{wy + n(50)}V{wy + wh + 10}H{wx - 10}Z"), "#4f7fa6", z=5, thick=0, color2="#3d6c95", clip=win)
        p.sheet(path(f"M{wx - 10},{wy + n(80)}C{wx + n(32)},{wy + n(94)} {wx + n(66)},{wy + n(68)} {wx + n(98)},{wy + n(80)}S{wx + n(148)},{wy + n(94)} {wx + ww + 10},{wy + n(78)}V{wy + wh + 10}H{wx - 10}Z"), "#28517f", z=7, thick=0, color2="#1c3a63", clip=win)
    else:
        p.sheet(rect(wx - 6, wy + wh - n(20), ww + 12, n(40)), ink, z=2, thick=0, rim=0.05, clip=win)
    p.shade(path(f"M{wx - 30},{wy - 30}h{ww + 60}v{wh + 60}h{-ww - 60}ZM{wx},{wy}v{wh}h{ww}v{-wh}Z", 'fill-rule="evenodd"'), 0.55, 6 * s, clip=win)
    # 下半分：しずくの印と色の帯（文字は入れない）
    c = ink or "#28517f"
    p.sheet(circ(x + n(54), y + n(222), n(27)), c, z=2.4 * s, thick=1.4 * s)
    p.sheet(move(x + n(54), y + n(204), '<path d="M0,0C6,11 13,19 13,28A13,13 0 0 1 -13,28C-13,19 -6,11 0,0Z"/>', s * .86), "#f4ebd7", z=0.8, thick=0)
    p.sheet(rect(x + n(98), y + n(203), n(92), n(12), n(6)), "#5f9b93", z=1.4 * s, thick=0.6 * s)
    p.sheet(rect(x + n(98), y + n(224), n(62), n(12), n(6)), "#c9785c", z=1.4 * s, thick=0.6 * s)
    # 金色の端子
    p.sheet(rect(x + n(98), y + n(250), n(92), n(28), n(4)), "#3f7a5e", z=1.6 * s, thick=0.8 * s, color2="#356a51")
    p.sheet("".join(rect(x + n(105 + q * 20.5), y + n(256), n(14), n(16), n(2)) for q in range(4)), "#e7b84e", z=0.6, thick=0, color2="#d9a53a", rim=0.06)
    return w, h, d, k


x, y = 592, 280
w, h, d, k = cartridge(x, y, 1.0, big=True)
# 上の穴
hx, hy = x + w / 2 + d / 2, y - k / 2
p.sheet(f'<ellipse cx="{hx}" cy="{hy}" rx="38" ry="12.5"/>', "#8f8468", z=0, thick=0, rim=0)
hole = raster(f'<ellipse cx="{hx}" cy="{hy}" rx="38" ry="12.5"/>')
p.sheet(f'<ellipse cx="{hx + 1.6}" cy="{hy + 4.4}" rx="38" ry="12.5"/>', "#22365a", z=0, thick=0, rim=0, clip=hole)
# 落ちてくるしずく
def drop(cx0, top, s): return move(cx0, top, '<path d="M0,0C16,30 38,58 38,88A38,38 0 0 1 -38,88C-38,58 -16,30 0,0Z"/>', s)
p.sheet(drop(hx, 130, 0.80), "#28517f", z=14, thick=5, color2="#1e3f6b")
p.sheet(move(hx, 130, '<path d="M-20,92C-23,76 -15,62 -8,52C-10,70 -12,82 -9,100C-14,101 -19,98 -20,92Z"/>', 0.80), "#8fb3cf", z=0, thick=0, rim=0)
# 手前：集められた使用済みのもの
cartridge(196, 520, 0.56, "#c9785c")
cartridge(330, 568, 0.50, "#e0a93b")
cartridge(1048, 540, 0.56, "#5f9b93")
p.blinds(0.085, 7, -32, 64, 150, -240, 15)
p.save("furikaeri-ink-cartridge", out)
