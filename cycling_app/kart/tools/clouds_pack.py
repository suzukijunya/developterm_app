# clouds.cpp が書き出した絵(clouds.pgm)を、アプリで使う2枚にする: clouds.webp(PC)・clouds_s.webp(スマホ)
#   python3 clouds_pack.py clouds.pgm ../../assets/sky
import sys
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
src, out = sys.argv[1], sys.argv[2]
im = Image.open(src).convert("L")
W, H = im.size[0], im.size[1] // 4
im.save(out + "/clouds.webp", "WEBP", quality=84, method=6)
w, h = 2048, 384
s = Image.new("L", (w, h * 4))
for k in range(4):
    s.paste(im.crop((0, k * H, W, (k + 1) * H)).resize((w, h), Image.LANCZOS), (0, k * h))
s.save(out + "/clouds_s.webp", "WEBP", quality=84, method=6)
