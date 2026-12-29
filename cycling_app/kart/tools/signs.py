#!/usr/bin/env python3
"""ネオン街の看板の絵(1枚にまとめた atlas)と、置き場所の表(signs.h)を作る。
使い方: python3 signs.py <フォントの入った場所> <atlas を書く場所> <signs.h を書く場所>
フォントは Google Fonts の OFL の物(リポジトリには入れない)。店の名前・絵は全部この場で作った架空の物。
"""
import sys, math, random
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageChops
import numpy as np
FD, OUT, HDR = sys.argv[1:4]
random.seed(7); np.random.seed(7)
F = {k: f"{FD}/{v}.ttf" for k, v in dict(dela="DelaGothicOne-Regular", rock="RocknRollOne-Regular", yusei="YuseiMagic-Regular", reggae="ReggaeOne-Regular", dot="DotGothic16-Regular", maru="ZenMaruGothic-Black", min="ShipporiMinchoB1-ExtraBold", ant="ZenAntique-Regular", kai="KaiseiDecol-Bold", potta="PottaOne-Regular", mp="MPLUSRounded1c-Black", train="TrainOne-Regular", stick="Stick-Regular", kaku="ZenKakuGothicNew-Black", mono="Monoton-Regular").items()}
def font(k, s): return ImageFont.truetype(F[k], int(s))
ROT = "ー〜~-—…(){}[]「」"
def tsize(f, t):
    b = f.getbbox(t); return b[2] - b[0], b[3] - b[1], b[0], b[1]
def vtext(im, text, k, box, fill, stroke=0, sfill=None, gap=0.02):
    """縦書き。箱いっぱいに入る大きさにする"""
    x0, y0, x1, y1 = box; W, H = x1 - x0, y1 - y0; n = len(text)
    s = min(W * 0.98, H / (n * (1 + gap)))
    f = font(k, s); d = ImageDraw.Draw(im); step = H / n if H / n < s * 1.35 else s * 1.35
    y = y0 + (H - step * n) / 2
    for ch in text:
        w, h, bx, by = tsize(f, ch); cx, cy = (x0 + x1) / 2, y + step / 2
        if ch in ROT:
            t = Image.new("L", (int(s * 1.5),) * 2, 0); ImageDraw.Draw(t).text((s * .75 - w / 2 - bx, s * .75 - h / 2 - by), ch, font=f, fill=255, stroke_width=stroke)
            t = t.rotate(-90); im.paste(Image.new("RGB", t.size, sfill or fill) if stroke else Image.new("RGB", t.size, fill), (int(cx - s * .75), int(cy - s * .75)), t)
        else: d.text((cx - w / 2 - bx, cy - h / 2 - by), ch, font=f, fill=fill, stroke_width=stroke, stroke_fill=sfill)
        y += step
def htext(im, text, k, box, fill, stroke=0, sfill=None, align=0.5, sx=1.0):
    x0, y0, x1, y1 = box; W, H = x1 - x0, y1 - y0; s = H
    f = font(k, s); w, h, bx, by = tsize(f, text); s *= min(W / (w + 2 * stroke), H / (h + 2 * stroke), 1.35); f = font(k, s); w, h, bx, by = tsize(f, text)
    ImageDraw.Draw(im).text((x0 + (W - w) * align - bx, y0 + (H - h) / 2 - by), text, font=f, fill=fill, stroke_width=stroke, stroke_fill=sfill)
def glow(im, r=6, k=1.2):
    a = np.asarray(im).astype(np.float32); g = np.asarray(im.filter(ImageFilter.GaussianBlur(r))).astype(np.float32); g2 = np.asarray(im.filter(ImageFilter.GaussianBlur(r * 3))).astype(np.float32)
    return Image.fromarray(np.clip(a + g * k + g2 * k * .6, 0, 255).astype(np.uint8))
