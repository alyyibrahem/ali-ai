"""ASS subtitle generation.

libass (which ffmpeg's `ass` / `subtitles` filters use) shapes Arabic
correctly through harfbuzz + fribidi, which is why every piece of on-screen
text in this pipeline goes through ASS instead of drawtext. drawtext does no
shaping, so Arabic comes out as disconnected, reversed letters.

The builder takes the final timeline (absolute start times per shot, after
transitions have been resolved) and emits one .ass file for the whole video.
"""

import os
import re

FONT_TITLE = "Cairo Black"
FONT_BODY = "Noto Sans Arabic"

# Font size per logical style at 1080x1920.
DEFAULT_SIZES = {
    "title": 92,
    "accent": 92,
    "sub": 64,
    "caption": 58,
    "label": 44,
}

ALIGN_Y = {"top": 0.20, "upper": 0.32, "center": 0.50, "lower": 0.68, "bottom": 0.80}

STYLE_MAP = {
    "title": "Title",
    "accent": "Accent",
    "sub": "Sub",
    "caption": "Caption",
    "label": "Label",
}


def fmt_time(t):
    if t < 0:
        t = 0.0
    hours = int(t // 3600)
    minutes = int((t % 3600) // 60)
    seconds = t % 60
    return "%d:%02d:%05.2f" % (hours, minutes, seconds)


def ass_color(hex_value, alpha=0):
    value = (hex_value or "#FFFFFF").lstrip("#")
    if len(value) == 3:
        value = "".join(ch * 2 for ch in value)
    red, green, blue = value[0:2], value[2:4], value[4:6]
    return "&H%02X%s%s%s" % (alpha, blue.upper(), green.upper(), red.upper())


ARABIC_RE = re.compile(r"[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]")


def _bidi(value):
    """Force a right-to-left paragraph when the line starts with Latin text.

    libass picks the paragraph direction from the first strong character. A
    line like "Instagram Reels + 100% growth" written in Arabic therefore lays
    the Arabic words out left-to-right: shaped correctly, but in the wrong
    order. Wrapping such a line in a right-to-left isolate (RLI ... PDI) makes
    it read the way an Arabic reader expects, with the Latin run kept intact.
    """
    if not ARABIC_RE.search(value):
        return value, False
    for char in value:
        if ARABIC_RE.match(char):
            return value, False  # already starts Arabic: libass handles it
        if char.isalpha() and char.isascii():
            return "\u2067" + value + "\u2069", True
    return value, False


def _escape(text):
    """ASS has no escape character; braces open override blocks."""
    return (text or "").replace("{", "(").replace("}", ")").replace("\r", "")


def _wrap_tokens(tokens, font_size, width, max_chars=None):
    """Greedy wrap of a token list into lines that fit the frame."""
    if max_chars is None:
        max_chars = max(8, int((width * 0.86) / (font_size * 0.52)))
    lines, current = [], []
    for token in tokens:
        candidate = " ".join(current + [token])
        if not current or len(candidate) <= max_chars:
            current.append(token)
        else:
            lines.append(current)
            current = [token]
    if current:
        lines.append(current)
    return lines


def _wrap(text, font_size, width, max_chars=None):
    tokens = (text or "").split()
    if not tokens:
        return ""
    lines = _wrap_tokens(tokens, font_size, width, max_chars)
    return "\\N".join(" ".join(line) for line in lines)


def _styles(theme):
    gold = ass_color(theme["gold"])
    # A lighter gold for the second style: the palette is gold on black, so no
    # other hue ever appears in a frame.
    light_gold = ass_color(theme.get("gold_light") or "#F0D9A0")
    text = ass_color(theme["text"])
    caption = ass_color(theme["caption"])
    outline = ass_color(theme["outline"])
    shadow = ass_color(theme["outline"], alpha=0x60)

    def row(name, font, size, primary, bold, outline_w, shadow_w, spacing=0):
        return (
            "Style: %s,%s,%d,%s,%s,%s,%s,%d,0,0,0,100,100,%s,0,1,%s,%s,5,60,60,60,1"
            % (
                name,
                font,
                size,
                primary,
                primary,
                outline,
                shadow,
                -1 if bold else 0,
                spacing,
                outline_w,
                shadow_w,
            )
        )

    return [
        row("Title", FONT_TITLE, DEFAULT_SIZES["title"], gold, True, 6, 3),
        row("Accent", FONT_TITLE, DEFAULT_SIZES["accent"], light_gold, True, 6, 3),
        row("Sub", FONT_BODY, DEFAULT_SIZES["sub"], text, False, 5, 2),
        row("Caption", FONT_BODY, DEFAULT_SIZES["caption"], caption, False, 5, 2),
        row("Label", FONT_TITLE, DEFAULT_SIZES["label"], gold, False, 4, 2),
    ]


def _position(item, width, height):
    pos = item.get("pos")
    if pos and len(pos) == 2 and pos[0] is not None:
        return int(pos[0]), int(pos[1])
    align = item.get("align", "center")
    y_frac = item.get("y")
    if y_frac is None:
        y_frac = ALIGN_Y.get(align, 0.5)
    return width // 2, int(float(y_frac) * height)


def _anim_tags(anim, extra=""):
    if anim == "none":
        return ""
    if anim == "fade":
        return "\\fad(220,220)"
    if anim == "pop":
        return "\\fscx72\\fscy72\\t(0,170,\\fscx100\\fscy100)\\fad(120,180)"
    if anim == "rise":
        return "\\fad(200,200)\\move(%s,%s,%s,%s,0,260)"
    if anim == "slide":
        return "\\fad(180,180)\\move(%s,%s,%s,%s,0,320)"
    return "\\fad(180,180)"


def _lines_text(tokens, font_size, width, max_chars=None):
    """Wrap tokens into lines and make each line read in its own direction.

    The isolate has to be per line: one isolate spanning a line break loses its
    effect on the second line, which then lays its Arabic words out
    left-to-right.
    """
    lines = _wrap_tokens(tokens, font_size, width, max_chars)
    out = []
    for line in lines:
        text = " ".join(line)
        text, _ = _bidi(text)
        out.append(text)
    return "\\N".join(out)


def _text_events(item, base, duration, theme, width, height):
    raw = (item.get("value") or "").strip()
    if not raw:
        return []
    _, forced_rtl = _bidi(raw)

    style = STYLE_MAP.get(item.get("style", "title"), "Title")
    font_size = int(item.get("size") or DEFAULT_SIZES.get(item.get("style", "title"), 88))
    anim = item.get("anim", "pop")
    if anim == "words" and forced_rtl:
        # libass drops the right-to-left isolate as soon as an inline tag sits
        # inside it, so a Latin-first line cannot be revealed word by word
        # without flipping its word order. Show the whole line instead.
        anim = "pop"

    start_off = float(item.get("at", 0.15))
    end_off = float(item.get("out")) if item.get("out") is not None else duration
    end_off = min(end_off, duration)
    start = base + start_off
    end = base + end_off
    if end <= start:
        return []

    x, y = _position(item, width, height)
    colour_override = ""
    if item.get("color"):
        colour_override = "\\c%s" % ass_color(item["color"])

    if anim == "words":
        tokens = raw.split()
        interval = float(item.get("word_interval", 0.22))
        lines = _wrap_tokens(tokens, font_size, width, item.get("max_chars"))
        parts = []
        index = 0
        for line_index, line in enumerate(lines):
            if line_index:
                parts.append("\\N")
            for word_index, token in enumerate(line):
                if index == 0:
                    parts.append(token)
                else:
                    at_ms = int(index * interval * 1000)
                    parts.append(
                        "{\\alpha&HFF&\\t(%d,%d,\\alpha&H00&)}%s"
                        % (at_ms, at_ms + 130, token)
                    )
                if word_index < len(line) - 1:
                    parts.append(" ")
                index += 1
        body = "".join(parts)
        tags = "\\pos(%d,%d)%s\\fad(140,180)" % (x, y, colour_override)
        return [(start, end, style, "{%s}%s" % (tags, body))]

    lines = _wrap_tokens(raw.split(), font_size, width, item.get("max_chars"))

    if forced_rtl and len(lines) > 1:
        # One paragraph per line: a right-to-left isolate cannot span a line
        # break, so a Latin-first line that wraps would otherwise lay its
        # Arabic words out left-to-right on the second line.
        line_height = int(font_size * 1.32)
        top = y - (len(lines) - 1) * line_height // 2
        events = []
        for index, line in enumerate(lines):
            text, _ = _bidi(" ".join(line))
            line_y = top + index * line_height
            if anim == "pop":
                tags = "\\pos(%d,%d)%s\\fscx80\\fscy80\\t(0,170,\\fscx100\\fscy100)\\fad(120,180)" % (
                    x, line_y, colour_override,
                )
            else:
                tags = "\\pos(%d,%d)%s\\fad(200,220)" % (x, line_y, colour_override)
            events.append((start, end, style, "{%s}%s" % (tags, text)))
        return events

    wrapped = _lines_text(raw.split(), font_size, width, item.get("max_chars"))
    if anim in ("rise", "slide"):
        dy = 46 if anim == "rise" else 0
        dx = 0 if anim == "rise" else (-140 if item.get("from", "left") == "left" else 140)
        tags = "\\pos(%d,%d)%s\\fad(200,220)\\move(%d,%d,%d,%d,0,280)" % (
            x, y, colour_override, x + dx, y + dy, x, y,
        )
    elif anim == "pop":
        tags = "\\pos(%d,%d)%s\\fscx72\\fscy72\\t(0,170,\\fscx100\\fscy100)\\fad(120,180)" % (
            x, y, colour_override,
        )
    else:
        tags = "\\pos(%d,%d)%s\\fad(200,220)" % (x, y, colour_override)
    return [(start, end, style, "{%s}%s" % (tags, wrapped))]


def _caption_events(caption, base, duration, theme, width, height):
    value = (caption.get("text") or caption.get("value") or "").strip()
    if not value:
        return []
    start = base + float(caption.get("start", 0.0))
    end = base + float(caption.get("end", duration))
    end = min(end, base + duration)
    if end <= start:
        return []
    font_size = int(caption.get("size") or DEFAULT_SIZES["caption"])
    y = int(caption.get("y", 0.855) * height)
    wrapped = _lines_text(value.split(), font_size, width, caption.get("max_chars"))
    tags = "\\pos(%d,%d)\\fad(140,140)" % (width // 2, y)
    return [(start, end, "Caption", "{%s}%s" % (tags, wrapped))]


def build(timeline, theme, size=(1080, 1920), out_path="subs.ass"):
    """Write an .ass file for the whole timeline and return its path."""
    width, height = size
    header = [
        "[Script Info]",
        "ScriptType: v4.00+",
        "PlayResX: %d" % width,
        "PlayResY: %d" % height,
        "WrapStyle: 2",
        "ScaledBorderAndShadow: yes",
        "YCbCr Matrix: TV.709",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, "
        "OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, "
        "ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, "
        "MarginL, MarginR, MarginV, Encoding",
    ]
    header.extend(_styles(theme))
    header.extend(["", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"])

    events = []
    for shot in timeline:
        base = shot["start"]
        duration = shot["duration"]
        for item in shot.get("texts") or []:
            events.extend(_text_events(item, base, duration, theme, width, height))
        for caption in shot.get("captions") or []:
            events.extend(_caption_events(caption, base, duration, theme, width, height))

    events.sort(key=lambda e: e[0])
    lines = list(header)
    for start, end, style, text in events:
        lines.append(
            "Dialogue: 0,%s,%s,%s,,0,0,0,,%s"
            % (fmt_time(start), fmt_time(end), style, text)
        )
    lines.append("")

    directory = os.path.dirname(os.path.abspath(out_path))
    if directory:
        os.makedirs(directory, exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as handle:
        handle.write("\n".join(lines))
    return out_path, len(events)
