"""Backgrounds for a reel: one image per shot.

Default is a generated graphic - a warm gold glow on near-black, thin gold
geometry and film grain, varied per shot - so a reel never sits on a flat black
frame. When HF_TOKEN is set the same function calls Hugging Face
(FLUX.1-schnell) instead and the rest of the pipeline does not change: one
switch, no rebuild.

  python3 render/stills.py out/shotlist.json out
"""

import json
import math
import os
import random
import sys

from PIL import Image, ImageDraw, ImageFilter

W, H = 1080, 1920
GOLD = (214, 178, 106)
GOLD_DIM = (120, 96, 52)
BG_TOP = (10, 10, 11)
BG_BOTTOM = (24, 17, 9)
HF_MODEL = os.environ.get("HF_IMAGE_MODEL", "black-forest-labs/FLUX.1-schnell")


# ----------------------------------------------------------------- graphics --
def _gradient():
    img = Image.new('RGB', (W, H), BG_TOP)
    draw = ImageDraw.Draw(img)
    for y in range(H):
        t = y / (H - 1)
        # ease so most of the frame stays dark and the warmth sits at the bottom
        t = t ** 0.85
        color = tuple(int(BG_TOP[i] + (BG_BOTTOM[i] - BG_TOP[i]) * t) for i in range(3))
        draw.line([(0, y), (W, y)], fill=color)
    return img


