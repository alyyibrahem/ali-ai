"""Render a shot list into a vertical MP4.

Pipeline stages, each one a plain ffmpeg call so failures are easy to read:

  1. one segment per shot  (gradient / image / clip -> 1080x1920, fps, grade)
  2. join the segments     (hard cuts via concat, transitions via xfade)
  3. burn the text         (one .ass file for the whole timeline)
  4. mix the audio         (music bed + supplied tracks, loudness normalised)

Nothing here needs a paid API key: every frame comes from ffmpeg, the bundled
fonts and whatever images/clips the project points at.
"""

import os
import shutil
import sys

from . import ass as assmod
from . import media
from .theme import get_theme

TRANSITIONS = {
    "none",
    "fade",
    "dissolve",
    "slideleft",
    "slideright",
    "slideup",
    "slidedown",
    "wipeleft",
    "wiperight",
    "circleopen",
    "circleclose",
    "smoothleft",
    "smoothright",
    "radial",
}

GRADES = {
    "none": "",
    "clean": "eq=contrast=1.03:saturation=1.03",
    "warm-dark": (
        "eq=contrast=1.07:brightness=-0.012:saturation=1.06,"
        "colorbalance=rs=0.02:bs=-0.02,vignette=angle=PI/5"
    ),
    "cinematic": (
        "eq=contrast=1.10:brightness=-0.02:saturation=0.96,"
        "colorbalance=rs=0.04:bs=-0.04,vignette=angle=PI/4.2,noise=alls=3:allf=t"
    ),
}

DEFAULT_SIZE = (1080, 1920)
DEFAULT_FPS = 30


def _log(message):
    print(message, flush=True)


def _size_tuple(value):
    if value is None:
        return DEFAULT_SIZE
    if isinstance(value, (list, tuple)) and len(value) == 2:
        return int(value[0]), int(value[1])
    if isinstance(value, str) and "x" in value:
        w, _, h = value.partition("x")
        return int(w), int(h)
    raise ValueError("size must be [width, height] or 'WxH'")


def _hex(value):
    """ffmpeg lavfi wants 0xRRGGBB, not #RRGGBB."""
    return "0x" + str(value).lstrip("#")


def normalize_project(project):
    """Fill defaults and turn clips into shots so both modes share one path."""
    size = _size_tuple(project.get("size"))
    fps = int(project.get("fps") or DEFAULT_FPS)
    theme = get_theme(project.get("theme"), project.get("colors"))

    raw = project.get("shots")
    montage = False
    if not raw:
        raw = project.get("clips") or []
        montage = True
    if not raw:
        raise ValueError("project has no shots (or clips)")

    default_grade = project.get("grade", "warm-dark" if not montage else "cinematic")

    shots = []
    for index, item in enumerate(raw):
        shot = dict(item)
        shot["duration"] = float(shot.get("duration") or 3.0)
        if shot["duration"] <= 0:
            raise ValueError("shot %d has a non-positive duration" % (index + 1))

        if montage and "source" not in shot:
            shot["source"] = {
                "type": "clip",
                "path": shot.get("path") or shot.get("clip"),
                "start": shot.get("start", 0.0),
            }
        source = dict(shot.get("source") or {"type": "gradient"})
        source.setdefault("type", "gradient")
        if source["type"] in ("image", "clip"):
            path = source.get("path")
            if not path:
                raise ValueError("shot %d: %s source needs a path" % (index + 1, source["type"]))
            if not os.path.isabs(path):
                path = os.path.abspath(path)
            if not os.path.exists(path):
                raise FileNotFoundError("shot %d: file not found: %s" % (index + 1, path))
            source["path"] = path
        shot["source"] = source
        shot["grade"] = shot.get("grade", default_grade)

        transition = dict(shot.get("transition") or {})
        if index == 0:
            transition = {"type": "none", "duration": 0.0}
        kind = (transition.get("type") or "none").lower()
        if kind not in TRANSITIONS:
            raise ValueError(
                "shot %d: unknown transition %r (use one of %s)"
                % (index + 1, kind, ", ".join(sorted(TRANSITIONS)))
            )
        duration = float(transition.get("duration") or 0.0)
        if kind == "none":
            duration = 0.0
        if duration >= shot["duration"]:
            raise ValueError("shot %d: transition is longer than the shot" % (index + 1))
        shot["transition"] = {"type": kind, "duration": duration}

        shot["texts"] = shot.get("text") or shot.get("texts") or []
        shot["captions"] = shot.get("captions") or []
        shots.append(shot)

    return {"size": size, "fps": fps, "theme": theme, "shots": shots,
            "audio": project.get("audio") or {}, "title": project.get("title") or ""}


def timeline_starts(shots):
    """Absolute start time of each shot once transitions overlap them."""
    starts = []
    end = 0.0
    for index, shot in enumerate(shots):
        overlap = shot["transition"]["duration"] if index else 0.0
        start = max(0.0, end - overlap)
        starts.append(start)
        end = start + shot["duration"]
    return starts, end


