#!/usr/bin/env bash
# One-shot setup for a fresh Linux sandbox (Codespaces, Claude Code cloud,
# Antigravity, a plain VM, WSL). Installs ffmpeg + fontconfig and registers the
# bundled Arabic fonts. Safe to run more than once.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

say() { printf '  %s\n' "$*"; }
fail() { printf '  !! %s\n' "$*" >&2; }

SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  if command -v sudo >/dev/null 2>&1; then
    SUDO="sudo"
  else
    fail "not root and no sudo: install ffmpeg yourself, then re-run this script"
  fi
fi

echo "reel setup"
say "repo: $ROOT"

# ---------------------------------------------------------------- python ----
if ! command -v python3 >/dev/null 2>&1; then
  fail "python3 is required and was not found"
  exit 1
fi
say "python3 $(python3 -V 2>&1 | awk '{print $2}')"

# ---------------------------------------------------------------- ffmpeg ----
if command -v ffmpeg >/dev/null 2>&1 && command -v ffprobe >/dev/null 2>&1; then
  say "ffmpeg already installed: $(ffmpeg -version | head -1 | cut -d' ' -f3)"
else
  say "installing ffmpeg..."
  if command -v apt-get >/dev/null 2>&1; then
    $SUDO apt-get update -qq && $SUDO apt-get install -y -qq ffmpeg fontconfig
  elif command -v dnf >/dev/null 2>&1; then
    $SUDO dnf install -y ffmpeg fontconfig
  elif command -v apk >/dev/null 2>&1; then
    $SUDO apk add --no-cache ffmpeg fontconfig
  elif command -v brew >/dev/null 2>&1; then
    brew install ffmpeg
  else
    fail "no known package manager. Install ffmpeg + fontconfig manually."
    exit 1
  fi
fi

# libass is what renders the Arabic text. Without it every frame comes out blank.
if ffmpeg -hide_banner -filters 2>/dev/null | grep -q " ass "; then
  say "libass: ok (Arabic text will render)"
else
  fail "this ffmpeg has no libass (the 'ass' filter). Arabic text cannot render."
  fail "install a build with libass: apt install ffmpeg / brew install ffmpeg"
fi

# ----------------------------------------------------------------- fonts ----
if [ -d "$ROOT/fonts" ]; then
  FONT_HOME="${HOME:-/root}/.local/share/fonts"
  mkdir -p "$FONT_HOME" 2>/dev/null || true
  cp -f "$ROOT"/fonts/*.ttf "$FONT_HOME"/ 2>/dev/null || true
  if command -v fc-cache >/dev/null 2>&1; then
    fc-cache -f >/dev/null 2>&1 || true
    say "fonts registered: $(fc-list 2>/dev/null | grep -ci 'noto kufi arabic\|noto sans arabic') Noto Arabic faces visible to fontconfig"
  else
    say "fonts copied (fontconfig not present; the pipeline also passes fontsdir directly)"
  fi
fi

# --------------------------------------------------------------- sanity ----
echo ""
python3 - <<'PY' || exit 1
import os, shutil, sys
sys.path.insert(0, os.getcwd())
from reelstudio import media
print("  ffmpeg  ", media.ffmpeg_bin())
print("  ffprobe ", media.ffprobe_bin())
missing = [f for f in ("ass", "xfade", "gradients") if not media.has_filter(f)]
if missing:
    print("  !! missing filters:", ", ".join(missing))
    sys.exit(1)
print("  filters  ass, xfade, gradients present")
PY

echo ""
say "done. next:"
say "  ./bin/reel doctor --test      # render a 2s Arabic test card"
say "  ./bin/reel demo               # render the bundled examples"
say "  ./bin/reel render my.json -o out/my.mp4"
