#!/usr/bin/env bash
# Runs the web platform tests listed in tests/wpt/suites, at a fixed commit, and compares the
# failures with expected.json. The tests are kept in $BAO_WPT, or in ~/.cache/bao-wpt.
#   tests/wpt/run.sh [--update] [--verbose] [part of a path]...
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
commit=c8ec912ca5816233b6c5c548ce5090d91518f02c
wpt=${BAO_WPT:-$HOME/.cache/bao-wpt}
if [ "$(git -C "$wpt" rev-parse HEAD 2>/dev/null)" != "$commit" ]; then
  mkdir -p "$wpt"
  git -C "$wpt" init -q
  git -C "$wpt" sparse-checkout set --no-cone /resources /streams /url /encoding /compression /dom/abort /dom/events /fetch /FileAPI \
    /html/webappapis /hr-time /console /WebCryptoAPI /urlpattern /webmessaging /common /interfaces /xhr/formdata /xhr/resources /media
  git -C "$wpt" fetch -q --depth 1 --filter=blob:none https://github.com/web-platform-tests/wpt.git "$commit"
  git -C "$wpt" checkout -q "$commit"
fi
exec "$here/../../build/bao" "$here/run.mjs" "$wpt" "$@"
