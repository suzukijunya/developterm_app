# 画面の文字のフォントを、使っている字だけにして woff2 で書き出す
#   python3 fonts.py <元のフォントのフォルダ>
# 元: Kanit Black Italic(数字と英字)、Zen Kaku Gothic New Black(日本語)。どちらも SIL Open Font License 1.1(assets/kart/LICENSE.txt)
import sys, os, re
from fontTools import subset
from fontTools.ttLib import TTFont
SRC = sys.argv[1]
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
text = ""
for f in ["race.html", "street.html", "js/kart/hud.js", "js/kart/icons.js", "js/kart/main.js", "js/kart/play.js", "js/kart/street.js", "js/kart/render.js"]:
    p = os.path.join(ROOT, f)
    if os.path.exists(p):
        s = open(p, encoding="utf8").read()
        if f == "street.html": s = "".join(re.findall(r"<h[12]>.*?</h[12]>|<button.*?</button>", s))  # 見出しとボタンだけ
        s = re.sub(r"(?m)(^|[ ;{}(),])//.*$", "", s)  # 注釈の字は入れない
        text += s
ascii_ = "".join(map(chr, range(32, 127)))
jp = "".join(sorted(set(c for c in text if ord(c) > 126))) + ascii_ + "、。!?「」ー〜・0123456789"

def tabular(f, w):
    # 数字の送り幅をそろえる(時計の字が左右にゆれないように)
    g, cm, h = f["glyf"], f.getBestCmap(), f["hmtx"]
    for c in "0123456789":
        n = cm[ord(c)]
        a, l = h[n]
        dx = round((w - a) / 2)
        q = g[n]
        if q.isComposite():
            for k in q.components: k.x += dx
        else: q.coordinates.translate((dx, 0))
        q.recalcBounds(g)
        h[n] = (w, l + dx)

def go(src, out, chars, feats, tab=0):
    o = subset.Options()
    o.flavor, o.layout_features, o.hinting, o.desubroutinize, o.notdef_outline, o.name_IDs = "woff2", feats, False, True, True, ["*"]
    f = TTFont(os.path.join(SRC, src))
    s = subset.Subsetter(o)
    s.populate(text=chars)
    s.subset(f)
    if tab: tabular(f, tab)
    f.flavor = "woff2"
    f.save(os.path.join(ROOT, "assets/kart", out))
    cm = f.getBestCmap()
    miss = [c for c in dict.fromkeys(chars) if ord(c) not in cm and not c.isspace()]
    print(out, os.path.getsize(os.path.join(ROOT, "assets/kart", out)), "bytes", len(cm), "chars, missing:", "".join(miss))

go("Kanit-BlackItalic.ttf", "kart-d.woff2", ascii_ + "×—", ["kern"], 640)
go("ZenKakuGothicNew-Black.ttf", "kart-j.woff2", jp, ["kern", "palt"])