def _grade_chain(name):
    chain = GRADES.get(name, GRADES["warm-dark"])
    return chain


def build_segment(shot, theme, size, fps, out_path, index):
    """Render one shot to an intermediate MP4 (no text yet)."""
    width, height = size
    duration = shot["duration"]
    source = shot["source"]
    kind = source["type"]
    fit = "scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d,setsar=1" % (
        width, height, width, height,
    )

    cmd = [media.ffmpeg_bin(), "-hide_banner", "-v", "error", "-y"]
    if kind == "image":
        cmd += ["-loop", "1", "-framerate", str(fps), "-t", "%.3f" % duration,
                "-i", source["path"]]
        chain = fit
        zoom = float(source.get("zoom", 0.06))
        if zoom > 0:
            step = zoom / max(duration * fps, 1)
            chain += (
                ",zoompan=z='min(zoom+%.6f,%.3f)':x='iw/2-(iw/zoom/2)':"
                "y='ih/2-(ih/zoom/2)':d=1:s=%dx%d:fps=%d"
                % (step, 1.0 + zoom, width, height, fps)
            )
        chain += ",fps=%d" % fps
    elif kind == "clip":
        start = float(source.get("start") or 0.0)
        if source.get("loop"):
            cmd += ["-stream_loop", "-1"]
        if start > 0:
            cmd += ["-ss", "%.3f" % start]
        cmd += ["-t", "%.3f" % duration, "-i", source["path"]]
        chain = fit + ",fps=%d" % fps
    else:  # gradient / colour background
        colors = source.get("colors") or theme["bg"]
        colors = [c if str(c).startswith("0x") else _hex(c) for c in colors][:8]
        if len(colors) < 2:
            colors = colors * 2
        color_opts = ":".join("c%d=%s" % (i, c) for i, c in enumerate(colors))
        speed = float(source.get("speed", 0.0))
        cmd += [
            "-f", "lavfi",
            "-t", "%.3f" % duration,
            "-i",
            "gradients=s=%dx%d:r=%d:d=%.3f:nb_colors=%d:%s:speed=%s"
            % (width, height, fps, duration, len(colors), color_opts, speed),
        ]
        chain = "format=yuv420p"

    grade = _grade_chain(shot["grade"])
    if grade:
        chain += "," + grade

    cmd += [
        "-vf", chain,
        "-t", "%.3f" % duration,
        "-an",
        "-c:v", "libx264",
        "-preset", "veryfast",
        "-crf", "16",
        "-pix_fmt", "yuv420p",
        "-r", str(fps),
        "-g", str(fps * 2),
        "-movflags", "+faststart",
        out_path,
    ]
    media.run(cmd)
    return out_path


def assemble_visual(segment_paths, shots, starts, fps, out_path, workdir):
    """Join segments: hard cuts with concat, everything else with xfade."""
    if len(segment_paths) == 1:
        shutil.copyfile(segment_paths[0], out_path)
        return out_path

    cmd = [media.ffmpeg_bin(), "-hide_banner", "-v", "error", "-y"]
    for path in segment_paths:
        cmd += ["-i", path]

    graph = []
    current = "0:v"
    for index in range(1, len(segment_paths)):
        transition = shots[index]["transition"]
        label = "v%d" % index
        if transition["duration"] <= 0:
            graph.append("[%s][%d:v]concat=n=2:v=1:a=0[%s]" % (current, index, label))
        else:
            graph.append(
                "[%s][%d:v]xfade=transition=%s:duration=%.3f:offset=%.3f[%s]"
                % (current, index, transition["type"], transition["duration"],
                   starts[index], label)
            )
        current = label

    cmd += [
        "-filter_complex", ";".join(graph),
        "-map", "[%s]" % current,
        "-c:v", "libx264",
        "-preset", "veryfast",
        "-crf", "16",
        "-pix_fmt", "yuv420p",
        "-r", str(fps),
        "-movflags", "+faststart",
        out_path,
    ]
    media.run(cmd)
    return out_path


