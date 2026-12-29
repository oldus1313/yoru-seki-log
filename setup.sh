#!/bin/sh
# 音声認識モデル (YAMNet)、実行環境 (MediaPipe)、mp3への変換 (lamejs) を public/vendor/ に取得する。
# MediaPipe は 0.10.35 に固定する。1.x には利用統計をGoogleへ送る処理が入っているため。
set -eu
cd "$(dirname "$0")"; mkdir -p public/vendor; tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
curl -fsSL -o "$tmp/mp.tgz" https://registry.npmjs.org/@mediapipe/tasks-audio/-/tasks-audio-0.10.35.tgz
curl -fsSL -o "$tmp/lame.tgz" https://registry.npmjs.org/@breezystack/lamejs/-/lamejs-1.2.7.tgz
curl -fsSL -o "$tmp/yamnet.tflite" https://storage.googleapis.com/mediapipe-models/audio_classifier/yamnet/float32/1/yamnet.tflite
tar xzf "$tmp/mp.tgz" -C "$tmp"
cp "$tmp/package/audio_bundle.mjs" "$tmp/package/wasm/audio_wasm_module_internal.js" "$tmp/package/wasm/audio_wasm_module_internal.wasm" public/vendor/
mkdir "$tmp/lame"; tar xzf "$tmp/lame.tgz" -C "$tmp/lame"; cp "$tmp/lame/package/dist/lamejs.js" public/vendor/
python3 tools-pack.py "$tmp/yamnet.tflite" public/vendor/yamnet.json   # .tflite を配信しないサーバーがあるため JSON にする
sha256sum -c vendor.sha256 2>/dev/null || shasum -a 256 -c vendor.sha256
