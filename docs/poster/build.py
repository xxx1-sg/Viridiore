# -*- coding: utf-8 -*-
"""
晓山青 Viridiore · 路演海报 1260 × 2040 —— 生成脚本

版式沿用参考稿（深绿顶条 → 页眉 → 品牌行 → 超粗标题 → 副标题 →
主视觉卡 → 悬浮界面卡 → 页脚 + 二维码），主视觉不贴来路不明的风景照，
而是复用项目自己的视觉语言：宣传片开场那套「深绿山脊 + 琥珀日轮」
（见 .video/render.py 的 scene_intro），再叠云海雾带。

依赖：Pillow + numpy（仓库自带的 Python 运行时已含）
字体：C:\\Windows\\Fonts\\NotoSansSC-VF.ttf（可变字体，字重 100–900）
二维码：docs/poster/qr-matrix.json，由 src/services/qr.js 生成：
    node -e "import('./src/services/qr.js').then(m=>{const q=m.qrMatrix('https://github.com/xxx1-sg/Viridiore');require('fs').writeFileSync('docs/poster/qr-matrix.json',JSON.stringify({size:m.QR_SIZE,matrix:q}))})"

用法：python docs/poster/build.py
输出：docs/poster/晓山青-海报-1260x2040.png
"""
import json
import math
import os
import random

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
OUT = os.path.join(HERE, "晓山青-海报-1260x2040.png")
VF = r"C:\Windows\Fonts\NotoSansSC-VF.ttf"

W, H = 1260, 2040
S = 2  # 超采样倍数

CREAM = (249, 248, 243)
INK = (22, 25, 26)
GREEN_DEEP = (20, 69, 58)
GREEN_BAR_A = (20, 69, 58)
GREEN_BAR_B = (47, 143, 104)
AMBER = (201, 130, 47)
AMBER_LIGHT = (232, 190, 120)
MUTED = (141, 144, 139)
PANEL = (27, 76, 61)
PANEL_EDGE = (66, 122, 101)
CREAM_TEXT = (234, 217, 168)

_font_cache = {}


def F(size, weight):
    key = (size, weight)
    if key not in _font_cache:
        f = ImageFont.truetype(VF, int(size * S))
        f.set_variation_by_axes([weight])
        _font_cache[key] = f
    return _font_cache[key]


def rounded_mask(w, h, r, ss=S):
    m = Image.new("L", (int(w * ss), int(h * ss)), 0)
    d = ImageDraw.Draw(m)
    d.rounded_rectangle([0, 0, int(w * ss) - 1, int(h * ss) - 1], radius=int(r * ss), fill=255)
    return m


def paste_rounded(canvas, img, x, y, w, h, r, shadow=None):
    ss = S
    im = img.convert("RGB").resize((int(w * ss), int(h * ss)), Image.LANCZOS)
    mask = rounded_mask(w, h, r)
    if shadow:
        (sx, sy, blur, alpha) = shadow
        sh = Image.new("RGBA", (int((w + 160) * ss), int((h + 160) * ss)), (0, 0, 0, 0))
        d = ImageDraw.Draw(sh)
        d.rounded_rectangle(
            [int(80 * ss), int(80 * ss), int((w + 80) * ss), int((h + 80) * ss)],
            radius=int(r * ss),
            fill=(8, 26, 21, alpha),
        )
        sh = sh.filter(ImageFilter.GaussianBlur(blur * ss))
        canvas.alpha_composite(sh, (int((x - 80 + sx) * ss), int((y - 80 + sy) * ss)))
    canvas.paste(im, (int(x * ss), int(y * ss)), mask)


def text(canvas, xy, s, size, weight, fill, anchor="lt", tracking=0.0):
    d = ImageDraw.Draw(canvas)
    f = F(size, weight)
    x, y = xy[0] * S, xy[1] * S
    if tracking <= 0:
        d.text((x, y), s, font=f, fill=fill, anchor=anchor)
        return
    total = sum(f.getlength(c) for c in s) + tracking * S * (len(s) - 1)
    if anchor[0] == "r":
        x -= total
    elif anchor[0] == "m":
        x -= total / 2
    for c in s:
        d.text((x, y), c, font=f, fill=fill, anchor="l" + anchor[1])
        x += f.getlength(c) + tracking * S


def vgrad(w, h, stops):
    hh = int(h)
    ys = np.linspace(0, 1, hh)
    cols = np.zeros((hh, 3), dtype=np.float64)
    for i in range(len(stops) - 1):
        p0, c0 = stops[i]
        p1, c1 = stops[i + 1]
        m = (ys >= p0) & (ys <= p1)
        t = (ys[m] - p0) / max(p1 - p0, 1e-6)
        for k in range(3):
            cols[m, k] = c0[k] + (c1[k] - c0[k]) * t
    cols[: int(hh * stops[0][0])] = stops[0][1]
    cols[int(hh * stops[-1][0]) :] = stops[-1][1]
    return Image.fromarray(np.repeat(cols[:, None, :], int(w), axis=1).astype(np.uint8), "RGB")


