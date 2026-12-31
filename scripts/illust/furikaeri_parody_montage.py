# パロディ・モンタージュ事件：湖の写真に大きな金魚の切り抜きを重ねるコラージュと、はさみ
# （実際の作品＝雪山のスキーヤーとタイヤの構図には似せない。図柄はまったく別のものにする）
import sys, math
import paper
from paper import *
out = sys.argv[1] if len(sys.argv) > 1 else "public/images/guide"
p = Paper("#d9bd8d", tex=0.03)
p.grad("#ead7b2", "#d6b987")
for y, k in ((118, .12), (270, .10), (428, .11), (584, .10), (730, .12)):
    p.shade(path(f"M-20,{y}C380,{y - 6} 980,{y + 8} 1470,{y - 2}L1470,{y + 1}C980,{y + 11} 380,{y - 3} -20,{y + 3}Z"), k, 0.9)

# 金魚の形（切り抜きと、雑誌に残った穴の両方に使う）
BODY = "M-150,6C-138,-62 -62,-104 24,-92C84,-84 124,-52 142,-14C152,2 150,18 138,28C112,66 60,92 2,92C-66,92 -128,58 -150,6Z"
TAIL = "M-128,2C-168,-34 -214,-92 -262,-96C-286,-96 -286,-66 -270,-44C-256,-24 -240,-10 -236,4C-242,22 -262,40 -274,64C-286,92 -276,112 -254,108C-210,100 -166,44 -128,14Z"
FIN = "M-34,-84C-28,-126 8,-150 54,-142C70,-138 70,-122 58,-112C44,-102 36,-94 34,-84Z"
FIN2 = "M-14,84C-34,112 -34,136 -14,146C6,150 24,122 34,86Z"
FISH = path(BODY) + path(TAIL) + path(FIN) + path(FIN2)

# 左下：魚を切り抜いたあとの雑誌のページ
mx, my, ma = 214, 560, -13
M = lambda b: rot(ma, mx, my, b)
page = raster(M(rect(mx - 196, my - 236, 392, 500, 3)))
p.sheet(M(rect(mx - 182, my - 226, 392, 500, 3)), "#dfe6e6", z=9, thick=3, color2="#cfd9da")
hole = M(move(mx + 34, my - 28, FISH, 0.60))
hmask = raster(hole)
p.sheet(M(rect(mx - 196, my - 236, 392, 500, 3)) , "#f4ebd7", z=5, thick=2.5, color2="#e8dcc1")
p.sheet(M(rect(mx - 172, my - 206, 344, 270, 3)), "#8fb6c6", z=0.6, thick=0, color2="#6b9bb3", rim=0.03)
p.sheet(M("".join(line(f"M{mx - 172 + a},{my - 206 + b}q18,-10 36,0t36,0", 4) for a, b in ((22, 40), (232, 26), (252, 238)))), "#b7d0da", z=0.4, thick=0, rim=0)
p.sheet(M("".join(rect(mx - 172, my + 92 + i * 26, ww, 9, 4) for i, ww in enumerate((344, 318, 336, 240)))), "#a9b7bd", z=0.4, thick=0, rim=0.02)
p.sheet(hole, "#dfe6e6", z=0, thick=0, rim=0)
s = gaussian_filter(np.clip(1 - nshift(hmask, (9 * SS, 7 * SS), order=1), 0, 1) * 1.0, 5 * SS) * hmask * 0.55
p.img *= 1 - s[..., None] * (1 - np.array([0.10, 0.13, 0.24], np.float32))

# 中央：湖の写真（白いふちのある印画紙）
fx, fy, fw, fh, fa = 372, 128, 700, 506, 3.5
F = lambda b: rot(fa, fx + fw / 2, fy + fh / 2, b)
p.sheet(F(rect(fx, fy, fw, fh, 4)), "#fbf6ea", z=14, thick=4, color2="#f0e8d6")
ix, iy, iw, ih = fx + 30, fy + 30, fw - 60, fh - 60
pic = raster(F(rect(ix, iy, iw, ih)))
p.sheet(F(rect(ix, iy, iw, ih)), "#cfe0e4", z=0, thick=0, color2="#f3e3c2", rim=0, clip=pic)
p.sheet(F(circ(ix + 74, iy + 74, 36)), "#e9b64f", z=2.5, thick=1, clip=pic)
def hill(pts, c, c2, z=3):
    p.sheet(F(hills(pts, iy + ih + 60)), c, z=z, thick=1.2, color2=c2, clip=pic)
b = iy + 250
hill([(ix - 40, b - 14), (ix + 90, b - 70), (ix + 210, b - 26), (ix + 330, b - 88), (ix + 470, b - 30), (ix + 590, b - 76), (ix + 700, b - 34)], "#a9bfca", "#c5d3d8")
hill([(ix - 40, b + 6), (ix + 120, b - 22), (ix + 260, b + 14), (ix + 440, b - 8), (ix + 580, b - 34), (ix + 700, b + 2)], "#6f9a86", "#5a8474")
def wave(y, c, c2, ph):
    x0, d = ix - 60, ""
    d = f"M{x0},{iy + ih + 60}L{x0},{y}"
    x = x0
    while x < ix + iw + 80:
        d += f"q22,{-7 + ph} 44,0t44,0"; x += 88
    p.sheet(F(path(d + f"L{x},{iy + ih + 60}Z")), c, z=3, thick=1.2, color2=c2, clip=pic)
