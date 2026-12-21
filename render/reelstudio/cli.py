"""Command line entry point: `reel <command>`."""

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile

from . import media
from . import render as render_mod

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))


def _load(path):
    with open(path, "r", encoding="utf-8") as handle:
        try:
            return json.load(handle)
        except json.JSONDecodeError as error:
            raise SystemExit("invalid JSON in %s: %s" % (path, error))


def _workdir(out_path, keep):
    base = os.path.join(os.path.dirname(os.path.abspath(out_path)), ".reel-work")
    os.makedirs(base, exist_ok=True)
    if not keep:
        shutil.rmtree(base, ignore_errors=True)
        os.makedirs(base, exist_ok=True)
    return base


def _finish(result, out_path, keep, workdir):
    info = media.probe(out_path)
    print("")
    print("  file      %s" % out_path)
    print("  size      %dx%d" % (info.get("width", 0), info.get("height", 0)))
    print("  duration  %.2fs" % info.get("duration", 0))
    print("  fps       %s" % info.get("fps"))
    print("  audio     %s" % ("yes" if info.get("has_audio") else "no"))
    if not keep:
        shutil.rmtree(workdir, ignore_errors=True)
    return info


def cmd_render(args):
    project = _load(args.project)
    out_path = os.path.abspath(args.output or os.path.join("out", "reel.mp4"))
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    workdir = _workdir(out_path, args.keep_temp)
    print("rendering %s" % os.path.basename(out_path))
    result = render_mod.render_project(
        project, out_path, workdir,
        {"crf": args.crf, "preset": args.preset},
    )
    _finish(result, out_path, args.keep_temp, workdir)
    return 0


def cmd_montage(args):
    project = _load(args.project)
    if "shots" not in project and "clips" not in project:
        raise SystemExit("montage file needs a 'clips' list")
    project.setdefault("grade", project.get("grade", "cinematic"))
    args.project = args.project
    return cmd_render(args)


def _make_demo_clips(directory, theme, size, fps):
    """Two synthetic clips so montage mode can be tested with no assets."""
    width, height = size
    os.makedirs(directory, exist_ok=True)
    clips = []
    specs = [
        ("demo_a.mp4", theme["bg"][0], theme["gold"], "iw/2-(iw/zoom/2)"),
        ("demo_b.mp4", theme["bg"][1], theme["orange"], "0"),
    ]
    for name, base_color, accent, x_expr in specs:
        path = os.path.join(directory, name)
        graph = (
            "color=c=%s:s=%dx%d:r=%d:d=4[bg];"
            "color=c=%s:s=360x360:r=%d:d=4[dot];"
            "[bg][dot]overlay=x='if(gte(t,0),((W-w)/2)+300*sin(t*1.2),0)':y='(H-h)/2'"
            % ("0x" + base_color.lstrip("#"), width, height, fps,
               "0x" + accent.lstrip("#"), fps)
        )
        media.run([
            media.ffmpeg_bin(), "-hide_banner", "-v", "error", "-y",
            "-filter_complex", graph,
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
            "-pix_fmt", "yuv420p", "-t", "4", path,
        ])
        clips.append(path)
    return clips


def cmd_demo(args):
    project_path = os.path.join(ROOT, "examples", "sample_shotlist.json")
    project = _load(project_path)
    out_path = os.path.abspath(args.output or os.path.join("out", "demo_reel.mp4"))
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    workdir = _workdir(out_path, args.keep_temp)

    print("1/2  shot list -> %s" % out_path)
    result = render_mod.render_project(
        project, out_path, os.path.join(workdir, "reel"),
        {"crf": args.crf, "preset": args.preset},
    )
    _finish(result, out_path, True, workdir)

    theme = render_mod.get_theme(project.get("theme"))
    size = render_mod._size_tuple(project.get("size"))
    fps = int(project.get("fps") or 30)
    clips = _make_demo_clips(os.path.join(workdir, "clips"), theme, size, fps)

    montage = _load(os.path.join(ROOT, "examples", "sample_montage.json"))
    montage["clips"][0]["path"] = clips[0]
    montage["clips"][1]["path"] = clips[1]
    montage["clips"][2]["path"] = clips[0]
    montage_out = os.path.abspath(
        args.montage_output or os.path.join(os.path.dirname(out_path), "demo_montage.mp4")
    )
    print("")
    print("2/2  montage -> %s" % montage_out)
    result = render_mod.render_project(
        montage, montage_out, os.path.join(workdir, "montage"),
        {"crf": args.crf, "preset": args.preset},
    )
    _finish(result, montage_out, args.keep_temp, workdir)
    return 0


