"""Prepare a shot list for the HyperFrames or Remotion engine.

The shot list JSON is the same one the FFmpeg engine (reelstudio) renders, so
the app never has to know which engine will run: it sends the same input and
picks an engine name.

  python3 render/engines.py hf       out/shotlist.json out
  python3 render/engines.py remotion out/shotlist.json out

Both engines get, per shot: the generated background (img_XX.jpg from
stills.py), the first line of on-screen text, and the shot duration. The
voice-over tracks written by voiceover.py (out/vo_XX.mp3) are placed at their
start times. Nothing is downloaded here: every asset is local.
"""

import json
import os
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
FONTS = os.path.join(HERE, 'fonts')
FONT_FILES = ('NotoKufiArabic-Bold.ttf', 'Cairo-Black.ttf')
GOLD = '#d6b26a'
BG = '#0a0a0b'


def shot_text(shot):
    for caption in shot.get('captions') or []:
        if str(caption.get('text') or '').strip():
            return ' '.join(str(caption['text']).split())
    for block in shot.get('text') or []:
        if str(block.get('value') or '').strip():
            return ' '.join(str(block['value']).split())
    return ''


def shot_at(shot):
    for block in shot.get('text') or []:
        if block.get('at') is not None:
            return float(block['at'])
    return 0.2


def load(shotlist_path):
    with open(shotlist_path, 'r', encoding='utf-8') as handle:
        project = json.load(handle)
    size = project.get('size') or [1080, 1920]
    return project, int(size[0]), int(size[1]), int(project.get('fps') or 30)


def images_and_audio(project, outdir, dest_dir):
    """Copy the assets the engines reference into their own project folder."""
    os.makedirs(dest_dir, exist_ok=True)
    shots = []
    for index, shot in enumerate(project.get('shots') or []):
        image = os.path.join(outdir, 'img_%02d.jpg' % index)
        name = None
        if os.path.exists(image):
            name = 'img_%02d.jpg' % index
            shutil.copyfile(image, os.path.join(dest_dir, name))
        shots.append({
            'image': name,
            'duration': float(shot.get('duration') or 2.0),
            'text': shot_text(shot),
            'at': shot_at(shot),
        })
    tracks = []
    for index, track in enumerate((project.get('audio') or {}).get('tracks') or []):
        path = track.get('path')
        if not path or not os.path.exists(path):
            continue
        name = 'vo_%02d.mp3' % index
        shutil.copyfile(path, os.path.join(dest_dir, name))
        tracks.append({'src': name, 'start': float(track.get('start') or 0), 'volume': float(track.get('volume') or 1)})
    for font in FONT_FILES:
        source = os.path.join(FONTS, font)
        if os.path.exists(source):
            shutil.copyfile(source, os.path.join(dest_dir, font))
    return shots, tracks


def esc(text):
    return (str(text).replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
            .replace('"', '&quot;'))


def build_hf(project, outdir, width, height, fps, dest):
    assets = os.path.join(dest, 'assets')
    shots, tracks = images_and_audio(project, outdir, assets)
    total = sum(shot['duration'] for shot in shots) or 1.0
    body = []
    at = 0.0
    for index, shot in enumerate(shots):
        duration = round(shot['duration'], 3)
        if shot['image']:
            body.append(
                '    <img id="bg-%d" class="bg clip" src="assets/%s" data-start="%.3f" data-duration="%.3f" alt="">'
                % (index, shot['image'], at, duration))
        if shot['text']:
            body.append(
                '    <h1 id="line-%d" class="line clip" data-start="%.3f" data-duration="%.3f">%s</h1>'
                % (index, round(at + shot['at'], 3), round(max(0.4, duration - shot['at']), 3), esc(shot['text'])))
        at = round(at + duration, 3)
    for index, track in enumerate(tracks):
        body.append('    <audio id="vo-%d" src="assets/%s" data-start="%.3f" data-volume="%.2f"></audio>'
                    % (index, track['src'], track['start'], track['volume']))
    html = """<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<style>
  @font-face { font-family: 'Kufi'; src: url('assets/NotoKufiArabic-Bold.ttf') format('truetype'); font-weight: 700; }
  @font-face { font-family: 'Cairo'; src: url('assets/Cairo-Black.ttf') format('truetype'); font-weight: 900; }
  html, body { margin: 0; padding: 0; background: %(bg)s; }
  .stage { position: relative; width: %(w)dpx; height: %(h)dpx; overflow: hidden; background: %(bg)s; font-family: 'Kufi', sans-serif; }
  .bg { position: absolute; inset: 0; width: 100%%; height: 100%%; object-fit: cover; }
  .line { position: absolute; left: 80px; right: 80px; top: 760px; margin: 0; text-align: center;
          color: %(gold)s; font-size: 76px; font-weight: 700; line-height: 1.35; }
</style>
</head>
<body>
<div id="stage" class="stage" data-composition-id="reel" data-width="%(w)d" data-height="%(h)d"
     data-fps="%(fps)d" data-duration="%(total).3f" data-no-timeline>
%(body)s
</div>
</body>
</html>
""" % {'bg': BG, 'gold': GOLD, 'w': width, 'h': height, 'fps': fps, 'total': total, 'body': '\n'.join(body)}
    os.makedirs(dest, exist_ok=True)
    with open(os.path.join(dest, 'index.html'), 'w', encoding='utf-8') as handle:
        handle.write(html)
    print('hyperframes composition: %s (%d shots, %.2fs)' % (os.path.join(dest, 'index.html'), len(shots), total))


def build_remotion(project, outdir, width, height, fps, dest):
    public = os.path.join(dest, 'public')
    shots, tracks = images_and_audio(project, outdir, public)
    props = {'fps': fps, 'width': width, 'height': height, 'font': 'Kufi', 'shots': shots, 'audio': tracks}
    os.makedirs(dest, exist_ok=True)
    with open(os.path.join(dest, 'props.json'), 'w', encoding='utf-8') as handle:
        json.dump(props, handle, ensure_ascii=False, indent=2)
    print('remotion props: %s (%d shots, %d audio tracks)'
          % (os.path.join(dest, 'props.json'), len(shots), len(tracks)))


def main(argv):
    if len(argv) < 4:
        raise SystemExit('usage: engines.py <hyperframes|hf|remotion> <shotlist.json> <outdir>')
    engine, shotlist_path, outdir = argv[1], argv[2], argv[3]
    engine = {'hyperframes': 'hf', 'hf': 'hf', 'remotion': 'remotion'}.get(engine, engine)
    project, width, height, fps = load(shotlist_path)
    if engine == 'hf':
        build_hf(project, outdir, width, height, fps, os.path.join(outdir, 'hf'))
    elif engine == 'remotion':
        build_remotion(project, outdir, width, height, fps, os.path.join(outdir, 'remotion'))
    else:
        raise SystemExit('unknown engine: %s' % engine)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
