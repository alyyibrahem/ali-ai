# reel-studio

Turn a shot list into a vertical video. 1080x1920 MP4 out, Arabic text that
actually renders, transitions, captions, music — all with ffmpeg, on your own
machine, with **no API keys and no paid services**.

Built for reels and Shorts: dark background, gold `#D8B054`, orange `#F2761F`,
9:16, 30fps.

> **بالعربي باختصار:** ده ريبو فيه خط إنتاج كامل للفيديو الرأسي. بتكتب ملف
> JSON فيه المشاهد والنص، وتشغّل أمر واحد، فيطلعلك MP4 مقاس 1080×1920 فيه
> النص العربي والانتقالات والمونتاج. كله بـ ffmpeg على جهازك، من غير أي مفتاح
> API ولا اشتراك. تقدر تخلّي أي agent (Antigravity / Codex / Claude Code) هو
> اللي يكتب الملف ويشغّل الأوامر — اقرأ `AGENTS.md`.

---

## What it does

- **Shot list in, video out.** Each shot is a background (gradient, image or
  clip), a duration, and text with an entrance animation.
- **Arabic that renders correctly.** Text goes through libass, which does
  proper Arabic shaping and right-to-left layout. Two Arabic fonts are bundled.
- **Montage mode.** Cut several existing clips together with trims,
  transitions and one consistent grade.
- **Audio.** A looped music bed plus any extra tracks (a voiceover, for
  example), mixed and normalised to -14 LUFS.
- **Deterministic.** Same input, same output. No model in the loop at render
  time.

## Requirements

- Linux or macOS, `python3` (3.8+), `ffmpeg` with libass.
- Nothing else. No pip install, no node, no account.

```bash
./setup.sh          # installs ffmpeg + registers the fonts
./bin/reel doctor   # tells you what is missing
```

## 60-second start

```bash
./bin/reel demo                                    # renders two example videos
./bin/reel render examples/sample_shotlist.json -o out/my.mp4
./bin/reel frames out/my.mp4 --at 1,4,7            # look at what came out
```

Then write your own shot list — `./bin/reel init my-reel -n 5` scaffolds one.

## Letting an agent drive it

Point any coding agent at the repo and give it a plain instruction:

> "Make a 20-second reel about why nobody watches your content. Four shots,
> Arabic, gold on black, save it to out/reel.mp4."

The agent reads `AGENTS.md`, writes the shot list, renders, checks the frames
and hands you the file. Works with Antigravity, Codex, Claude Code, Gemini CLI
or anything else that can run bash. See `QUICKSTART.md` for the free route.

## Commands

| command | what it does |
|---|---|
| `./bin/reel render file.json -o out.mp4` | render a shot list |
| `./bin/reel montage file.json -o out.mp4` | cut existing clips together |
| `./bin/reel demo` | render the bundled examples |
| `./bin/reel doctor [--test]` | check the environment, optionally render a test card |
| `./bin/reel frames video.mp4 --at 1,4,7` | grab stills for review |
| `./bin/reel probe video.mp4` | print width/height/duration/fps/audio |
| `./bin/reel init name -n 5` | scaffold a shot list |

## The shot list format

Full reference in [AGENTS.md](AGENTS.md#4-shot-list-schema). The shape:

```jsonc
{
  "theme": "funnel",
  "grade": "warm-dark",
  "audio": { "music": "assets/music/bed.mp3", "music_volume": 0.3 },
  "shots": [
    { "duration": 3.2,
      "source": { "type": "gradient" },
      "transition": { "type": "fade", "duration": 0.35 },
      "text": [ { "value": "٩٠٪ من المحتوى محدش بيشوفه",
                  "style": "title", "anim": "words" } ] }
  ]
}
```

## No paid keys — what that means in practice

Nothing in this repo calls a paid API, and nothing needs a key to render.

What it therefore does **not** do on its own:

- **Generate voiceover.** Bring your own audio file and put it in
  `audio.tracks`. If you want TTS, that is a separate service with its own
  account and cost — this repo will happily mix the file once you have it.
- **Generate images or clips.** Bring stills or footage, or use the built-in
  gradient backgrounds. Image/video generation needs its own account elsewhere.
- **Generate music.** Bring a track you have the right to use.

Everything else — layout, animation, transitions, Arabic text, captions,
mixing, encoding — runs free and offline.

## Notes

- Fonts: Noto Kufi Arabic and Noto Sans Arabic, SIL Open Font License
  (`FONT-LICENSE.txt`).
- Renders at 1080x1920 take roughly 1–2 minutes per 15 seconds of video on a
  small cloud box; use `--preset ultrafast` while drafting.
- If Arabic comes out as boxes, your ffmpeg has no libass. `./bin/reel doctor`
  says so.

## Engines: ffmpeg, HyperFrames, Remotion

The shot list JSON is the input for all three engines; the app only changes the
`engine` value it sends. `render/engines.py` turns the same shot list into the
engine's project (backgrounds from `stills.py`, the first line of on-screen
text, the voice-over tracks from `voiceover.py`):

```bash
python3 render/engines.py hf       out/shotlist.json out   # out/hf/index.html
python3 render/engines.py remotion out/shotlist.json out   # out/remotion/props.json + public/
npx hyperframes render out/hf -o out/reel.mp4 --fps 30
cd render/remotion && npx remotion render src/index.ts Reel ../../out/reel.mp4 \
  --props=../../out/remotion/props.json --public-dir=../../out/remotion/public
```

Both engines render in the same GitHub Actions workflow (`.github/workflows/render.yml`,
input `engine`), so nothing new is needed to run them: they are free on the
public repo, exactly like the FFmpeg path. Arabic text comes from the fonts in
`render/fonts`, copied next to each engine's assets, so a cloud runner has the
same glyphs.