def cmd_doctor(args):
    ok = True
    print("reel doctor")
    try:
        version = subprocess.run(
            [media.ffmpeg_bin(), "-version"], capture_output=True, text=True
        ).stdout.splitlines()[0]
        print("  ffmpeg     %s" % version)
    except Exception as error:  # noqa: BLE001
        ok = False
        print("  ffmpeg     MISSING (%s)" % error)
    for name in ("ass", "xfade", "gradients", "zoompan", "loudnorm"):
        present = media.has_filter(name)
        ok = ok and present
        print("  filter %-10s %s" % (name, "ok" if present else "MISSING"))
    fonts_dir = os.path.join(ROOT, "fonts")
    fonts = sorted(f for f in os.listdir(fonts_dir) if f.lower().endswith(".ttf")) if os.path.isdir(fonts_dir) else []
    print("  fonts      %d bundled (%s)" % (len(fonts), ", ".join(fonts) or "none"))
    if not fonts:
        ok = False
    if args.test:
        out = os.path.abspath(args.test_output or "out/doctor.mp4")
        os.makedirs(os.path.dirname(out), exist_ok=True)
        print("  test card  -> %s" % out)
        project = {
            "size": [1080, 1920],
            "fps": 30,
            "shots": [
                {
                    "duration": 2.0,
                    "source": {"type": "gradient"},
                    "text": [
                        {"value": "تجربة عربية ١٢٣", "style": "title", "anim": "pop"},
                        {"value": "Arabic shaping test", "style": "sub", "y": 0.62, "anim": "fade"},
                    ],
                }
            ],
        }
        render_mod.render_project(project, out, os.path.join(".reel-work", "doctor"), {"crf": 23})
    print("")
    print("  %s" % ("all good" if ok else "problems found"))
    return 0 if ok else 1


def cmd_frames(args):
    times = [float(t) for t in args.at.split(",") if t.strip()]
    out_dir = os.path.abspath(args.out or "out/frames")
    os.makedirs(out_dir, exist_ok=True)
    written = []
    for index, moment in enumerate(times):
        path = os.path.join(out_dir, "frame_%02d_%05.2fs.jpg" % (index, moment))
        media.run([
            media.ffmpeg_bin(), "-hide_banner", "-v", "error", "-y",
            "-ss", "%.3f" % moment, "-i", os.path.abspath(args.video),
            "-frames:v", "1", "-q:v", "2", path,
        ])
        written.append(path)
        print("  %s" % path)
    return 0


def cmd_probe(args):
    info = media.probe(os.path.abspath(args.video))
    print(json.dumps(info, indent=2))
    return 0


def cmd_init(args):
    path = args.output or "%s.json" % args.name
    if os.path.exists(path) and not args.force:
        raise SystemExit("%s already exists (use --force)" % path)
    shots = []
    for index in range(args.shots):
        shots.append({
            "duration": 3.0,
            "source": {"type": "gradient"},
            "transition": {"type": "fade", "duration": 0.3} if index else {"type": "none"},
            "text": [{
                "value": "نص المشهد %d" % (index + 1),
                "style": "title",
                "anim": "words",
                "at": 0.2,
            }],
        })
    project = {
        "title": args.name,
        "size": [1080, 1920],
        "fps": 30,
        "theme": "funnel",
        "grade": "warm-dark",
        "audio": {"silence": True},
        "shots": shots,
    }
    os.makedirs(os.path.dirname(os.path.abspath(path)) or ".", exist_ok=True)
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(project, handle, ensure_ascii=False, indent=2)
    print("wrote %s (%d shots)" % (path, len(shots)))
    return 0


def build_parser():
    parser = argparse.ArgumentParser(
        prog="reel",
        description="Vertical 1080x1920 video pipeline (shot list in, MP4 out).",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("-o", "--output")
    common.add_argument("--crf", type=int, default=20)
    common.add_argument("--preset", default="medium")
    common.add_argument("--keep-temp", action="store_true")

    render_parser = sub.add_parser("render", parents=[common], help="render a shot list")
    render_parser.add_argument("project")
    render_parser.set_defaults(func=cmd_render)

    montage_parser = sub.add_parser("montage", parents=[common], help="cut existing clips together")
    montage_parser.add_argument("project")
    montage_parser.set_defaults(func=cmd_montage)

    demo_parser = sub.add_parser("demo", parents=[common], help="render the bundled examples")
    demo_parser.add_argument("--montage-output")
    demo_parser.set_defaults(func=cmd_demo)

    doctor_parser = sub.add_parser("doctor", help="check ffmpeg, filters and fonts")
    doctor_parser.add_argument("--test", action="store_true", help="also render a test card")
    doctor_parser.add_argument("--test-output")
    doctor_parser.set_defaults(func=cmd_doctor)

    frames_parser = sub.add_parser("frames", help="grab stills for review")
    frames_parser.add_argument("video")
    frames_parser.add_argument("--at", required=True, help="comma separated seconds")
    frames_parser.add_argument("--out")
    frames_parser.set_defaults(func=cmd_frames)

    probe_parser = sub.add_parser("probe", help="print media info as JSON")
    probe_parser.add_argument("video")
    probe_parser.set_defaults(func=cmd_probe)

    init_parser = sub.add_parser("init", help="scaffold a new shot list")
    init_parser.add_argument("name")
    init_parser.add_argument("-n", "--shots", type=int, default=4)
    init_parser.add_argument("-o", "--output")
    init_parser.add_argument("--force", action="store_true")
    init_parser.set_defaults(func=cmd_init)

    return parser


def main(argv=None):
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return args.func(args)
    except (media.FfmpegError, FileNotFoundError, ValueError) as error:
        print("\nerror: %s" % error, file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
