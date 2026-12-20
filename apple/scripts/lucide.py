#!/usr/bin/env python3
"""Builds the Lucide icons the Apple app uses into its asset catalog (PM/Assets.xcassets/Lucide).

The web app draws its icons with lucide-react; the Apple app draws the same ones from SVGs, so both look alike. Each icon is an
image set called "lucide-<name>", drawn by `Icon("<name>")` (PM/UI/Icon.swift). To use another icon, add its name to ICONS and run
`python3 scripts/lucide.py` from apple/. It downloads lucide-static (the same version as web/package.json's lucide-react) with npm.

An entry "name-filled" is that icon filled in, for the places a solid mark is wanted. An entry "plus-bold" is the "plus" icon drawn
with a heavier stroke (3), and "search-medium" the "search" icon with a stroke of 2.5 (Lucide has one weight, 2; its own strokeWidth
option is how the web app would do the same). The iPhone's toolbar icons use medium, so their lines are as thick as the tab bar's.
"""
import json
import pathlib
import re
import subprocess
import sys
import tempfile

VERSION = "1.89.0"

ICONS = """
app-window badge-check bell calendar calendar-arrow-down calendar-check calendar-clock check-check gauge calendar-days calendar-plus check chevron-left
chevron-down chevron-right circle circle-alert mail play circle-check circle-dashed circle-dot circle-pause circle-plus circle-x clipboard clipboard-check clock copy ellipsis eye flag folder
folder-kanban git-branch git-fork git-merge handshake hourglass house inbox key-round layers link-2 list-checks list-todo message-square message-square-text message-square-warning
notebook-pen pencil plus redo-2 refresh-cw repeat rocket rotate-cw search settings sparkles square-kanban target sun moon sunrise sunset
keyboard info plus-bold search-medium refresh-cw-medium trash-2 triangle-alert user-round user-round-plus user-round-x users x file-text panel-left panel-right ban bot square-terminal terminal code-xml
list plug audio-lines external-link map-pin video folder-input rotate-ccw mic download lock lock-open undo-2 save calendar-x folder-open git-pull-request git-pull-request-closed power power-off shield-check utensils signal-high signal-medium signal-low minus sun-moon list-plus corner-down-right images send slash unlink timer square square-check
cake list-filter flask-conical calendar-range calendar-off signal-zero siren arrow-up-down arrow-down-a-z bookmark bookmark-plus ruler package-check skip-forward mail-open archive reply mail-x
heading-1 heading-2 heading-3 list-ordered quote table laptop cloud palette pen-tool frame armchair
""".split()

CATALOG = pathlib.Path(__file__).resolve().parent.parent / "PM" / "Assets.xcassets" / "Lucide"


def sources() -> pathlib.Path:
    folder = pathlib.Path(tempfile.mkdtemp(prefix="lucide-"))
    subprocess.run(["npm", "pack", f"lucide-static@{VERSION}", "--silent", "--pack-destination", str(folder)], check=True, cwd=folder)
    subprocess.run(["tar", "-xzf", next(folder.glob("*.tgz")), "-C", str(folder)], check=True)
    return folder / "package" / "icons"


def drawing(svg: str, filled: bool, stroke: str | None = None) -> str:
    """The icon as a plain SVG that the asset compiler can draw: black, 16 pt, the colour left to the view that uses it."""
    svg = svg.replace("currentColor", "#000000")
    svg = re.sub(r"<!--.*?-->\s*", "", svg, flags=re.S)
    svg = re.sub(r'\bwidth="24"', 'width="16"', svg, count=1)
    svg = re.sub(r'\bheight="24"', 'height="16"', svg, count=1)
    if filled:
        svg = svg.replace('fill="none"', 'fill="#000000"', 1)
    if stroke:
        svg = svg.replace('stroke-width="2"', f'stroke-width="{stroke}"', 1)
    return svg.strip() + "\n"


def main() -> int:
    source = sources()
    CATALOG.mkdir(parents=True, exist_ok=True)
    (CATALOG / "Contents.json").write_text(json.dumps({"info": {"author": "xcode", "version": 1}, "properties": {"provides-namespace": False}}, indent=2) + "\n")
    wanted = set()
    for name in ICONS:
        filled = name.endswith("-filled")
        stroke = "3" if name.endswith("-bold") else "2.5" if name.endswith("-medium") else None
        file = source / f"{name.removesuffix('-filled').removesuffix('-bold').removesuffix('-medium')}.svg"
        if not file.exists():
            print(f"no Lucide icon called {name}", file=sys.stderr)
            return 1
        folder = CATALOG / f"lucide-{name}.imageset"
        folder.mkdir(exist_ok=True)
        (folder / f"{name}.svg").write_text(drawing(file.read_text(), filled, stroke))
        (folder / "Contents.json").write_text(json.dumps({
            "images": [{"filename": f"{name}.svg", "idiom": "universal"}],
            "info": {"author": "xcode", "version": 1},
            "properties": {"preserves-vector-representation": True, "template-rendering-intent": "template"},
        }, indent=2) + "\n")
        wanted.add(folder.name)
    for old in CATALOG.glob("*.imageset"):
        if old.name not in wanted:
            for part in old.iterdir():
                part.unlink()
            old.rmdir()
    print(f"{len(ICONS)} icons in {CATALOG}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