def _glow(img, cx, cy, radius, strength, tint=GOLD):
    layer = Image.new('RGB', (W, H), (0, 0, 0))
    draw = ImageDraw.Draw(layer)
    steps = 26
    for i in range(steps, 0, -1):
        r = radius * i / steps
        alpha = int(strength * (1 - i / steps) ** 1.7 * 255)
        if alpha <= 0:
            continue
        draw.ellipse([cx - r, cy - r * 1.15, cx + r, cy + r * 1.15],
                     fill=(tint[0] * alpha // 255, tint[1] * alpha // 255, tint[2] * alpha // 255))
    layer = layer.filter(ImageFilter.GaussianBlur(radius * 0.12))
    return Image.blend(img, Image.blend(img, layer, 0.85), 0.55)


def _grain(img, amount=13):
    noise = Image.effect_noise((W, H), 42).convert('L')
    noise = noise.point(lambda v: int((v - 128) * amount / 128 + 128))
    return Image.blend(img, Image.merge('RGB', (noise, noise, noise)), 0.055)


def _vignette(img):
    mask = Image.new('L', (W, H), 0)
    draw = ImageDraw.Draw(mask)
    draw.ellipse([-W * 0.35, -H * 0.22, W * 1.35, H * 1.22], fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(240))
    black = Image.new('RGB', (W, H), (4, 4, 5))
    return Image.composite(img, black, mask)


def _shapes(img, seed):
    rnd = random.Random(seed)
    layer = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    style = seed % 3
    if style == 0:  # concentric arcs sweeping a corner
        cx, cy = int(W * 0.8), int(H * 0.74)
        for i in range(6):
            r = int(W * (0.2 + i * 0.12))
            draw.arc([cx - r, cy - r, cx + r, cy + r], start=196, end=344,
                     fill=(*GOLD, 150 - i * 18), width=3)
    elif style == 1:  # dot grid fading upward + one bold diagonal
        step = 48
        for x in range(step, W, step):
            for y in range(int(H * 0.42), H, step):
                if rnd.random() < 0.6:
                    fade = int(150 * (y / H) ** 0.6)
                    draw.ellipse([x, y, x + 3, y + 3], fill=(*GOLD, fade))
        draw.line([(-40, int(H * 0.9)), (W + 40, int(H * 0.52))], fill=(*GOLD, 110), width=2)
    else:  # thin gold frame + hairlines
        m = 64
        draw.rectangle([m, m, W - m, H - m], outline=(*GOLD, 120), width=2)
        for i in range(5):
            off = int(H * (0.3 + i * 0.12))
            draw.line([(m, off), (W - m, off - 150)], fill=(*GOLD_DIM, 90), width=1)
    layer = layer.filter(ImageFilter.GaussianBlur(0.6))
    return Image.alpha_composite(img.convert('RGBA'), layer).convert('RGB')


def _light_streak(img, seed):
    # a soft beam from the top corner, so the frame reads as lit, not flat
    layer = Image.new('RGB', (W, H), (0, 0, 0))
    draw = ImageDraw.Draw(layer)
    x0 = int(W * (0.15 if seed % 2 == 0 else 0.85))
    draw.polygon([(x0, -200), (x0 + 260, -200), (x0 + 90, H), (x0 - 170, H)],
                 fill=(38, 30, 16))
    layer = layer.filter(ImageFilter.GaussianBlur(180))
    return Image.blend(img, Image.blend(img, layer, 1.0), 0.35)


def graphic_background(index, total):
    img = _gradient()
    cx = int(W * (0.24 if index % 2 == 0 else 0.74))
    cy = int(H * (0.34 + 0.08 * math.sin(index)))
    img = _glow(img, cx, cy, int(W * 0.66), 0.95)
    img = _light_streak(img, index)
    img = _shapes(img, index + 1)
    img = _grain(img)
    img = _vignette(img)
    return img


# --------------------------------------------------------------- huggingface --
def hf_image(prompt, out_path, token):
    import urllib.request
    body = json.dumps({'inputs': prompt, 'parameters': {'width': 1080, 'height': 1920}}).encode()
    req = urllib.request.Request(
        f'https://api-inference.huggingface.co/models/{HF_MODEL}',
        data=body,
        headers={'authorization': f'Bearer {token}', 'content-type': 'application/json'},
        method='POST')
    with urllib.request.urlopen(req, timeout=180) as response:
        data = response.read()
    if len(data) < 5000:
        raise RuntimeError('hugging face returned %d bytes' % len(data))
    open(out_path, 'wb').write(data)


def prompt_for(shot, title):
    for block in shot.get('text') or []:
        if block.get('value'):
            return (f'{block["value"]}. cinematic vertical photo, dark near-black background, '
                    f'warm gold rim light, moody, high contrast, no text, 9:16. theme: {title}')
    return f'{title}. cinematic vertical photo, dark near-black, warm gold light, no text, 9:16'


def main():
    if len(sys.argv) < 3:
        raise SystemExit('usage: stills.py <shotlist.json> <outdir>')
    shotlist_path, outdir = sys.argv[1], sys.argv[2]
    with open(shotlist_path, 'r', encoding='utf-8') as handle:
        project = json.load(handle)
    shots = project.get('shots') or []
    title = project.get('title') or 'reel'
    token = os.environ.get('HF_TOKEN', '')
    engine = 'huggingface' if token else 'graphic'
    made = 0

    for index, shot in enumerate(shots):
        out_path = os.path.abspath(os.path.join(outdir, 'img_%02d.jpg' % index))
        try:
            if engine == 'huggingface':
                hf_image(prompt_for(shot, title), out_path, token)
            else:
                graphic_background(index, len(shots)).save(out_path, quality=92)
            made += 1
        except Exception as error:  # noqa: BLE001
            print('shot %d background failed (%s), using a plain gradient' % (index, str(error)[:120]))
            continue
        shot['source'] = {'type': 'image', 'path': out_path, 'zoom': 0.1}

    if made:
        with open(shotlist_path, 'w', encoding='utf-8') as handle:
            json.dump(project, handle, ensure_ascii=False, indent=2)
    print('backgrounds: %d of %d shots, engine=%s' % (made, len(shots), engine))
    with open(os.path.join(outdir, 'stills.json'), 'w', encoding='utf-8') as handle:
        json.dump({'made': made, 'total': len(shots), 'engine': engine}, handle, ensure_ascii=False)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