def hexc(t):
    return tuple(int(t[i : i + 2], 16) for i in (1, 3, 5))


def ridge_points(w, base_y, amp, phase, step=0.03):
    """与宣传片同源的平滑山脊：三条不同频率的正弦叠加，避免"锯齿纸片"感"""
    pts = []
    xx = 0.0
    while xx <= 1.0001:
        x = xx * w
        y = base_y - amp * (
            0.5 * math.sin(x * 0.004 + phase)
            + 0.3 * math.sin(x * 0.011 + phase * 1.7)
            + 0.2 * math.sin(x * 0.023 + phase * 0.7)
        )
        pts.append((x, y))
        xx += step
    return pts


def scene(w, h):
    """深绿山脊 + 琥珀日轮 + 云海雾带"""
    rng = random.Random(20261210)
    w, h = int(w * S), int(h * S)

    img = vgrad(
        w,
        h,
        [(0.00, hexc("#061009")), (0.30, hexc("#0a1d14")), (0.62, hexc("#0e2a1e")), (1.00, hexc("#050f0a"))],
    ).convert("RGB")

    yy, xx = np.mgrid[0:h, 0:w]
    base = np.array(img).astype(np.float64)

    # 日轮与光晕
    cx, cy = w * 0.72, h * 0.516
    rx, ry = w * 0.52, h * 0.62
    d = np.sqrt(((xx - cx) / rx) ** 2 + ((yy - cy) / ry) ** 2)
    glow = np.clip(1 - d, 0, 1) ** 1.7
    a_glow = glow * 0.46
    base = base * (1 - a_glow[..., None]) + np.array([201, 130, 47], dtype=np.float64) * a_glow[..., None]

    dd = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2)
    r_sun = w * 0.026
    disc = np.clip((r_sun - dd) / (r_sun * 0.55), 0, 1)
    base = base * (1 - disc[..., None]) + np.array([255, 238, 196], dtype=np.float64) * disc[..., None]
    img = Image.fromarray(np.clip(base, 0, 255).astype(np.uint8), "RGB")

    def mist_band(center, height, alpha, blur, tint=hexc("#e9dfc6")):
        band = Image.new("RGBA", (w, int(h * height)), (0, 0, 0, 0))
        bd = ImageDraw.Draw(band)
        for i in range(band.height):
            t = i / band.height
            a = int(alpha * 255 * math.sin(math.pi * min(1, max(0, t)) ** 0.7))
            bd.line([(0, i), (w, i)], fill=tint + (max(0, a),))
        band = band.filter(ImageFilter.GaussianBlur(blur * S))
        out = img.convert("RGBA")
        out.alpha_composite(band, (0, int(h * center - band.height / 2)))
        return out.convert("RGB")

    # 高空薄云
    wisp = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    wd = ImageDraw.Draw(wisp)
    for i in range(5):
        y = h * (0.10 + 0.032 * i + rng.uniform(-0.008, 0.008))
        x0 = w * rng.uniform(-0.05, 0.45)
        x1 = x0 + w * rng.uniform(0.30, 0.58)
        th = h * rng.uniform(0.006, 0.011)
        wd.ellipse([x0, y - th, x1, y + th], fill=(255, 248, 231, rng.randint(18, 40)))
    wisp = wisp.filter(ImageFilter.GaussianBlur(7 * S))
    rgba = img.convert("RGBA")
    rgba.alpha_composite(wisp)
    img = rgba.convert("RGB")

    def ridge(base_y, amp, phase, color, alpha=1.0, blur=0.8):
        layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        dr = ImageDraw.Draw(layer)
        pts = ridge_points(w, base_y * h, amp * h, phase) + [(w, h), (0, h)]
        dr.polygon(pts, fill=color + (int(alpha * 255),))
        if blur:
            layer = layer.filter(ImageFilter.GaussianBlur(blur * S))
        return layer

    # 远山（雾中淡出）
    img = Image.alpha_composite(
        img.convert("RGBA"), ridge(0.462, 0.034, 1.3, hexc("#3f6d58"), 0.55, 2.0)
    ).convert("RGB")
    img = mist_band(0.492, 0.040, 0.14, 10)

    # 中山（日轮压在脊线上）
    img = Image.alpha_composite(
        img.convert("RGBA"), ridge(0.532, 0.036, 3.1, hexc("#163a2b"), 0.98, 0.9)
    ).convert("RGB")
    img = mist_band(0.570, 0.034, 0.12, 8)

    # 近山
    img = Image.alpha_composite(
        img.convert("RGBA"), ridge(0.612, 0.030, 5.2, hexc("#04120c"), 1.0, 0.6)
    ).convert("RGB")

    # 暗角
    d2 = np.sqrt(((xx - w / 2) / (w * 0.72)) ** 2 + ((yy - h * 0.46) / (h * 0.86)) ** 2)
    vig = np.clip((d2 - 0.70) / 0.62, 0, 1) ** 1.5 * 0.42
    b2 = np.array(img).astype(np.float64)
    out = b2 * (1 - vig[..., None]) + np.array([3, 10, 7], dtype=np.float64) * vig[..., None]
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), "RGB")


