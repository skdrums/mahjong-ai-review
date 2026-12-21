#!/usr/bin/env bash
# pxr-mahjong(https://github.com/ShintaroMinami/pxr-mahjong)を手元で動かす準備。
# engines/pxr/venv に Python の仮想環境を作って入れる(システムには何も入れない)。もう一度走らせると入れ直す。
#   bash scripts/setup-pxr.sh
# 要るもの: Python 3.12 以上(python3.12 / python3.13 / python3 の順に探す。別のものを使う時は PYTHON=...)。
# ビルド済みの配布(wheel)があるのは Linux(x86_64 / aarch64)と Apple silicon の Mac。それ以外(Windows など)は
# pip がソースからビルドするので Rust(1.88 以上)が要る。
# 重み(約 30MB、CC BY-NC 4.0 = 非営利のみ)は、最初の解析の時に pxr が ~/.cache/pxr-mahjong/models へ取得する。
set -euo pipefail

PXR_VERSION="${PXR_VERSION:-1.0.1}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIR="${PXR_DIR:-$ROOT/engines/pxr}"

PY="${PYTHON:-}"
if [ -z "$PY" ]; then
  for c in python3.12 python3.13 python3.14 python3; do
    if command -v "$c" >/dev/null 2>&1 && "$c" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 12) else 1)'; then PY="$c"; break; fi
  done
fi
if [ -z "$PY" ]; then
  echo "Python 3.12 以上が見つかりません。入れてから、もう一度実行してください(Mac なら brew install python@3.12)" >&2
  exit 1
fi
echo "== $("$PY" --version) で仮想環境を作る: $DIR/venv"
mkdir -p "$DIR"
"$PY" -m venv --clear "$DIR/venv"
if [ -x "$DIR/venv/bin/python" ]; then VPY="$DIR/venv/bin/python"; else VPY="$DIR/venv/Scripts/python.exe"; fi

echo "== pxr-mahjong $PXR_VERSION を入れる(PyTorch を含むので数分かかります)"
"$VPY" -m pip install -q --upgrade pip
"$VPY" -m pip install -q "pxr-mahjong==$PXR_VERSION" -f https://shintarominami.github.io/pxr-mahjong

"$VPY" -c 'import pxr_mahjong, torch, yamawake; print("OK  pxr-mahjong / torch", torch.__version__)'
echo "準備ができました。画面の「pxrで解析」か、npm run analyze -- pxr <牌譜ID> で使えます"
