#!/usr/bin/env bash
# Prints the newest stable WebKitGTK release if it is newer than the pin, and nothing otherwise.
# Their security fixes reach bao only when the pin moves: see "Moving the pin" in engine/README.md.
set -euo pipefail
. "$(cd "$(dirname "$0")" && pwd)/pin.sh"
# Stable releases have an even second number.
newest=$(git ls-remote --tags "$WEBKIT_REPO" 'webkitgtk-*' | sed -n 's|.*refs/tags/\(webkitgtk-[0-9]*\.[0-9]*[02468]\.[0-9]*\)$|\1|p' | sort -V | tail -1)
[ -n "$newest" ] || { echo "no releases found at $WEBKIT_REPO" >&2; exit 1; }
[ "$(printf '%s\n' "$newest" "$WEBKIT_TAG" | sort -V | tail -1)" = "$WEBKIT_TAG" ] || echo "$newest"
