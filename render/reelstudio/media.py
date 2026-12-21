"""Thin wrappers around ffmpeg / ffprobe."""

import json
import os
import shutil
import subprocess


class FfmpegError(RuntimeError):
    pass


def ffmpeg_bin():
    path = os.environ.get("REEL_FFMPEG") or shutil.which("ffmpeg")
    if not path:
        raise FfmpegError(
            "ffmpeg not found on PATH. Run ./setup.sh first, or install ffmpeg."
        )
    return path


def ffprobe_bin():
    path = os.environ.get("REEL_FFPROBE") or shutil.which("ffprobe")
    if not path:
        raise FfmpegError(
            "ffprobe not found on PATH. Run ./setup.sh first, or install ffmpeg."
        )
    return path


def run(cmd, quiet=True):
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        stderr = (proc.stderr or "").strip().splitlines()
        tail = "\n".join(stderr[-25:])
        raise FfmpegError("ffmpeg failed:\n  " + " ".join(cmd) + "\n\n" + tail)
    if not quiet and proc.stderr:
        print(proc.stderr.strip()[-2000:])
    return proc


def probe(path):
    """Return width/height/duration/fps/has_audio for a media file."""
    proc = run(
        [
            ffprobe_bin(),
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            path,
        ]
    )
    data = json.loads(proc.stdout or "{}")
    streams = data.get("streams", [])
    video = next((s for s in streams if s.get("codec_type") == "video"), None)
    audio = next((s for s in streams if s.get("codec_type") == "audio"), None)
    info = {
        "path": path,
        "duration": float(data.get("format", {}).get("duration") or 0.0),
        "has_audio": audio is not None,
    }
    if video:
        rate = video.get("r_frame_rate") or "30/1"
        num, _, den = rate.partition("/")
        try:
            fps = round(float(num) / float(den or 1), 3)
        except (ValueError, ZeroDivisionError):
            fps = 0.0
        info.update(
            width=int(video.get("width") or 0),
            height=int(video.get("height") or 0),
            fps=fps,
            codec=video.get("codec_name"),
            pix_fmt=video.get("pix_fmt"),
        )
    return info


def has_filter(name):
    proc = subprocess.run(
        [ffmpeg_bin(), "-hide_banner", "-filters"], capture_output=True, text=True
    )
    return any(name in line for line in (proc.stdout or "").splitlines())
