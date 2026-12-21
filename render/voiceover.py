"""Voice-over for a reel: one Egyptian-Arabic mp3 per shot, then rewrite the
shot list so each shot lasts as long as its line and the audio rides along as
tracks the renderer mixes in.

Runs inside the render job (no keys, no WebSocket from the Worker):
  python3 render/voiceover.py out/shotlist.json out

If anything fails the shot list is left untouched and the video renders silent -
a silent reel is better than no reel.
"""

import json
import os
import subprocess
import sys

VOICE = os.environ.get("VOICE", "ar-EG-SalmaNeural")
PAD = 0.45  # a breath after each line
MIN_SHOT = 1.8


def probe_duration(path):
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "default=nw=1:nk=1", path],
        capture_output=True, text=True, check=True,
    ).stdout.strip()
    return float(out)


def speak(text, out_path):
    subprocess.run(
        [sys.executable, "-m", "edge_tts", "--voice", VOICE,
         "--text", text, "--write-media", out_path],
        capture_output=True, text=True, check=True, timeout=90,
    )
    return probe_duration(out_path)


def main():
    if len(sys.argv) < 3:
        raise SystemExit("usage: voiceover.py <shotlist.json> <outdir>")
    shotlist_path, outdir = sys.argv[1], sys.argv[2]
    with open(shotlist_path, "r", encoding="utf-8") as handle:
        project = json.load(handle)
    shots = project.get("shots") or []
    tracks = []
    at = 0.0
    made = 0

    for index, shot in enumerate(shots):
        captions = shot.get("captions") or []
        text = (captions[0].get("text") if captions else "") or ""
        if not text.strip():
            for block in shot.get("text") or []:
                if block.get("value"):
                    text = block["value"]
                    break
        text = " ".join(str(text).split())
        if not text:
            at += float(shot.get("duration") or 2.0)
            continue

        mp3 = os.path.abspath(os.path.join(outdir, "vo_%02d.mp3" % index))
        try:
            seconds = speak(text, mp3)
        except Exception as error:  # keep going, the video can still ship
            print("voice failed for shot %d: %s" % (index, str(error)[:160]))
            at += float(shot.get("duration") or 2.0)
            continue

        duration = max(MIN_SHOT, round(seconds + PAD, 2))
        shot["duration"] = duration
        for caption in captions:
            caption["start"] = 0.25
            caption["end"] = round(max(1.0, duration - 0.15), 2)
        tracks.append({"path": mp3, "start": round(at, 3), "volume": 1.0})
        at = round(at + duration, 3)
        made += 1
        print("shot %d: %.2fs of voice -> shot %.2fs" % (index, seconds, duration))

    if not made:
        print("no voice-over produced; leaving the shot list as it was")
        return 0

    project["audio"] = {"silence": False, "tracks": tracks}
    with open(shotlist_path, "w", encoding="utf-8") as handle:
        json.dump(project, handle, ensure_ascii=False, indent=2)
    print("voice-over ready: %d lines, %.2fs total" % (made, at))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