def main():
    canvas = Image.new("RGBA", (W * S, H * S), CREAM + (255,))

    # 顶部深绿条（横向渐变）
    bar_arr = np.zeros((int(38 * S), int(W * S), 3), dtype=np.uint8)
    xs = np.linspace(0, 1, int(W * S))
    for k in range(3):
        bar_arr[:, :, k] = (GREEN_BAR_A[k] + (GREEN_BAR_B[k] - GREEN_BAR_A[k]) * xs)[None, :]
    canvas.paste(Image.fromarray(bar_arr, "RGB"), (0, 0))

    # 页眉
    text(canvas, (79, 104), "深圳城市职业学院（深圳技师学院）", 23, 700, INK)
    text(canvas, (1181, 104), "智能创造者实验班", 23, 600, INK, anchor="rt")
    ImageDraw.Draw(canvas).line([(79 * S, 168 * S), (1181 * S, 168 * S)], fill=(23, 27, 26, 82), width=S)

    # 品牌行
    f42 = F(42, 800)
    text(canvas, (79, 200), "晓山青", 42, 800, GREEN_DEEP)
    x = 79 + f42.getlength("晓山青") / S + 8
    text(canvas, (x, 200), "/", 42, 700, AMBER)
    x += f42.getlength("/") / S + 8
    text(canvas, (x, 200), "Viridiore", 42, 700, (31, 78, 61))
    text(canvas, (1181, 208), "05 / 20", 26, 500, MUTED, anchor="rt")

    # 主标题
    text(canvas, (71, 296), "山顶云海", 152, 900, INK, tracking=2)
    text(canvas, (71, 474), "预报工具", 152, 900, INK, tracking=2)

    # 副标题
    text(canvas, (80, 676), "结合海拔与天气，算出「能不能看到」的概率——不是评分，是明天能对账的数字。", 26, 600, (34, 40, 42))

    # 主视觉卡
    hero = scene(1103, 838)
    paste_rounded(canvas, hero, 79, 744, 1103, 838, 30, shadow=(0, 16, 26, 44))

    # 概率面板
    pw, ph, px, py = 330, 280, 116, 774
    panel = Image.new("RGBA", (int(pw * S), int(ph * S)), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rounded_rectangle(
        [0, 0, int(pw * S) - 1, int(ph * S) - 1],
        radius=int(18 * S),
        fill=PANEL + (232,),
        outline=PANEL_EDGE + (90,),
        width=S,
    )
    canvas.alpha_composite(panel, (int(px * S), int(py * S)))
    text(canvas, (px + 30, py + 24), "梧桐山 · 示例", 24, 600, (255, 255, 255))
    text(canvas, (px + 30, py + 56), "15", 108, 900, (255, 255, 255), tracking=-2)
    f15 = F(108, 900)
    text(canvas, (px + 30 + f15.getlength("15") / S + 2, py + 96), "%", 44, 700, (255, 255, 255))
    text(canvas, (px + 30, py + 176), "云海概率", 20, 600, CREAM_TEXT)
    text(canvas, (px + 30, py + 204), "本模式前 15%", 20, 600, CREAM_TEXT)

    # 悬浮界面卡（裁到「建议」那段就停，避免切在半行上）
    shot = Image.open(os.path.join(ROOT, "shots", "desktop-chase.png")).convert("RGB")
    sw = shot.size[0]
    crop = shot.crop((0, 0, sw, int(430 / 1015 * sw)))
    paste_rounded(canvas, crop, 110, 1280, 1015, 430, 16, shadow=(0, 18, 30, 58))

    # 页脚
    text(canvas, (79, 1872), "团队路演界面示例", 24, 700, (42, 49, 50))
    text(canvas, (1026, 1872), "扫码看项目", 24, 700, (42, 49, 50), anchor="rt")

    # 二维码（3px 整数倍模块，保证锐利）
    qr = json.load(open(os.path.join(HERE, "qr-matrix.json"), encoding="utf-8"))
    m = qr["matrix"]
    mod, quiet = 3, 2
    n = (len(m) + quiet * 2) * mod
    box = Image.new("RGB", (n * S, n * S), (255, 255, 255))
    bd = ImageDraw.Draw(box)
    for r, row in enumerate(m):
        for c, v in enumerate(row):
            if v:
                x0 = (c + quiet) * mod * S
                y0 = (r + quiet) * mod * S
                bd.rectangle([x0, y0, x0 + mod * S - 1, y0 + mod * S - 1], fill=(11, 23, 17))
    canvas.paste(box, (int(1046 * S), int(1814 * S)))

    out = canvas.convert("RGB").resize((W, H), Image.LANCZOS)
    out.save(OUT, "PNG")
    print("saved", OUT, out.size)


if __name__ == "__main__":
    main()