def build_audio_inputs(audio_cfg, total_duration):
    """Return (input_args, filter_parts, output_label, input_count).

    The rendered visual is input 0, so the first audio file is input 1.
    """
    inputs = []
    parts = []
    labels = []
    count = 0

    music = audio_cfg.get("music")
    if music:
        if not os.path.isabs(music):
            music = os.path.abspath(music)
        if not os.path.exists(music):
            raise FileNotFoundError("music not found: %s" % music)
        count += 1
        index = count
        inputs += ["-stream_loop", "-1", "-i", music]
        volume = float(audio_cfg.get("music_volume", 0.28))
        fade_in = float(audio_cfg.get("music_fade_in", 1.0))
        fade_out = float(audio_cfg.get("music_fade_out", 1.5))
        label = "mus%d" % index
        parts.append(
            "[%d:a]atrim=0:%.3f,asetpts=N/SR/TB,volume=%.3f,"
            "afade=t=in:st=0:d=%.2f,afade=t=out:st=%.2f:d=%.2f[%s]"
            % (index, total_duration, volume, fade_in,
               max(0.0, total_duration - fade_out), fade_out, label)
        )
        labels.append(label)

    for track in audio_cfg.get("tracks") or []:
        path = track.get("path")
        if not path:
            continue
        if not os.path.isabs(path):
            path = os.path.abspath(path)
        if not os.path.exists(path):
            raise FileNotFoundError("audio track not found: %s" % path)
        count += 1
        index = count
        inputs += ["-i", path]
        delay = int(float(track.get("start", 0.0)) * 1000)
        volume = float(track.get("volume", 1.0))
        label = "trk%d" % index
        parts.append(
            "[%d:a]volume=%.3f,adelay=%d|%d[%s]" % (index, volume, delay, delay, label)
        )
        labels.append(label)

    if not labels:
        return [], [], None, count

    if len(labels) == 1:
        parts.append("[%s]anull[aout]" % labels[0])
    else:
        parts.append(
            "%samix=inputs=%d:normalize=0:dropout_transition=0,"
            "alimiter=limit=0.95[aout]"
            % ("".join("[%s]" % label for label in labels), len(labels))
        )
    return inputs, parts, "[aout]", count


def render_project(project, out_path, workdir, opts=None):
    opts = opts or {}
    spec = normalize_project(project)
    width, height = spec["size"]
    fps = spec["fps"]
    theme = spec["theme"]
    shots = spec["shots"]
    starts, total = timeline_starts(shots)

    os.makedirs(workdir, exist_ok=True)
    segments_dir = os.path.join(workdir, "segments")
    os.makedirs(segments_dir, exist_ok=True)

    segments = []
    for index, shot in enumerate(shots):
        path = os.path.join(segments_dir, "seg_%02d.mp4" % index)
        _log("  shot %d/%d  %.2fs  %s" % (index + 1, len(shots), shot["duration"], shot["source"]["type"]))
        build_segment(shot, theme, spec["size"], fps, path, index)
        segments.append(path)

    visual = os.path.join(workdir, "visual.mp4")
    _log("  joining %d segments (%.2fs total)" % (len(segments), total))
    assemble_visual(segments, shots, starts, fps, visual, workdir)

    timeline = [
        {
            "start": starts[index],
            "duration": shot["duration"],
            "texts": shot["texts"],
            "captions": shot["captions"],
        }
        for index, shot in enumerate(shots)
    ]
    subs_path, event_count = assmod.build(
        timeline, theme, size=spec["size"], out_path=os.path.join(workdir, "subs.ass")
    )
    _log("  %d text events" % event_count)

    fonts_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "fonts"))
    audio_inputs, audio_parts, audio_label, audio_count = build_audio_inputs(
        spec["audio"], total
    )

    cmd = [media.ffmpeg_bin(), "-hide_banner", "-v", "error", "-y", "-i", visual]
    cmd += audio_inputs
    if not audio_label and spec["audio"].get("silence", True):
        cmd += ["-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000"]
        audio_label = "%d:a" % (audio_count + 1)

    filters = ["[0:v]ass=%s:fontsdir=%s[vout]" % (_escape_filter_path(subs_path),
                                                  _escape_filter_path(fonts_dir))]
    if audio_parts:
        filters.extend(audio_parts)
        filters.append(
            "[aout]loudnorm=I=-14:TP=-1.5:LRA=11[afinal]"
        )
        audio_map = "[afinal]"
    elif audio_label:
        audio_map = audio_label
    else:
        audio_map = None

    cmd += ["-filter_complex", ";".join(filters), "-map", "[vout]"]
    if audio_map:
        cmd += ["-map", audio_map]
    else:
        cmd += ["-an"]

    cmd += [
        "-t", "%.3f" % total,
        "-c:v", "libx264",
        "-preset", opts.get("preset", "medium"),
        "-crf", str(opts.get("crf", 20)),
        "-pix_fmt", "yuv420p",
        "-r", str(fps),
        "-profile:v", "high",
        "-level", "4.1",
        "-movflags", "+faststart",
    ]
    if audio_map:
        cmd += ["-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2"]
    cmd += [out_path]

    _log("  encoding final")
    media.run(cmd)
    return {
        "path": out_path,
        "duration": total,
        "size": [width, height],
        "fps": fps,
        "shots": len(shots),
        "text_events": event_count,
        "audio_sources": audio_count,
        "subs": subs_path,
    }


def _escape_filter_path(path):
    """Escape a path for use as an ffmpeg filter option value."""
    return path.replace("\\", "/").replace(":", "\\:").replace("'", "\\'")