def backlit(im, seams=1, tube="v", dirt=.12, edge=.3):
    """内側から蛍光灯で光る板らしく: 中ほどが明るく、ふちが暗い。継ぎ目と、うっすらした汚れ"""
    a = np.asarray(im).astype(np.float32) / 255; h, w = a.shape[:2]; y, x = np.mgrid[0:h, 0:w]; u, v = x / w, y / h
    e = np.minimum(np.minimum(u * w, (1 - u) * w), np.minimum(v * h, (1 - v) * h)) / min(w, h)
    m = 1 - edge * np.exp(-e * 14)
    t = u if tube == "v" else v
    m *= .9 + .14 * np.cos((t - .5) * math.pi * 1.5) ** 2
    n = np.random.rand(max(2, h // 40), max(2, w // 40)).astype(np.float32); n = np.asarray(Image.fromarray((n * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC)).astype(np.float32) / 255
    m *= 1 - dirt * n * (0.35 + v * .9)
    for i in range(1, seams): m *= 1 - .22 * np.exp(-np.abs(v - i / seams) * h / 1.6)
    return Image.fromarray(np.clip(a * m[..., None] * 255, 0, 255).astype(np.uint8))
def frame(im, col=(40, 40, 44), t=4):
    ImageDraw.Draw(im).rectangle([0, 0, im.width - 1, im.height - 1], outline=col, width=t); return im
S = []  # [名前, 絵, 種類, 明るさ, 本当の幅m]
def add(name, im, kind, lum, wm): S.append([name, im.convert("RGB"), kind, lum, wm])

# ---------- 縦の袖看板 ----------
def V(name, text, k, bg, fg, sub=None, sk="kaku", band=None, w=160, h=640, stroke=0, sf=None, lum=1.0, icon=None, bfg=None, wm=.95):
    im = Image.new("RGB", (w, h), bg); d = ImageDraw.Draw(im); y0, y1 = 14, h - 14
    if icon: icon(d, w, y0); y0 += w - 6
    if sub:
        bh = int(h * .17)
        if band: d.rectangle([0, h - bh, w, h], fill=band)
        if len(sub) <= 3: htext(im, sub, sk, (14, h - bh + 16, w - 14, h - 18), bfg or fg)
        else:
            m = (len(sub) + 1) // 2; htext(im, sub[:m], sk, (12, h - bh + 10, w - 12, h - bh / 2 - 4), bfg or fg); htext(im, sub[m:], sk, (12, h - bh / 2 + 2, w - 12, h - 12), bfg or fg)
        y1 = h - bh - 10
    vtext(im, text, k, (16, y0, w - 16, y1), fg, stroke, sf)
    add(name, frame(backlit(im, 3)), "V", lum, wm)
def moon(c): return lambda d, w, y: d.ellipse([w * .22, y + w * .12, w * .78, y + w * .68], outline=c, width=7)
def cup(c):
    def f(d, w, y):
        d.rounded_rectangle([w * .24, y + w * .3, w * .66, y + w * .68], 10, fill=c); d.arc([w * .58, y + w * .36, w * .82, y + w * .58], -90, 90, fill=c, width=7)
        for i in range(3): d.line([(w * (.32 + i * .13), y + w * .24), (w * (.36 + i * .13), y + w * .1)], fill=c, width=5)
    return f
def gear(c):
    def f(d, w, y):
        cx, cy, R = w / 2, y + w * .42, w * .3
        for i in range(14):
            a = i / 14 * math.tau; d.line([(cx + math.cos(a) * R * .8, cy + math.sin(a) * R * .8), (cx + math.cos(a) * R * 1.12, cy + math.sin(a) * R * 1.12)], fill=c, width=9)
        d.ellipse([cx - R * .9, cy - R * .9, cx + R * .9, cy + R * .9], outline=c, width=11); d.ellipse([cx - R * .3, cy - R * .3, cx + R * .3, cy + R * .3], fill=c)
    return f
def tooth(c):
    def f(d, w, y): d.rounded_rectangle([w * .3, y + w * .14, w * .7, y + w * .5], 22, fill=c); d.polygon([(w * .32, y + w * .4), (w * .4, y + w * .76), (w * .5, y + w * .5), (w * .6, y + w * .76), (w * .68, y + w * .4)], fill=c)
    return f
V("kissa", "喫茶ルーペ", "min", (96, 50, 26), (255, 232, 190), "珈琲", "min", (60, 28, 14), icon=cup((255, 232, 190)))
V("akari", "スナックあかり", "kai", (214, 40, 110), (255, 246, 250), "2F", "maru", (150, 16, 72))
V("yorimichi", "居酒屋よりみち", "potta", (196, 22, 18), (255, 250, 238), "地下1階", "kaku", (30, 24, 24))
V("tori", "炭火焼鳥とり八", "reggae", (250, 128, 12), (30, 12, 4), "備長炭", "kaku", (30, 12, 4), bfg=(255, 200, 80))
V("hibiki", "カラオケヒビキ", "dela", (28, 30, 160), (255, 240, 60), "朝5時まで", "kaku", (230, 30, 130), stroke=3, sf=(230, 30, 130), bfg=(255, 255, 255))
V("tonpu", "麻雀東風", "min", (12, 112, 58), (250, 255, 240), "3F", "kaku", (6, 60, 32), icon=lambda d, w, y: d.rounded_rectangle([w * .3, y + w * .08, w * .7, y + w * .66], 10, fill=(250, 255, 240), outline=(200, 30, 30), width=6))
V("shichi", "質まるふく", "dela", (255, 214, 0), (16, 16, 16), "買取", "dela", (214, 20, 20), bfg=(255, 255, 255))
V("hogushi", "整体ほぐし処", "maru", (238, 246, 214), (28, 110, 48), "60分", "maru", (28, 110, 48), bfg=(255, 255, 255))
V("manabi", "個別指導学び舎", "kaku", (18, 84, 190), (255, 255, 255), "小中高", "kaku", (255, 196, 0), bfg=(12, 40, 110))
V("shika", "しろくま歯科", "mp", (222, 244, 255), (0, 112, 178), "4F", "mp", (0, 150, 210), bfg=(255, 255, 255), icon=tooth((0, 150, 210)))
V("ramen", "らーめん一滴", "yusei", (212, 16, 12), (255, 226, 40), "深夜営業", "kaku", (18, 16, 16), stroke=2, sf=(60, 0, 0), bfg=(255, 226, 40))
V("raifuku", "中華来福亭", "ant", (150, 8, 14), (255, 204, 84), "餃子", "ant", (90, 4, 8))
V("mokuren", "漢方木蓮堂", "min", (246, 240, 222), (108, 34, 28), "薬", "min", (108, 34, 28), bfg=(246, 240, 222))
V("yorunoneko", "まんが喫茶ヨルノネコ", "rock", (14, 14, 16), (255, 222, 0), "24H", "dela", (255, 222, 0), bfg=(14, 14, 16), h=700)
V("wadachi", "自転車わだち", "dela", (0, 142, 132), (255, 255, 255), "修理", "kaku", (0, 88, 84), icon=gear((255, 255, 255)))
V("mayu", "カプセル宿繭", "kaku", (24, 34, 74), (240, 246, 255), "空室有", "kaku", (30, 170, 90), icon=moon((255, 236, 170)))
V("nami", "すし処なみ", "yusei", (250, 250, 244), (16, 44, 96), "江戸前", "min", (16, 44, 96), bfg=(250, 250, 244))
V("honoo", "焼肉炎々", "reggae", (26, 10, 8), (255, 70, 18), "個室", "kaku", (255, 70, 18), stroke=2, sf=(255, 190, 60), bfg=(26, 10, 8))
V("hoshi", "占い星読み", "ant", (66, 22, 120), (255, 228, 150), "手相", "ant", (40, 10, 80))
V("hari", "レコード針の音", "rock", (240, 238, 228), (24, 22, 26), "B1F", "kaku", (220, 60, 40), bfg=(255, 255, 255))
V("tsugihagi", "古着ツギハギ", "potta", (250, 230, 40), (30, 40, 140), "2F", "potta", (30, 40, 140), bfg=(250, 230, 40))
V("kohi", "珈琲二十四時", "min", (22, 18, 14), (255, 214, 150), "24H", "kaku", (255, 140, 40), bfg=(22, 18, 14))
V("yuge", "サウナ湯気", "maru", (0, 98, 146), (255, 255, 255), "男女", "maru", (0, 60, 100))
V("mirage", "HOTELミラージュ", "kaku", (72, 6, 60), (255, 190, 236), "空", "kaku", (0, 170, 90), w=150, h=700, bfg=(255, 255, 255))
V("tamago", "定食たまごや", "mp", (255, 246, 196), (212, 62, 10), "昼夜", "mp", (212, 62, 10), bfg=(255, 246, 196))
V("tokei", "時計ときわ", "min", (18, 62, 46), (236, 222, 170), "電池", "min", (10, 36, 28))
# 線のネオン管(黒い板に光る管)
def neon(name, text, k, col, w=170, h=620, vertical=True, lum=1.5, wm=1.0, ring=None, col2=None):
    im = Image.new("RGB", (w, h), (4, 4, 7)); m = Image.new("L", (w, h), 0)
    b = (18, 20, w - 18, h - 20)
    t = Image.new("RGB", (w, h), (0, 0, 0))
    (vtext if vertical else htext)(t, text, k, b, (255, 255, 255)); g = np.asarray(t.convert("L")).astype(np.float32)
    er = np.asarray(t.convert("L").filter(ImageFilter.MinFilter(5 if min(w, h) < 200 else 7))).astype(np.float32)
    line = np.clip(g - er, 0, 255) if k not in ("mono", "train") else g
    line = np.asarray(Image.fromarray(line.astype(np.uint8)).filter(ImageFilter.GaussianBlur(.8))).astype(np.float32) / 255
    if ring:
        r = Image.new("L", (w, h), 0); ImageDraw.Draw(r).rounded_rectangle([7, 7, w - 8, h - 8], 16, outline=255, width=4); rl = np.asarray(r.filter(ImageFilter.GaussianBlur(.8))).astype(np.float32) / 255
    c = np.array(col, np.float32) / 255; a = np.zeros((h, w, 3), np.float32)
    def tube(L, c):
        core = np.clip(L * 1.4, 0, 1)[..., None]; G = 0
        for s_, k_ in ((3, .9), (9, .55), (26, .35)): G = G + np.asarray(Image.fromarray((np.clip(L, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(s_))).astype(np.float32)[..., None] / 255 * k_
        return core * (c * .45 + .55) + G * c
    a += tube(line, c)
    if ring: a += tube(rl, np.array(ring, np.float32) / 255)
    im = Image.fromarray(np.clip((a + .015) * 255, 0, 255).astype(np.uint8)); add(name, im, "V" if vertical else "H", lum, wm)
neon("n_bar", "BARしずく", "train", (40, 220, 255), ring=(255, 60, 160))
neon("n_pixel", "ゲームPIXEL", "dela", (255, 50, 200), h=680, ring=(60, 220, 255))
neon("n_darts", "ダーツBULL", "dela", (60, 255, 120), h=640, ring=(255, 210, 60))
neon("n_oden", "おでん夜鳴き", "reggae", (255, 150, 40), ring=(255, 70, 40))
neon("n_jazz", "JAZZ喫茶", "train", (255, 200, 90), ring=(90, 120, 255))

# ---------- 横の看板 ----------
def H(name, text, k, bg, fg, w=1024, h=200, sub=None, stripes=None, stroke=0, sf=None, lum=1.0, wm=6.5, left=None, sk="kaku", subfg=None, tube="h"):
    im = Image.new("RGB", (w, h), bg); d = ImageDraw.Draw(im); y1 = h
    if stripes:
        sh = int(h * .12)
        for i, c in enumerate(stripes): d.rectangle([0, h - sh * (len(stripes) - i), w, h - sh * (len(stripes) - i - 1)], fill=c)
        y1 = h - sh * len(stripes)
    x0 = 24
    if left: left(d, y1); x0 = y1 + 10
    if sub: htext(im, sub, sk, (w * .70, y1 * .3, w - 26, y1 * .74), subfg or fg); x1 = w * .68
    else: x1 = w - 24
    htext(im, text, k, (x0, y1 * .13, x1, y1 * .87), fg, stroke, sf)
    add(name, frame(backlit(im, 1, tube, .1, .22), t=5), "H", lum, wm)
H("yamori", "ヤモリマート", "mp", (250, 252, 250), (0, 120, 70), sub="24時間", stripes=[(0, 150, 84), (255, 150, 0)], lum=1.5, wm=8, left=lambda d, h: (d.ellipse([20, h * .16, h * .9, h * .86], fill=(0, 150, 84)), d.ellipse([h * .32, h * .34, h * .44, h * .46], fill=(255, 255, 255)), d.ellipse([h * .6, h * .34, h * .72, h * .46], fill=(255, 255, 255)), d.arc([h * .3, h * .36, h * .74, h * .74], 20, 160, fill=(255, 255, 255), width=7)))
H("aoba", "くすりのアオバ", "mp", (255, 236, 40), (214, 16, 30), sub="処方せん受付", stroke=2, sf=(255, 255, 255), lum=1.35, wm=7.5)
H("itteki", "らーめん 一滴", "yusei", (190, 12, 10), (255, 240, 220), sub="背脂煮干し", subfg=(255, 220, 60), lum=1.1)
H("yorimichi_h", "大衆酒場 よりみち", "potta", (40, 24, 16), (255, 216, 130), lum=.9)
H("hallelujah", "立呑みハレルヤ", "reggae", (18, 60, 130), (255, 255, 255), sub="一杯三百円", subfg=(255, 230, 60), lum=1.0)
H("kumonoyu", "天然温泉 雲の湯", "min", (16, 52, 84), (255, 250, 236), left=lambda d, h: [d.arc([30 + i * 44, h * .2, 66 + i * 44, h * .56], 90, 270, fill=(255, 250, 236), width=8) for i in range(3)] + [d.arc([20, h * .4, 170, h * .86], 0, 180, fill=(255, 250, 236), width=9)], lum=1.0, wm=7)
H("pixel_h", "GAME CENTER ピクセル", "dela", (90, 0, 120), (90, 255, 250), stroke=3, sf=(255, 40, 160), lum=1.5, wm=8)
H("minamo", "カメラのミナモ", "kaku", (226, 8, 20), (255, 255, 255), sub="買取・修理", subfg=(255, 236, 60), lum=1.3, wm=8)
H("maruru", "ドーナツ まるる", "mp", (255, 214, 226), (150, 60, 30), left=lambda d, h: (d.ellipse([22, h * .14, h * .88, h * .84], fill=(230, 100, 140)), d.ellipse([h * .4, h * .38, h * .66, h * .62], fill=(255, 214, 226))), lum=1.2)
H("cosmo", "コスモ堂電器", "dela", (246, 246, 250), (10, 70, 190), sub="修理承ります", subfg=(220, 40, 30), stripes=[(10, 70, 190)], lum=1.1)
H("ugetsu", "古書 雨月堂", "min", (62, 44, 28), (242, 226, 186), lum=.75)
H("shirotae", "クリーニング しろたえ", "maru", (226, 246, 255), (0, 104, 190), stripes=[(120, 200, 240)], lum=1.1)
H("fuku", "たい焼き 福", "yusei", (252, 244, 226), (160, 30, 14), sub="あんこ直炊き", subfg=(110, 60, 20), lum=1.1, wm=5)
H("diamond", "パーラー ダイヤ", "dela", (250, 180, 0), (190, 0, 60), stroke=4, sf=(255, 255, 255), lum=1.7, wm=9)
H("amane", "傘専門店 アマネ", "kai", (24, 26, 40), (190, 220, 255), left=lambda d, h: (d.pieslice([24, h * .2, h * .92, h * .98], 180, 360, fill=(190, 220, 255)), d.line([(h * .56, h * .56), (h * .56, h * .9)], fill=(190, 220, 255), width=7)), lum=1.0)
H("tamagoya", "定食 たまごや", "mp", (255, 206, 60), (120, 40, 10), lum=1.1)
H("kujira", "スーパー くじら屋", "mp", (0, 110, 180), (255, 255, 255), sub="毎日お値打ち", subfg=(255, 240, 90), stripes=[(255, 220, 0)], lum=1.3, wm=9)
H("honoo_h", "七輪焼肉 炎々", "reggae", (20, 8, 6), (255, 96, 30), stroke=2, sf=(120, 20, 0), lum=1.0)
H("minato", "港湾倉庫 第三", "kaku", (232, 234, 230), (30, 50, 90), lum=.6, wm=7)
H("arcade", "雨あかり商店街", "dela", (244, 250, 255), (12, 60, 150), stripes=[(255, 190, 0), (0, 150, 210)], lum=1.6, wm=11)
neon("n_ame", "雨あかりGP", "dela", (90, 230, 255), 1100, 260, False, 1.9, 9, ring=(255, 70, 170))
neon("n_lucky", "LUCKY", "mono", (255, 90, 60), 900, 240, False, 1.7, 6)
neon("n_open", "OPEN", "train", (90, 255, 190), 420, 170, False, 1.3, 1.6, ring=(255, 80, 120))

# ---------- 大きな画面(LED) ----------
def led(im, dot=4):
    a = np.asarray(im).astype(np.float32); h, w = a.shape[:2]; y, x = np.mgrid[0:h, 0:w]
    m = .62 + .38 * (np.cos(x / dot * math.tau) * .5 + .5) * (np.cos(y / dot * math.tau) * .5 + .5) * 1.5
    return Image.fromarray(np.clip(a * m[..., None], 0, 255).astype(np.uint8))
def grad(w, h, c0, c1, ang=.0):
    y, x = np.mgrid[0:h, 0:w]; t = np.clip(x / w * math.cos(ang) + y / h * math.sin(ang), 0, 1)[..., None]; return Image.fromarray((np.array(c0) * (1 - t) + np.array(c1) * t).astype(np.uint8))
def cyclist(d, x, y, s, c, lw=9):
    q = lambda a, b: (x + a * s, y + b * s)
    for wx in (-.62, .62): d.ellipse([*q(wx - .36, .1), *q(wx + .36, .82)], outline=c, width=lw)
    d.line([q(-.62, .46), q(-.1, .5), q(.44, -.02), q(-.2, .0), q(-.1, .5)], fill=c, width=lw, joint="curve"); d.line([q(-.62, .46), q(-.24, -.08)], fill=c, width=lw); d.line([q(.62, .46), q(.42, -.12), q(.6, -.16)], fill=c, width=lw)
    d.line([q(-.26, -.16), q(.18, -.62)], fill=c, width=int(lw * 3)); d.line([q(.18, -.58), q(.36, -.3), q(.58, -.14)], fill=c, width=int(lw * 1.6), joint="curve"); d.line([q(-.24, -.12), q(.12, .12), q(-.06, .62)], fill=c, width=int(lw * 2), joint="curve")
    d.ellipse([*q(.2, -.96), *q(.5, -.64)], fill=c)
im = grad(960, 540, (6, 14, 60), (190, 20, 110), .5); d = ImageDraw.Draw(im)
for i in range(26): yy = random.randint(0, 540); d.line([(0, yy), (960, yy - 60)], fill=(60 + random.randint(0, 80), 90, 200), width=random.randint(1, 4))
cyclist(d, 660, 270, 210, (255, 255, 255), 12); htext(im, "今夜、", "kaku", (40, 60, 330, 170), (255, 255, 255), align=0); htext(im, "雨を抜け。", "kaku", (40, 190, 440, 320), (120, 255, 240), align=0); htext(im, "AMAAKARI GRAND PRIX", "kaku", (40, 430, 480, 490), (255, 255, 255), align=0)
add("led_race", led(im), "L", 1.5, 9)
im = grad(960, 540, (250, 120, 0), (255, 40, 60), .8); d = ImageDraw.Draw(im); d.rounded_rectangle([600, 70, 840, 480], 40, fill=(255, 255, 255)); d.rounded_rectangle([660, 40, 780, 90], 10, fill=(30, 30, 30)); htext(im, "GEL", "dela", (620, 170, 820, 270), (255, 60, 20)); htext(im, "+30km", "kaku", (620, 300, 820, 370), (30, 30, 30)); htext(im, "ひとくちで、もう一段。", "kaku", (30, 80, 570, 190), (255, 255, 255), align=0); htext(im, "ペダルゼリー", "mp", (30, 260, 560, 400), (255, 240, 60), stroke=5, sfill=(160, 20, 0), align=0)
add("led_gel", led(im), "L", 1.5, 9)
im = grad(960, 540, (4, 40, 70), (10, 130, 160), 1.2); d = ImageDraw.Draw(im); htext(im, "18℃", "kaku", (40, 60, 420, 260), (255, 255, 255), align=0); htext(im, "降水 100%", "kaku", (40, 300, 420, 380), (150, 240, 255), align=0); d.ellipse([560, 90, 760, 250], fill=(230, 240, 250)); d.ellipse([660, 60, 880, 260], fill=(250, 252, 255)); d.rectangle([600, 170, 860, 260], fill=(240, 246, 252))
for i in range(7): d.line([(610 + i * 38, 290), (585 + i * 38, 400)], fill=(120, 230, 255), width=9)
htext(im, "雨あかり天気", "maru", (40, 430, 420, 500), (255, 230, 120), align=0); add("led_weather", led(im), "L", 1.3, 7)
im = Image.new("RGB", (960, 540)); a = np.zeros((540, 960, 3), np.float32); y, x = np.mgrid[0:540, 0:960]
for i, c in enumerate(((1, .1, .5), (.1, .8, 1), (.6, .2, 1), (1, .6, .1))): a += (np.exp(-((y - 270 - 120 * np.sin(x / 150 + i * 1.7)) / 34.0) ** 2))[..., None] * np.array(c)
im = Image.fromarray(np.clip(a * 255, 0, 255).astype(np.uint8)); htext(im, "SOUND OF RAIN", "kaku", (140, 210, 820, 330), (255, 255, 255)); add("led_wave", led(im), "L", 1.6, 9)
im = grad(960, 540, (0, 0, 0), (30, 0, 60), 1); d = ImageDraw.Draw(im)
for i in range(9): d.polygon([(60 + i * 100, 120), (130 + i * 100, 270), (60 + i * 100, 420), (100 + i * 100, 420), (170 + i * 100, 270), (100 + i * 100, 120)], fill=(255, 40 + i * 22, 120))
add("led_arrow", led(im), "L", 1.7, 6)
# コースのふちの光る壁に出す帯
im = Image.new("RGB", (1024, 96), (3, 6, 14)); d = ImageDraw.Draw(im); htext(im, "AMAAKARI GP", "dela", (20, 14, 420, 82), (120, 240, 255)); htext(im, "ペダルゼリー", "mp", (460, 14, 740, 82), (255, 210, 60)); cyclist(d, 880, 48, 46, (255, 80, 160), 4); add("band", led(im, 3), "B", 1.4, 8)

# ---------- ちょうちん・自動販売機・ポスター ----------
def lantern(name, text, bg, fg):
    w, h = 200, 256; y, x = np.mgrid[0:h, 0:w]; m = .72 + .28 * np.cos((y / h - .5) * math.pi) ** .7; m *= .9 + .1 * np.cos(y / h * math.tau * 9)
    im = Image.new("RGB", (w, h), bg); vtext(im, text, "yusei", (62, 26, 138, 230), fg); a = np.asarray(im).astype(np.float32) * m[..., None]; im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)); ImageDraw.Draw(im).rectangle([0, 0, w, 13], fill=(14, 12, 12)); ImageDraw.Draw(im).rectangle([0, h - 13, w, h], fill=(14, 12, 12)); add(name, im, "T", 1.2, .5)
lantern("lan_red", "酒場", (226, 26, 14), (24, 8, 6)); lantern("lan_white", "雨灯", (255, 236, 200), (30, 20, 16)); lantern("lan_org", "おでん", (255, 130, 30), (40, 10, 4))
def vend(name, body, logo, lc):
    w, h = 256, 460; im = Image.new("RGB", (w, h), body); d = ImageDraw.Draw(im); d.rectangle([14, 14, w - 14, 292], fill=(236, 246, 255))
    for r in range(3):
        y = 24 + r * 90
        for c in range(9):
            x = 21 + c * 24; col = random.choice([(214, 30, 30), (30, 90, 200), (20, 140, 70), (250, 190, 0), (110, 60, 30), (240, 240, 240), (250, 120, 0), (80, 30, 110), (20, 20, 20)])
            if random.random() < .5: d.rounded_rectangle([x, y + 14, x + 19, y + 62], 4, fill=col); d.rectangle([x + 2, y + 30, x + 17, y + 44], fill=tuple(min(255, v + 90) for v in col))
            else: d.rounded_rectangle([x + 1, y + 16, x + 18, y + 62], 6, fill=col); d.rectangle([x + 6, y + 4, x + 13, y + 16], fill=(240, 240, 240)); d.rectangle([x + 1, y + 32, x + 18, y + 48], fill=(255, 255, 255))
        d.rectangle([14, y + 64, w - 14, y + 70], fill=(150, 160, 172))
        for c in range(9): d.rectangle([24 + c * 24, y + 73, 36 + c * 24, y + 80], fill=(220, 40, 30) if random.random() < .5 else (30, 120, 230))
    d.rectangle([150, 306, w - 18, 356], fill=(24, 24, 28)); d.rectangle([160, 314, 214, 330], fill=(60, 255, 120)); d.rectangle([24, 392, w - 24, 440], fill=(18, 18, 20)); htext(im, logo, "mp", (22, 308, 140, 352), lc); add(name, im, "M", 1.15, 1.05)
vend("vend_red", (190, 14, 16), "のみもの", (255, 255, 255)); vend("vend_blue", (16, 70, 160), "ひと息", (255, 255, 255)); vend("vend_white", (226, 228, 230), "しずく", (0, 120, 180))
for i, (bg, t1, t2, fg) in enumerate([((230, 226, 210), "雨の夜市", "毎週土曜", (180, 30, 20)), ((20, 24, 60), "星見会", "屋上にて", (255, 230, 140)), ((250, 190, 0), "大売出し", "本日限り", (180, 0, 20)), ((20, 90, 90), "輪行の旅", "海まで二時間", (240, 255, 250))]):
    im = Image.new("RGB", (256, 360), bg); vtext(im, t1, "dela", (90, 20, 170, 270), fg); htext(im, t2, "kaku", (30, 296, 226, 336), fg); add(f"poster{i}", im, "P", .28, .7)

# ---------- 店の中の物(光らない。部屋の明かりで見える) ----------
PAL = [(214, 30, 30), (30, 90, 200), (20, 140, 70), (250, 190, 0), (110, 60, 30), (244, 244, 240), (250, 120, 0), (120, 40, 140), (30, 30, 34), (240, 150, 180), (120, 200, 230), (180, 210, 60)]
def shade(im, k=.35):
    a = np.asarray(im).astype(np.float32); h, w = a.shape[:2]; n = np.random.rand(h, w, 1) * .1 + .95; return Image.fromarray(np.clip(a * n, 0, 255).astype(np.uint8))
def shelf(name, tiers, mode, back, w=320, h=290, wm=1.8):
    im = Image.new("RGB", (w, h), back); d = ImageDraw.Draw(im); th = h / tiers
    for r in range(tiers):
        y1 = (r + 1) * th - 7; x = 5
        while x < w - 12:
            c = random.choice(PAL); c2 = random.choice(PAL)
            if mode == "snack": iw = random.randint(16, 27); ih = random.uniform(.62, .86) * th; n = random.randint(1, 3)
            elif mode == "drink": iw = random.choice((11, 13)); ih = random.uniform(.6, .84) * th; n = random.randint(2, 4)
            elif mode == "book": iw = random.randint(4, 9); ih = random.uniform(.66, .9) * th; n = 1
            else: iw = random.randint(12, 24); ih = random.uniform(.4, .8) * th; n = random.randint(1, 4)
            for _ in range(n):
                if x + iw > w - 4: break
                if mode == "drink": d.rounded_rectangle([x, y1 - ih * .82, x + iw - 2, y1], 3, fill=c); d.rectangle([x + iw * .3, y1 - ih, x + iw * .6, y1 - ih * .8], fill=c2); d.rectangle([x, y1 - ih * .55, x + iw - 2, y1 - ih * .25], fill=c2)
                elif mode == "book": d.rectangle([x, y1 - ih, x + iw - 1, y1], fill=tuple(int(v * .8) for v in c)); d.rectangle([x + 1, y1 - ih * .8, x + iw - 2, y1 - ih * .45], fill=(230, 226, 210))
                else: d.rectangle([x, y1 - ih, x + iw - 2, y1], fill=c); d.rectangle([x + 2, y1 - ih * .75, x + iw - 4, y1 - ih * .45], fill=c2); d.line([(x + 3, y1 - ih * .3), (x + iw - 5, y1 - ih * .3)], fill=(250, 250, 250), width=2)
                x += iw
            x += random.randint(0, 4)
        d.rectangle([0, y1, w, y1 + 7], fill=(205, 208, 212) if mode != "book" else (92, 66, 44))
        if mode in ("snack", "drug", "drink"):
            for i in range(int(w / 26)): d.rectangle([6 + i * 26, y1 + 1, 24 + i * 26, y1 + 6], fill=random.choice([(255, 240, 60), (255, 255, 255), (240, 60, 40)]))
    add(name, shade(im), "S", 0, wm)
shelf("sh_snack", 5, "snack", (225, 228, 230)); shelf("sh_drink", 5, "drink", (236, 244, 250)); shelf("sh_book", 6, "book", (60, 44, 30)); shelf("sh_drug", 6, "drug", (240, 240, 236))
im = Image.new("RGB", (320, 290), (44, 26, 14)); d = ImageDraw.Draw(im)
for r in range(4):
    y1 = 66 + r * 70; x = 6
    for i in range(320): d.line([(i, y1 - 58), (i, y1)], fill=tuple(int(v * (0.55 + .45 * math.sin(i / 23.0 + r))) for v in (190, 110, 40)))
    while x < 306:
        c = random.choice([(60, 26, 10), (20, 60, 30), (190, 200, 205), (120, 60, 14), (16, 16, 20), (150, 20, 20)]); bw = random.randint(12, 17); bh = random.randint(40, 54); d.rounded_rectangle([x, y1 - bh * .7, x + bw, y1], 3, fill=c); d.rectangle([x + bw * .35, y1 - bh, x + bw * .65, y1 - bh * .66], fill=c); d.rectangle([x + 1, y1 - bh * .45, x + bw - 1, y1 - bh * .18], fill=random.choice([(230, 220, 190), (200, 170, 60), (240, 240, 240)])); x += bw + 3
    d.rectangle([0, y1, 320, y1 + 6], fill=(70, 42, 22))
add("sh_bar", shade(im), "S", 0, 1.8)
im = Image.new("RGB", (320, 290), (206, 200, 190)); d = ImageDraw.Draw(im)
for r in range(2):
    y = 18 + r * 142; d.rectangle([0, y, 320, y + 4], fill=(60, 60, 64)); x = 4
    while x < 304:
        c = random.choice(PAL + [(90, 90, 96), (60, 70, 100), (150, 130, 100)]); c = tuple(int(v * .8) for v in c); w_ = random.randint(9, 17); d.polygon([(x, y + 14), (x + w_ / 2, y + 6), (x + w_, y + 14), (x + w_, y + random.randint(86, 118)), (x, y + random.randint(86, 118))], fill=c); d.line([(x + w_ * .7, y + 16), (x + w_ * .7, y + 90)], fill=tuple(int(v * .7) for v in c), width=2); x += w_
add("sh_cloth", shade(im), "S", 0, 1.9)
im = Image.new("RGB", (320, 290), (250, 90, 150)); d = ImageDraw.Draw(im)
for m in range(2):
    x = 6 + m * 158; b = [(236, 40, 110), (40, 120, 240)][m]; d.rectangle([x, 4, x + 150, 286], fill=b); d.rectangle([x + 8, 34, x + 142, 196], fill=(255, 246, 250)); d.rectangle([x + 8, 34, x + 142, 60], fill=(255, 255, 255)); d.line([(x + 74, 40), (x + 74, 92)], fill=(150, 150, 160), width=5); d.arc([x + 56, 84, x + 92, 126], 180, 360, fill=(150, 150, 160), width=5); htext(im, ["もふもふ", "とれとれ"][m], "potta", (x + 12, 8, x + 138, 32), (255, 250, 120))
    for i in range(24):
        cx, cy, r = x + random.randint(22, 128), random.randint(136, 186), random.randint(11, 17); c = random.choice([(250, 180, 60), (120, 200, 240), (250, 150, 190), (240, 240, 240), (150, 220, 130), (170, 130, 90)]); d.ellipse([cx - r, cy - r - 6, cx - r * .3, cy - r * .3], fill=c); d.ellipse([cx + r * .3, cy - r - 6, cx + r, cy - r * .3], fill=c); d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=c); d.ellipse([cx - 6, cy - 3, cx - 2, cy + 1], fill=(20, 20, 20)); d.ellipse([cx + 2, cy - 3, cx + 6, cy + 1], fill=(20, 20, 20))
    d.rectangle([x + 8, 204, x + 142, 226], fill=(40, 40, 50)); d.ellipse([x + 40, 208, x + 56, 222], fill=(255, 210, 0)); d.ellipse([x + 92, 208, x + 108, 222], fill=(60, 255, 120)); d.rectangle([x + 20, 240, x + 80, 278], fill=(20, 20, 26))
add("sh_claw", im, "S", 0, 1.8)
im = Image.new("RGB", (320, 290), (40, 20, 60)); d = ImageDraw.Draw(im)
for m in range(5):
    x = 3 + m * 63; d.rectangle([x, 10, x + 60, 284], fill=(190, 190, 200)); c = random.choice(PAL); d.rectangle([x + 4, 16, x + 56, 60], fill=c); d.ellipse([x + 5, 66, x + 55, 170], fill=(20, 24, 60)); d.ellipse([x + 14, 90, x + 46, 134], fill=random.choice([(255, 80, 60), (60, 220, 255), (255, 220, 40)])); d.rectangle([x + 6, 182, x + 54, 206], fill=(240, 200, 40)); d.ellipse([x + 34, 212, x + 56, 234], fill=(160, 160, 170)); d.rectangle([x + 8, 244, x + 52, 276], fill=(120, 20, 40))
add("sh_slot", im, "S", 0, 1.8)
im = Image.new("RGB", (320, 150), (120, 84, 50)); d = ImageDraw.Draw(im)
for i, t in enumerate(["枝豆", "冷奴", "焼鳥", "唐揚げ", "刺身", "煮込み", "お新香", "生ビール", "熱燗"]): d.rectangle([6 + i * 35, 8, 34 + i * 35, 140], fill=(250, 244, 214)); vtext(im, t, "yusei", (8 + i * 35, 16, 32 + i * 35, 132), (190, 20, 14) if i % 3 == 0 else (20, 18, 16))
add("menu", im, "S", 0, 2.4)
def noren(name, text, bg, fg, k="yusei"):
    im = Image.new("RGB", (400, 130), bg); d = ImageDraw.Draw(im); htext(im, "　".join(text), k, (24, 18, 376, 104), fg)
    for i in range(1, 4): d.rectangle([i * 100 - 2, 26, i * 100 + 1, 130], fill=tuple(int(v * .25) for v in bg))
    a = np.asarray(im).astype(np.float32); x = np.mgrid[0:130, 0:400][1]; a *= (.86 + .14 * np.sin(x / 100 * math.tau * 2.5))[..., None]; add(name, Image.fromarray(a.astype(np.uint8)), "S", 0, 2.2)
noren("no_ramen", "らーめん", (186, 20, 14), (255, 246, 230)); noren("no_sake", "酒処", (24, 34, 84), (240, 240, 236)); noren("no_sushi", "すし", (240, 236, 222), (20, 40, 90)); noren("no_oden", "おでん", (150, 60, 16), (255, 240, 210)); noren("no_yu", "湯", (20, 60, 110), (250, 250, 250), "min")
im = Image.new("RGB", (240, 240), (250, 250, 246)); d = ImageDraw.Draw(im); htext(im, "営業中", "dela", (16, 20, 224, 90), (214, 20, 20)); htext(im, "雨の日割引", "kaku", (16, 110, 224, 160), (20, 60, 160)); htext(im, "二割引!", "potta", (30, 170, 210, 226), (20, 20, 20)); add("aboard", im, "S", 0, .6)

# ---------- まとめる ----------
AW, AH, PAD = 4096, 4096, 6
sky = [0] * (AW // 8); pos = {}; used = 0  # 空いている所のうち、いちばん下がらない場所に置く
for i in sorted(range(len(S)), key=lambda i: (-S[i][1].height, -S[i][1].width)):
    im = S[i][1]; w8 = -(-(im.width + PAD * 2) // 8); best = (1 << 30, 0)
    for x in range(0, len(sky) - w8 + 1, 2):
        y = max(sky[x:x + w8]); waste = sum(y - q for q in sky[x:x + w8]) * .02; best = min(best, (y + waste, x))
    x = best[1]; y = max(sky[x:x + w8]); pos[i] = (x * 8 + PAD, y + PAD); h = y + im.height + PAD * 2; used = max(used, h); sky[x:x + w8] = [h] * w8
print("signs", len(S), "used", AW, used); assert used <= AH, used
AH = (used + 63) // 64 * 64
at = Image.new("RGB", (AW, AH), (0, 0, 0))
for i, (px, py) in pos.items():
    im = S[i][1]; e = Image.new("RGB", (im.width + PAD * 2, im.height + PAD * 2)); e.paste(im.resize(e.size), (0, 0)); at.paste(e, (px - PAD, py - PAD)); at.paste(im, (px, py))
at.save(OUT + "/signs.webp", quality=86, method=6)
L = ["// tools/signs.py が作る(手で直さない)。看板の atlas の置き場所と、平均の色(光の計算に使う)", "#pragma once", f"const int SIGN_W = {AW}, SIGN_H = {AH};", "// kind: V 縦の看板 / H 横の看板 / L 大きな画面 / B 光る壁の帯 / T ちょうちん / M 自動販売機 / P ポスター / S 店の中の物(光らない)", "struct SignDef { const char* name; char kind; short x, y, w, h; float wm, lum, r, g, b; };", "const SignDef SIGNS[] = {"]
for i, (n, im, k, lum, wm) in enumerate(S):
    a = (np.asarray(im.resize((32, 32), Image.BOX)).astype(np.float32) / 255) ** 2.2; c = a.mean((0, 1)); L.append(f'  {{"{n}", \'{k}\', {pos[i][0]}, {pos[i][1]}, {im.width}, {im.height}, {float(wm)}f, {float(lum)}f, {c[0]:.4f}f, {c[1]:.4f}f, {c[2]:.4f}f}},')
L += ["};", f"const int SIGN_N = {len(S)};"]; open(HDR, "w").write("\n".join(L) + "\n")
