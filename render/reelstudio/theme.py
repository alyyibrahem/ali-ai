"""Colour themes.

The default theme is the Funnel look: near-black background, gold #D8B054 as
the primary accent, a lighter gold #F0D9A0 for the second voice. Every text
colour in the frame is a shade of gold - no second hue ever appears. Everything
downstream reads colours from a theme dict, so a project can override any
single value with a "colors" block.
"""

THEMES = {
    "funnel": {
        "bg": ["#0A0A0B", "#171009", "#2A1D08"],
        "gold": "#D8B054",
        "gold_light": "#F0D9A0",
        "orange": "#F0D9A0",
        "text": "#EBD3A2",
        "caption": "#F3E2B8",
        "outline": "#000000",
    },
    "gold": {
        "bg": ["#120E06", "#241A08", "#3A2A0C"],
        "gold": "#D8B054",
        "gold_light": "#F0D9A0",
        "orange": "#F0D9A0",
        "text": "#EBD3A2",
        "caption": "#F3E2B8",
        "outline": "#000000",
    },
    "cream": {
        "bg": ["#F3E9D6", "#E7D6B6", "#D8C09A"],
        "gold": "#B8862F",
        "orange": "#D9531E",
        "text": "#1A1510",
        "caption": "#1A1510",
        "outline": "#F6EFE2",
    },
}

DEFAULT_THEME = "funnel"


def get_theme(name=None, overrides=None):
    """Return a theme dict, merging per-project colour overrides."""
    theme = dict(THEMES.get(name or DEFAULT_THEME, THEMES[DEFAULT_THEME]))
    if overrides:
        for key, value in overrides.items():
            if key in theme:
                theme[key] = value
    return theme
