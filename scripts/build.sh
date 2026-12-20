#!/usr/bin/env bash
# يبني حزمة السوق: dist/noor-rased-<version>.zip  (manifest.json في جذر الزيب)
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=$(node -p "require('./extension/manifest.json').version")
OUT="dist/noor-rased-${VERSION}.zip"
mkdir -p dist
rm -f "$OUT"
( cd extension && zip -X -D -r "../$OUT" . -x '*.DS_Store' )
echo "تم البناء: $OUT"
unzip -l "$OUT" | tail -n +4 | head -n -2
