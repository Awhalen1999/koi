#!/bin/bash
# Takes a release's picture (CLAUDE.md, Workflow): `npm run picture --
# scene.js out.png`. The Koi installed in the Cua Space (scripts/vm.sh) opens
# at 780 x 560 on the pages in scripts/specimen/, the scene sets up the
# feature, and the window is captured at 1560 x 1120, or twice whatever size
# the scene gave it.
#
# A scene is the body of an async function in Koi's chrome, with `window`,
# `gBrowser`, `sleep(ms)`, `open(page)`, which returns the new tab, and
# `closeBlank()`, which closes the tab Koi started with. Split view's is
# scripts/specimen/split-view.js. KOI_VM names another Space.
set -euo pipefail
SPACE="${KOI_VM:-koi}"
[ $# = 2 ] || { echo "Usage: npm run picture -- scene.js out.png" >&2; exit 1; }
DIR="$(cd "$(dirname "$0")" && pwd)/specimen"
THERE=/Users/lume/specimen
cua do switch "$SPACE" > /dev/null
cua do shell "mkdir -p $THERE" > /dev/null
for f in "$DIR"/*; do
  cua sb cp "$f" "$SPACE:$THERE/$(basename "$f")" > /dev/null
done
cua sb cp "$1" "$SPACE:$THERE/scene.js" > /dev/null
cua do shell "rm -f $THERE/out.png; python3 -I $THERE/shoot.py $THERE/scene.js $THERE/out.png"
cua sb cp "$SPACE:$THERE/out.png" "$2" > /dev/null
swift "$DIR/round.swift" "$2"
echo "Made $2, $(sips -g pixelWidth -g pixelHeight "$2" | awk '/pixel/ { print $2 }' | xargs)"
