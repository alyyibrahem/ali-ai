"""Voice-over for a reel: one Egyptian-Arabic mp3 per shot, then rewrite the
shot list so each shot lasts as long as its line and the audio rides along as
tracks the renderer mixes in.

Runs inside the render job. Default voice is Gemini TTS (gemini-2.5-flash-preview-tts,
voice Achird, ar-EG) on the Gemini key the app already uses, passed in as a job
secret. Edge TTS stays available with VOICE=edge but is not the default.

  python3 render/voiceover.py out/shotlist.json out

If anything fails the shot list is left untouched and out/voice.json records
why, so the app can say the video came out silent.
"""

import base64
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request

ENGINE = os.environ.get("VOICE_ENGINE", "gemini").lower()
GEMINI_MODEL = os.environ.get("GEMINI_TTS_MODEL", "gemini-2.5-flash-preview-tts")
GEMINI_VOICE = os.environ.get("GEMINI_TTS_VOICE", "Achird")
LANG = os.environ.get("VOICE_LANG", "ar-EG")
EDGE_VOICE = os.environ.get("VOICE", "ar-EG-ShakirNeural")
PAD = 0.45  # a breath after each line
MIN_SHOT = 1.8
FFMPEG = os.environ.get("FFMPEG", "ffmpeg")
FFPROBE = os.environ.get("FFPROBE", "ffprobe")


def probe_duration(path):
    out = subprocess.run(
        [FFPROBE, "-v", "error", "-show_entries", "format=duration",
         "-of", "default=nw=1:nk=1", path],
        capture_output=True, text=True, check=True,
    ).stdout.strip()
    return float(out)


def speak_gemini(text, out_path):
    key = os.environ.get("GEMINI_API_KEY", "")
    if not key:
        raise RuntimeError("GEMINI_API_KEY is not set on the job")
    body = {
        "contents": [{"role": "user", "parts": [{"text": text}]}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {
                "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": GEMINI_VOICE}},
                "languageCode": LANG,
            },
        },
    }
    req = urllib.request.Request(
        "https://generativelanguage.googleapis.com/v1beta/models/%s:generateContent" % GEMINI_MODEL,
        data=json.dumps(body).encode(),
        headers={"content-type": "application/json", "x-goog-api-key": key},
        method="POST",
    )
    # The free TTS quota is small and it rate-limits a burst of shots, so a
    # 429 is waited out instead of dropping that line from the video.
    attempt = 0
    while True:
        try:
            with urllib.request.urlopen(req, timeout=120) as response:
                data = json.load(response)
            break
        except urllib.error.HTTPError as error:
            attempt += 1
            # A per-day cap cannot be waited out inside a render job.
            detail = error.read().decode("utf-8", "replace") if error.code == 429 else ""
            if "per day" in detail or error.code not in (429, 500, 502, 503, 504) or attempt > 3:
                raise
            wait = (6, 18, 40)[attempt - 1]
            print("gemini tts %s, retry %d in %ds" % (error.code, attempt, wait))
            time.sleep(wait)
        except (urllib.error.URLError, TimeoutError, OSError) as error:
            # A dropped or stalled connection costs that shot its line, so the
            # request is simply made again.
            attempt += 1
            if attempt > 3:
                raise
            wait = (4, 12, 30)[attempt - 1]
            print("gemini tts connection problem (%s), retry %d in %ds" % (str(error)[:60], attempt, wait))
            time.sleep(wait)
    part = data["candidates"][0]["content"]["parts"][0]["inlineData"]
    raw = base64.b64decode(part["data"])
    pcm = out_path + ".pcm"
    with open(pcm, "wb") as handle:
        handle.write(raw)
    subprocess.run(
        [FFMPEG, "-y", "-f", "s16le", "-ar", "24000", "-ac", "1", "-i", pcm,
         "-b:a", "160k", out_path],
        capture_output=True, check=True, timeout=120,
    )
    os.remove(pcm)
    return probe_duration(out_path)


def speak_edge(text, out_path):
    subprocess.run(
        [sys.executable, "-m", "edge_tts", "--voice", EDGE_VOICE,
         "--text", text, "--write-media", out_path],
        capture_output=True, text=True, check=True, timeout=90,
    )
    return probe_duration(out_path)


def speak(text, out_path):
    if ENGINE == "edge":
        return speak_edge(text, out_path)
    return speak_gemini(text, out_path)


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
    failures = []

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
        except urllib.error.HTTPError as error:
            detail = error.read()[:160].decode("utf-8", "replace")
            failures.append("shot %d: HTTP %s %s" % (index, error.code, detail))
            at += float(shot.get("duration") or 2.0)
            continue
        except Exception as error:  # keep going, the video can still ship
            failures.append("shot %d: %s" % (index, str(error)[:160]))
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

    status = {"engine": ENGINE, "lines": made, "failed": failures}
    if not made:
        status["status"] = "failed"
        status["reason"] = failures[0] if failures else "no lines to speak"
        print("no voice-over produced: %s" % status["reason"])
        with open(os.path.join(outdir, "voice.json"), "w", encoding="utf-8") as handle:
            json.dump(status, handle, ensure_ascii=False)
        return 0

    project["audio"] = {"silence": False, "tracks": tracks}
    with open(shotlist_path, "w", encoding="utf-8") as handle:
        json.dump(project, handle, ensure_ascii=False, indent=2)
    status["status"] = "ok" if not failures else "partial"
    status["seconds"] = at
    with open(os.path.join(outdir, "voice.json"), "w", encoding="utf-8") as handle:
        json.dump(status, handle, ensure_ascii=False)
    print("voice-over ready: %d lines, %.2fs total%s"
          % (made, at, "" if not failures else " (%d lines failed)" % len(failures)))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
