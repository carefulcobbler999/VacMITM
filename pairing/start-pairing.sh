#!/bin/sh
# Opens the pairing tool in the browser, on a Mac or Linux. Everything it needs stays in this folder and in uv's cache.
cd "$(dirname "$0")" || exit 1
if command -v uv >/dev/null 2>&1; then
  UV=uv
else
  UV="$PWD/uv/uv"
  if [ ! -x "$UV" ]; then
    echo "Getting the pairing tool ready. This takes a minute, the first time only."
    curl -LsSf https://astral.sh/uv/0.13.17/install.sh | env UV_UNMANAGED_INSTALL="$PWD/uv" sh
  fi
  if [ ! -x "$UV" ]; then
    echo "That didn't work. Check that this computer is online, then try again."
    exit 1
  fi
fi
# Once everything is downloaded it also has to start while the internet is unplugged.
OFFLINE=--offline
"$UV" run --offline start_onboarding_gui.py --help >/dev/null 2>&1 || OFFLINE=
echo "The pairing tool opens in your browser. Keep this window open until the vacuum is added."
exec "$UV" run $OFFLINE start_onboarding_gui.py