wave(b + 34, "#8fb6c6", "#7aa6ba", 0)
wave(b + 84, "#6b9bb3", "#5c8ea8", 1)
wave(b + 138, "#4c83a0", "#3f7593", -1)
# 小さなヨット
bx, by = 0, 0
B = lambda body: F(move(ix + 566, b + 128, body, 0.78))
p.sheet(B(path(f"M{bx - 40},{by}h84q-8,24 -26,24h-34q-18,0 -24,-24Z")), "#c9785c", z=3, thick=1.4, clip=pic)
p.sheet(B(path(f"M{bx + 2},{by - 94}L{bx + 2},{by - 6}L{bx - 34},{by - 6}Z") + path(f"M{bx + 9},{by - 80}C{bx + 34},{by - 56} {bx + 42},{by - 32} {bx + 44},{by - 6}H{bx + 9}Z")), "#fbf6ea", z=3, thick=1.4, clip=pic)

# 重ねる金魚（切り抜き。白いふちが残っている）
gx, gy, gs, ga = 846, 318, 1.30, -9
Q = lambda body: f'<g transform="translate({gx} {gy}) rotate({ga}) scale({gs})">{body}</g>'
st = lambda d: f'<path d="{d}" stroke="#fff" stroke-width="22" stroke-linejoin="round"/>'
p.sheet(Q("".join(st(d) for d in (BODY, TAIL, FIN, FIN2))), "#fdf9ef", z=26, thick=4.5, color2="#f3ebda", shade=0.46)
p.sheet(Q(path(TAIL)), "#e08a55", z=1.4, thick=0.8, color2="#cf7446")
p.sheet(Q(path(FIN) + path(FIN2)), "#e08a55", z=1.4, thick=0.8, color2="#cf7446")
p.sheet(Q("".join(line(d, 4.5) for d in ("M-148,0C-190,-30 -226,-66 -256,-78", "M-152,6C-196,6 -216,2 -226,2", "M-148,14C-186,44 -224,82 -252,92", "M-6,-90C6,-112 24,-126 44,-130", "M6,90C-2,108 -8,122 -8,134"))), "#f0b083", z=0, thick=0, rim=0)
body = raster(Q(path(BODY)))
p.sheet(Q(path(BODY)), "#e8925a", z=4, thick=1.6, color2="#cc6a40")
p.sheet(Q(path("M-160,30C-90,66 60,72 150,10L150,120L-160,120Z")), "#f4d9b4", z=1, thick=0, clip=body, rim=0.03)
scales = "".join(f'<path d="M{x},{y - 15}a15,15 0 0 1 0,30" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"/>' for r, y in enumerate((-48, -20, 8)) for x in range(-104 + (r % 2) * 17, 42, 34))
p.sheet(Q(scales), "#c55f38", z=0, thick=0, rim=0, clip=body)
p.sheet(Q(path("M60,-78C84,-40 84,18 62,70L72,68C98,20 98,-40 72,-76Z")), "#c55f38", z=0, thick=0, rim=0, clip=body)
p.sheet(Q(circ(104, -24, 17)), "#fdf9ef", z=1.2, thick=0.6)
p.sheet(Q(circ(108, -23, 9)), "#24406b", z=0.6, thick=0)
p.sheet(Q(line("M144,20C134,26 126,26 118,22", 5)), "#a94f2e", z=0, thick=0, rim=0)

# 右：はさみ
sx, sy = 1216, 520
S = lambda a, b: f'<g transform="translate({sx} {sy}) rotate({a})">{b}</g>'
blade = path("M-13,34L-15,-18C-14,-120 -6,-214 6,-262C16,-214 20,-110 15,34Z")
def handle(m):
    d = f"M{-13 * m},20C{-16 * m},58 {2 * m},76 {16 * m},100C{-14 * m},132 {-12 * m},196 {30 * m},210C{74 * m},222 {104 * m},186 {96 * m},142C{90 * m},104 {58 * m},84 {30 * m},86C{20 * m},66 {16 * m},44 {15 * m},20Z"
    hole = f"M{34 * m},112C{58 * m},110 {74 * m},126 {76 * m},148C{78 * m},174 {58 * m},192 {38 * m},186C{16 * m},180 {8 * m},154 {14 * m},134C{18 * m},120 {24 * m},113 {34 * m},112Z"
    return f'<path fill-rule="evenodd" d="{d}{hole}"/>'
p.sheet(S(20, blade), "#d3d8da", z=13, thick=3.4, color2="#aeb8bd")
p.sheet(S(20, handle(-1)), "#24406b", z=13, thick=5.5, color2="#1b3156")
p.sheet(S(-22, f'<g transform="scale(-1 1)">{blade}</g>'), "#eceeea", z=9, thick=3.4, color2="#c3cbce")
p.sheet(S(-22, handle(1)), "#2f5488", z=10, thick=5.5, color2="#24406b")
p.sheet(circ(sx, sy + 4, 10), "#e0a93b", z=3, thick=2)

# 切りくず
for (x, y, a, c, d) in ((1010, 716, 18, "#8fb6c6", "M-34,-8L30,-16L22,12L-26,16Z"), (1092, 760, -24, "#f4ebd7", "M-26,-10C-6,-20 18,-16 30,-2L16,12C2,2 -10,4 -20,14Z"),
                        (560, 742, -12, "#e08a55", "M-30,8L-4,-18L26,10Z"), (668, 704, 30, "#fdf9ef", "M-40,-5C-14,-14 14,-14 42,-3L38,7C12,-3 -12,-3 -36,6Z"), (1338, 214, 40, "#6b9bb3", "M-24,12L2,-20L24,8Z"), (1268, 122, -16, "#f4ebd7", "M-34,-4C-10,-14 12,-12 34,-2L30,8C10,-1 -10,-2 -30,7Z")):
    p.sheet(f'<g transform="translate({x} {y}) rotate({a})"><path d="{d}"/></g>', c, z=5, thick=2)
p.blinds(0.07, 7, -30, 62, 150, -250, 16)
p.save("furikaeri-parody-montage", out)
